using Android.App;
using Android.Content;
using Android.Content.PM;
using Android.OS;
using AndroidX.Core.View;
using FlightPlatform.Mobile.Core.Auth;
using Microsoft.Maui.Platform;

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

    protected override void OnResume()
    {
        base.OnResume();
        // La barra de estado lleva el azul de la marca (ColorPrimary de los tokens) con iconos claros, como la cabecera de la web.
        if (Microsoft.Maui.Controls.Application.Current?.Resources.TryGetValue("ColorPrimary", out var value) == true && value is Microsoft.Maui.Graphics.Color primary && Window is { } window)
        {
#pragma warning disable CA1422 // obsoleto desde la API 35, pero sigue siendo la forma de colorearla en las anteriores (mínima 26)
            window.SetStatusBarColor(primary.ToPlatform());
#pragma warning restore CA1422
            var controller = WindowCompat.GetInsetsController(window, window.DecorView);
            if (controller is not null) controller.AppearanceLightStatusBars = false;
        }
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
