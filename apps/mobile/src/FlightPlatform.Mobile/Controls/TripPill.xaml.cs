using System.Windows.Input;

namespace FlightPlatform.Mobile.Controls;

public partial class TripPill : ContentView
{
	public static readonly BindableProperty TextProperty = BindableProperty.Create(nameof(Text), typeof(string), typeof(TripPill), string.Empty);
	public static readonly BindableProperty IsSelectedProperty = BindableProperty.Create(nameof(IsSelected), typeof(bool), typeof(TripPill), false);
	public static readonly BindableProperty CommandProperty = BindableProperty.Create(nameof(Command), typeof(ICommand), typeof(TripPill));

	public string Text { get => (string)GetValue(TextProperty); set => SetValue(TextProperty, value); }
	public bool IsSelected { get => (bool)GetValue(IsSelectedProperty); set => SetValue(IsSelectedProperty, value); }
	public ICommand? Command { get => (ICommand?)GetValue(CommandProperty); set => SetValue(CommandProperty, value); }

	public TripPill()
	{
		InitializeComponent();
		Box.BindingContext = this; // solo el interior: el BindingContext del control sigue siendo el de la pantalla que lo usa
	}

	private void OnTapped(object? sender, TappedEventArgs e)
	{
		if (Command?.CanExecute(null) == true) Command.Execute(null);
	}
}
