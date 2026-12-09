namespace FlightPlatform.Mobile;

/// <summary>
/// Navegación entre las pantallas de la app. La web es la referencia: sus enlaces (<c>brand.footer</c>: «/», «/estado», «/acceso», «/registro», «/recuperar»)
/// abren la pantalla equivalente; si esa pantalla aún no existe en la app, el enlace no se muestra (ver <see cref="ForWebPath"/>).
/// </summary>
public static class AppNav
{
	public static Task ToSearchAsync() => GoAsync("//main");
	public static Task ToLoginAsync(bool signUp = false) => GoAsync($"//login?mode={(signUp ? "signup" : "signin")}");
	public static Task ToRecoverAsync() => GoAsync("//login?mode=recover");
	public static Task ToHomeAsync() => GoAsync("//home");
	public static Task ToTripsAsync() => GoAsync("//trips");
	public static Task ToStatusAsync() => GoAsync("//status");
	public static Task ToAccountAsync() => GoAsync("//account");
	/// <summary>«Define tu nueva contraseña»: la abre el enlace de recuperación del correo (no hay enlace en el menú ni en el pie).</summary>
	public static Task ToNewPasswordAsync() => GoAsync("//newpassword");

	/// <summary>La acción de una ruta de la web, o null si la app todavía no tiene esa pantalla (p. ej. «/estado» llega en M3).</summary>
	public static Func<Task>? ForWebPath(string path) => path switch
	{
		"/" => ToSearchAsync,
		"/estado" => ToStatusAsync,
		"/acceso" => () => ToLoginAsync(false),
		"/registro" => () => ToLoginAsync(true),
		// «Recuperar contraseña» abre el acceso directamente en el modo de recuperación (la web usa otra página para lo mismo).
		"/recuperar" => ToRecoverAsync,
		_ => null
	};

	private static async Task GoAsync(string route)
	{
		try
		{
			await Shell.Current.GoToAsync(route);
			if (route == "//main" && Shell.Current.CurrentPage is SearchPage search) await search.ScrollToTopAsync();
		}
		catch (InvalidOperationException) { /* la navegación aún no está lista */ }
	}
}
