using System.Text.RegularExpressions;

namespace FlightPlatform.Mobile.Core.Tests;

/// <summary>Reglas del repositorio que se vigilan con pruebas (diseño §3.5, §4 y §5): sin colores ni tamaños literales, sin secretos, manifiesto seguro.</summary>
public class RepoRulesTests
{
    private static string AppRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "global.json"))) dir = dir.Parent;
        return dir?.FullName ?? throw new InvalidOperationException("No se encontró apps/mobile (global.json)");
    }

    private static string Normalize(string text) => text.ReplaceLineEndings("\n");

    private static IEnumerable<string> SourceFiles(params string[] extensions) =>
        Directory.EnumerateFiles(AppRoot(), "*", SearchOption.AllDirectories)
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}") && !f.Contains($"{Path.DirectorySeparatorChar}bin{Path.DirectorySeparatorChar}") && !f.Contains($"{Path.DirectorySeparatorChar}node_modules{Path.DirectorySeparatorChar}"))
            .Where(f => extensions.Contains(Path.GetExtension(f), StringComparer.OrdinalIgnoreCase));

    [Fact]
    public void NoXamlOutsideTokensHasHexColorsOrLiteralFontSizes()
    {
        var offenders = new List<string>();
        foreach (var file in SourceFiles(".xaml").Where(f => Path.GetFileName(f) != "Tokens.xaml"))
        {
            var text = File.ReadAllText(file);
            if (Regex.IsMatch(text, "#[0-9A-Fa-f]{6,8}\\b")) offenders.Add($"{Path.GetFileName(file)}: color hexadecimal literal");
            if (Regex.IsMatch(text, "FontSize=\"\\d")) offenders.Add($"{Path.GetFileName(file)}: FontSize literal");
            if (Regex.IsMatch(text, "(TextColor|BackgroundColor|Color)=\"(White|Black|Red|Blue|Green|Gray|Transparent)\"")) offenders.Add($"{Path.GetFileName(file)}: color con nombre literal");
        }
        Assert.True(offenders.Count == 0, string.Join(Environment.NewLine, offenders));
    }

    [Fact]
    public void TheLogosAreGeneratedFromTheBrandLogosWithoutTextAndNoScreenOrControlDefinesItsOwnStyles()
    {
        // Los logotipos de la app los genera apps/mobile/tools/logo-to-paths.py desde los de packages/brand (el texto va como trazos: ver ADR-M0-05).
        // Si la marca cambia, el SHA-256 de origen deja de coincidir y esta prueba obliga a regenerarlos.
        foreach (var (brandFile, appFile) in new[] { ("logo-dark.svg", "logo_dark.svg"), ("logo.svg", "logo_light.svg") })
        {
            var brand = Path.GetFullPath(Path.Combine(AppRoot(), "..", "..", "packages", "brand", "assets", brandFile));
            var generated = File.ReadAllText(Path.Combine(AppRoot(), "src", "FlightPlatform.Mobile", "Resources", "Images", appFile));
            Assert.True(File.Exists(brand), $"no se encontró packages/brand/assets/{brandFile}");
            var source = File.ReadAllText(brand);
            var sha = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(Normalize(source)))).ToLowerInvariant();
            Assert.Contains($"source-sha256: {sha}", generated);
            Assert.DoesNotContain("<text", generated);
            Assert.Equal(Regex.Match(source, "viewBox=\"([^\"]+)\"").Groups[1].Value, Regex.Match(generated, "viewBox=\"([^\"]+)\"").Groups[1].Value);
            var colors = (string text) => Regex.Matches(text, "fill=\"(#[0-9A-Fa-f]{6})\"").Select(m => m.Groups[1].Value.ToUpperInvariant()).ToHashSet();
            Assert.Equal(colors(source).OrderBy(c => c), colors(generated).OrderBy(c => c));
        }

        // §3.5: las pantallas y los controles usan los estilos base de Styles.xaml; no definen botones, campos ni tarjetas propios.
        foreach (var folder in new[] { "Pages", "Controls" })
            foreach (var xaml in Directory.EnumerateFiles(Path.Combine(AppRoot(), "src", "FlightPlatform.Mobile", folder), "*.xaml"))
            {
                var text = File.ReadAllText(xaml);
                Assert.DoesNotContain("<Style ", text);
                Assert.DoesNotContain("<Style.", text);
            }
    }

    [Fact]
    public void NoSvgOfTheAppResourcesContainsText()
    {
        // El Resizetizer de MAUI (Svg.Skia) falla con <text> según la versión de SkiaSharp (MAUIR0001 en CI): el texto de un SVG va siempre convertido en trazos.
        var resources = Path.Combine(AppRoot(), "src", "FlightPlatform.Mobile", "Resources");
        var svgs = Directory.EnumerateFiles(resources, "*.svg", SearchOption.AllDirectories).ToList();
        Assert.NotEmpty(svgs);
        foreach (var svg in svgs) Assert.False(Regex.IsMatch(File.ReadAllText(svg), "<text[ >]"), $"{Path.GetFileName(svg)} contiene <text>: conviértelo en trazos");
    }

    [Fact]
    public void EveryImageTheScreensNameIsPackaged()
    {
        // Un recurso mal escrito no falla al compilar: la imagen simplemente no aparece. Se revisan los nombres usados en XAML y en el código.
        var images = Path.Combine(AppRoot(), "src", "FlightPlatform.Mobile", "Resources", "Images");
        var packaged = Directory.EnumerateFiles(images).Select(f => Path.GetFileNameWithoutExtension(f)).ToHashSet();
        var used = new HashSet<string>();
        foreach (var file in SourceFiles(".xaml", ".cs").Where(f => f.Contains("FlightPlatform.Mobile" + Path.DirectorySeparatorChar) && !f.Contains("Tests")))
            foreach (Match m in Regex.Matches(File.ReadAllText(file), "\"((?:icon|logo|photo)_[a-z_]+)\\.(?:png|jpg)\"")) used.Add(m.Groups[1].Value);
        Assert.NotEmpty(used);
        Assert.True(used.All(packaged.Contains), "Imágenes sin recurso: " + string.Join(", ", used.Where(u => !packaged.Contains(u))));
        // Los iconos de la marca los arma ExperienceIconConverter con el nombre de la marca: cada uno debe existir.
        foreach (var icon in new[] { "luggage", "map_pin", "plane" }) Assert.Contains($"icon_{icon}_primary", packaged);
    }

    [Fact]
    public void RecoverPasswordOpensRecoveryAndThereIsNoFlightStatusLinkUntilM3()
    {
        var nav = File.ReadAllText(Path.Combine(AppRoot(), "src", "FlightPlatform.Mobile", "AppNav.cs"));
        Assert.Contains("\"/recuperar\" => ToRecoverAsync", nav);
        Assert.DoesNotContain("\"/estado\"", nav); // sin pantalla no hay enlace (el pie omite las rutas sin acción); «Estado de un vuelo» llega en M3
        var menu = File.ReadAllText(Path.Combine(AppRoot(), "src", "FlightPlatform.Mobile", "Controls", "MenuDrawer.xaml"));
        Assert.Contains("Recuperar contraseña", menu); Assert.DoesNotContain("Estado de un vuelo", menu);
    }

    [Fact]
    public void TheRecoveryLinkLeadsToTheNewPasswordScreenAndNeverOpensTheSessionByItself()
    {
        // H6: la vuelta del enlace de recuperación va a «Define tu nueva contraseña» (ruta propia, sin enlace en el menú ni en el pie).
        var app = Path.Combine(AppRoot(), "src", "FlightPlatform.Mobile");
        Assert.Contains("Route=\"newpassword\"", File.ReadAllText(Path.Combine(app, "AppShell.xaml")));
        Assert.Contains("\"//newpassword\"", File.ReadAllText(Path.Combine(app, "AppNav.cs")));
        var activity = File.ReadAllText(Path.Combine(app, "Platforms", "Android", "MainActivity.cs"));
        Assert.Contains("CallbackOutcome.PasswordRecovery", activity); Assert.Contains("ToNewPasswordAsync", activity);
        Assert.DoesNotContain("newpassword", File.ReadAllText(Path.Combine(app, "Controls", "MenuDrawer.xaml")));
        var page = File.ReadAllText(Path.Combine(app, "Pages", "NewPasswordPage.xaml"));
        Assert.Contains("Define tu nueva contraseña", File.ReadAllText(Path.Combine(AppRoot(), "src", "FlightPlatform.Mobile.Core", "ViewModels", "NewPasswordViewModel.cs")));
        Assert.Equal(2, Regex.Matches(page, "IsPassword=\"True\"").Count); // dos campos
    }

    [Fact]
    public void TheLightThemeOnlyIsForced()
    {
        var app = File.ReadAllText(Path.Combine(AppRoot(), "src", "FlightPlatform.Mobile", "App.xaml.cs"));
        Assert.Contains("AppTheme.Light", app);
    }

    [Fact]
    public void NoServiceRoleKeyOrJwtLiteralIsCommittedInTheApp()
    {
        var offenders = new List<string>();
        foreach (var file in SourceFiles(".cs", ".xaml", ".xml", ".csproj", ".props", ".json", ".md", ".ps1", ".yml").Where(f => !f.EndsWith("RepoRulesTests.cs") && !f.EndsWith("ViewModelTests.cs")))
        {
            var text = File.ReadAllText(file);
            if (Regex.IsMatch(text, "eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}")) offenders.Add($"{Path.GetFileName(file)}: parece un JWT");
            if (Regex.IsMatch(text, "service_role\\s*[\"':=]\\s*[\"']?[A-Za-z0-9._-]{20,}")) offenders.Add($"{Path.GetFileName(file)}: service_role con valor");
            if (Regex.IsMatch(text, "sb_secret_[A-Za-z0-9_-]{10,}")) offenders.Add($"{Path.GetFileName(file)}: clave secreta de Supabase");
        }
        Assert.True(offenders.Count == 0, string.Join(Environment.NewLine, offenders));
    }

    [Fact]
    public void TheSigningKeyAndLocalFilesAreIgnoredByGit()
    {
        var ignore = File.ReadAllText(Path.Combine(AppRoot(), ".gitignore"));
        foreach (var pattern in new[] { "*.jks", "*.keystore", "local.build.props", "local.build.ps1" }) Assert.Contains(pattern, ignore);
        Assert.Empty(SourceFiles(".jks", ".keystore"));
    }

    [Fact]
    public void TheAndroidManifestIsSafeAndHandlesTheAuthCallback()
    {
        var manifest = File.ReadAllText(Path.Combine(AppRoot(), "src", "FlightPlatform.Mobile", "Platforms", "Android", "AndroidManifest.xml"));
        Assert.Contains("android:allowBackup=\"false\"", manifest);
        Assert.DoesNotContain("usesCleartextTraffic=\"true\"", manifest); // el tráfico en claro solo a localhost y solo en depuración (network_security_config)
        Assert.Contains("android.permission.INTERNET", manifest);
        var activity = File.ReadAllText(Path.Combine(AppRoot(), "src", "FlightPlatform.Mobile", "Platforms", "Android", "MainActivity.cs"));
        Assert.Contains("DataScheme = \"gabatair\"", activity); Assert.Contains("DataHost = \"auth\"", activity); Assert.Contains("DataPath = \"/callback\"", activity);
    }

    [Fact]
    public void TheProjectTargetsOnlyAndroidWithApi26MinAndApi36Target()
    {
        var csproj = File.ReadAllText(Path.Combine(AppRoot(), "src", "FlightPlatform.Mobile", "FlightPlatform.Mobile.csproj"));
        Assert.Contains("<TargetFrameworks>net10.0-android</TargetFrameworks>", csproj);
        Assert.DoesNotMatch("net10.0-(ios|maccatalyst|windows)", csproj);
        Assert.Contains(">26.0</SupportedOSPlatformVersion>", csproj);
        Assert.Contains("<TargetPlatformVersion>36.0</TargetPlatformVersion>", csproj);
        var global = File.ReadAllText(Path.Combine(AppRoot(), "global.json"));
        Assert.Contains("\"version\": \"10.0.203\"", global); Assert.Contains("\"rollForward\": \"latestPatch\"", global);
    }

    [Fact]
    public void ReleaseBuildsAreNotSignedByTheProject()
    {
        var csproj = File.ReadAllText(Path.Combine(AppRoot(), "src", "FlightPlatform.Mobile", "FlightPlatform.Mobile.csproj"));
        Assert.DoesNotContain("AndroidKeyStore>true", csproj);
        Assert.DoesNotContain("AndroidSigningKeyPass", csproj);
        Assert.DoesNotContain("AndroidSigningStorePass", csproj);
    }
}
