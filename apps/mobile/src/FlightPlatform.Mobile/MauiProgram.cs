using System.Reflection;
using FlightPlatform.Mobile.Core.Auth;
using FlightPlatform.Mobile.Core.Bff;
using FlightPlatform.Mobile.Core.Common;
using FlightPlatform.Mobile.Core.ViewModels;
using Microsoft.Extensions.Logging;

namespace FlightPlatform.Mobile;

public static class MauiProgram
{
	public static MauiApp CreateMauiApp()
	{
		var builder = MauiApp.CreateBuilder();
		builder
			.UseMauiApp<App>()
			.ConfigureFonts(fonts =>
			{
				fonts.AddFont("Inter-Regular.ttf", "InterRegular");
				fonts.AddFont("Inter-Medium.ttf", "InterMedium");
				fonts.AddFont("Inter-SemiBold.ttf", "InterSemiBold");
				fonts.AddFont("Inter-Bold.ttf", "InterBold");
			});

#if DEBUG
		builder.Logging.AddDebug();
#endif

#if ANDROID
		// Los campos de la web tienen borde y radio (Border «FieldBox»): se quita el subrayado y el fondo propios de Android.
		Microsoft.Maui.Handlers.EntryHandler.Mapper.AppendToMapping("FieldWithoutUnderline", (handler, _) => handler.PlatformView.Background = null);
		Microsoft.Maui.Handlers.PickerHandler.Mapper.AppendToMapping("FieldWithoutUnderline", (handler, _) => handler.PlatformView.Background = null);
		Microsoft.Maui.Handlers.DatePickerHandler.Mapper.AppendToMapping("FieldWithoutUnderline", (handler, _) => handler.PlatformView.Background = null);
#endif

		var config = LoadConfig();
		var services = builder.Services;
		services.AddSingleton(config);
		services.AddSingleton(TimeProvider.System);
		services.AddSingleton<ISecureStore, SecureStoreAdapter>();
		services.AddSingleton<IPreferenceStore, PreferenceStoreAdapter>();
		services.AddSingleton<DeviceFingerprint>();

		// Autenticación: DIRECTO a Supabase (sin BFF), con un HttpClient sin los handlers del BFF.
		services.AddHttpClient<SupabaseAuthClient>(client => client.Timeout = TimeSpan.FromSeconds(30));
		services.AddSingleton<SessionManager>();
		services.AddSingleton<ICurrentUser>(provider => provider.GetRequiredService<SessionManager>());
		services.AddSingleton<HeaderViewModel>(); // cabecera y menú de la marca: un solo estado para todas las pantallas

		// BFF: errores (más externo) → correlación/dispositivo → token con renovación en un solo vuelo.
		services.AddSingleton<FirstContactTracker>();
		services.AddSingleton<ReadRunner>(provider => new ReadRunner(provider.GetRequiredService<TimeProvider>(), provider.GetRequiredService<FirstContactTracker>()));
		services.AddTransient<ErrorHandler>();
		services.AddTransient<CorrelationHandler>();
		services.AddTransient<AuthHandler>();
		services.AddHttpClient<IBffClient, BffClient>(client =>
			{
				client.BaseAddress = Uri.TryCreate(config.BffBaseUrl.TrimEnd('/') + "/", UriKind.Absolute, out var uri) ? uri : new Uri("http://localhost:4100/");
				client.Timeout = Timeout.InfiniteTimeSpan; // los plazos los fija ReadRunner (25 s; 90 s en «primer contacto»)
			})
			.AddHttpMessageHandler<ErrorHandler>()
			.AddHttpMessageHandler<CorrelationHandler>()
			.AddHttpMessageHandler<AuthHandler>();

		// La compra (M2): una sola compra en curso (sesión en memoria) y las claves de idempotencia en almacenamiento persistente.
		// Una excepción de un manejador no cierra la app: se registra solo su tipo (nunca mensaje ni datos).
		Core.Common.Guard.Sink = message => Android.Util.Log.Warn("GabatAIR", message);
		TaskScheduler.UnobservedTaskException += (_, e) => { Core.Common.Guard.Report(e.Exception.GetBaseException(), "tarea"); e.SetObserved(); };
		services.AddSingleton<Core.Purchase.INavigator, ShellNavigator>();
		services.AddSingleton<Core.Purchase.PurchaseSession>();
		services.AddSingleton(provider => new Core.Purchase.PurchaseIntents(provider.GetRequiredService<IPreferenceStore>()));
		services.AddSingleton<Core.Purchase.PurchaseService>();
		services.AddTransient<HoldBannerViewModel>();
		services.AddTransient<OfferViewModel>();
		services.AddTransient<PassengerViewModel>();
		services.AddTransient<PaymentViewModel>();
		services.AddTransient<ConfirmationViewModel>();
		services.AddTransient<OfferPage>();
		services.AddTransient<PassengerPage>();
		services.AddTransient<PaymentPage>();
		services.AddTransient<ConfirmationPage>();
		// Mis viajes (M3): lecturas con la política de la sesión, postventa con el patrón de la compra y pases cifrados en el teléfono.
		services.AddSingleton<Core.AfterSales.SessionReads>();
		services.AddSingleton<Core.Passes.OfflinePassStore>();
		services.AddSingleton<Core.AfterSales.AfterSalesService>();
		services.AddTransient<Core.Bff.IAfterSalesClient>(provider => (Core.Bff.IAfterSalesClient)provider.GetRequiredService<IBffClient>());
		services.AddTransient<HomeViewModel>();
		services.AddTransient<TripsViewModel>();
		services.AddTransient<TripDetailViewModel>();
		services.AddTransient<ManageViewModel>();
		services.AddTransient<CheckInViewModel>();
		services.AddTransient<FlightStatusViewModel>();
		services.AddTransient<HomePage>();
		services.AddTransient<TripsPage>();
		services.AddTransient<TripDetailPage>();
		services.AddTransient<ManagePage>();
		services.AddTransient<CheckInPage>();
		services.AddTransient<FlightStatusPage>();
		services.AddTransient<LoginViewModel>();
		services.AddTransient<SearchViewModel>();
		services.AddTransient<AccountViewModel>();
		services.AddTransient<NewPasswordViewModel>();
		services.AddTransient<LoginPage>();
		services.AddTransient<SearchPage>();
		services.AddTransient<AccountPage>();
		services.AddTransient<NewPasswordPage>();
		services.AddTransient<ConfigMissingPage>();

		return builder.Build();
	}

	/// <summary>Lee la configuración inyectada al compilar (AssemblyMetadata). Sin valores, la app muestra una pantalla de configuración incompleta.</summary>
	private static AppConfig LoadConfig()
	{
		var assembly = typeof(MauiProgram).Assembly;
		string Read(string key) => assembly.GetCustomAttributes<AssemblyMetadataAttribute>().FirstOrDefault(a => a.Key == key)?.Value ?? string.Empty;
		return new AppConfig(Read("BffBaseUrl"), Read("SupabaseUrl"), Read("SupabaseAnonKey"), AppInfo.Current.VersionString);
	}
}

internal sealed class SecureStoreAdapter : ISecureStore
{
	public Task<string?> GetAsync(string key) => SecureStorage.Default.GetAsync(key);
	public Task SetAsync(string key, string value) => SecureStorage.Default.SetAsync(key, value);
	public void Remove(string key) => SecureStorage.Default.Remove(key);
}

internal sealed class PreferenceStoreAdapter : IPreferenceStore
{
	public string? Get(string key) => Preferences.Default.ContainsKey(key) ? Preferences.Default.Get<string?>(key, null) : null;
	public void Set(string key, string value) => Preferences.Default.Set(key, value);
}
