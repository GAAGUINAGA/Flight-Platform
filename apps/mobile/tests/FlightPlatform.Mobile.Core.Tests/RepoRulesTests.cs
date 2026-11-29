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
    public void TheLogoIsTheBrandLogoOfThePackageAndEveryScreenUsesTheBaseStyles()
    {
        // El logotipo de la app es una copia (MAUI exige un nombre con guion bajo) del de packages/brand: si la marca cambia, esta prueba obliga a recopiarlo.
        var brand = Path.GetFullPath(Path.Combine(AppRoot(), "..", "..", "packages", "brand", "assets", "logo-dark.svg"));
        var copy = Path.Combine(AppRoot(), "src", "FlightPlatform.Mobile", "Resources", "Images", "logo_dark.svg");
        Assert.True(File.Exists(brand), "no se encontró packages/brand/assets/logo-dark.svg");
        Assert.Equal(File.ReadAllText(brand).Replace("\r\n", "\n"), File.ReadAllText(copy).Replace("\r\n", "\n"));

        // §3.5: las pantallas usan los estilos base de Styles.xaml; no definen botones, campos ni tarjetas propios.
        foreach (var page in Directory.EnumerateFiles(Path.Combine(AppRoot(), "src", "FlightPlatform.Mobile", "Pages"), "*.xaml"))
        {
            var text = File.ReadAllText(page);
            Assert.DoesNotContain("<Style ", text);
            Assert.DoesNotContain("<Style.", text);
        }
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
