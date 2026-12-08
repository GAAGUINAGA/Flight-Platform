namespace FlightPlatform.Mobile.Controls;

public partial class LoadStateView : ContentView
{
	public event EventHandler? Retry;
	public LoadStateView() => InitializeComponent();
	private void OnRetry(object? sender, EventArgs e) => Retry?.Invoke(this, e);
	private async void OnSignIn(object? sender, EventArgs e) => await AppNav.ToLoginAsync();
}
