using Android.App;
using Android.Content;
using Android.Content.PM;
using Android.OS;
using FlightPlatform.Mobile.Core.Auth;

namespace FlightPlatform.Mobile;

/// <summary>
/// Actividad única. Recibe <c>gabatair://auth/callback?code=…</c> (enlaces del correo de Supabase: confirmación y recuperación) y canjea el código con PKCE.
/// El esquema propio puede ser reclamado por otra app: PKCE lo neutraliza (sin el verifier, que vive en el almacenamiento cifrado, el código no sirve).
/// </summary>
[Activity(Theme = "@style/Maui.SplashTheme", MainLauncher = true, LaunchMode = LaunchMode.SingleTop, ConfigurationChanges = ConfigChanges.ScreenSize | ConfigChanges.Orientation | ConfigChanges.UiMode | ConfigChanges.ScreenLayout | ConfigChanges.SmallestScreenSize | ConfigChanges.Density)]
[IntentFilter([Intent.ActionView], Categories = [Intent.CategoryDefault, Intent.CategoryBrowsable], DataScheme = "gabatair", DataHost = "auth", DataPath = "/callback")]
public class MainActivity : MauiAppCompatActivity
{
    protected override void OnCreate(Bundle? savedInstanceState)
    {
        base.OnCreate(savedInstanceState);
        Forward(Intent);
    }

    protected override void OnNewIntent(Intent? intent)
    {
        base.OnNewIntent(intent);
        Forward(intent);
    }

    private static void Forward(Intent? intent)
    {
        var data = intent?.Data?.ToString();
        if (intent?.Action != Intent.ActionView || string.IsNullOrEmpty(data)) return;
        var session = IPlatformApplication.Current?.Services.GetService<SessionManager>();
        if (session is null) return;
        _ = Task.Run(async () =>
        {
            try { await session.HandleCallbackAsync(new Uri(data)); }
            catch (AuthException) { /* un enlace vencido o ya usado: el usuario vuelve a la pantalla de acceso */ }
        });
    }
}
