using FlightPlatform.Mobile.Core.Common;

namespace FlightPlatform.Mobile.Controls;

/// <summary>Un enlace del pie: su texto y la acción que abre la pantalla equivalente de la app.</summary>
public sealed record FooterLinkView(string Label, Func<Task> Open);
public sealed record FooterColumnView(string Title, IReadOnlyList<FooterLinkView> Links);

public partial class BrandFooter : ContentView
{
	private bool creditsOpen;

	public string About => BrandContent.About;
	public string Copyright => $"© {DateTime.Now.Year} {BrandContent.LegalName}";
	public string Legal => BrandContent.FooterLegal;

	/// <summary>Las columnas de la web (<c>brand.footer</c>), sin los enlaces cuya pantalla todavía no existe en la app.</summary>
	public IReadOnlyList<FooterColumnView> Columns { get; } = BrandContent.Footer
		.Select(column => new FooterColumnView(column.Title, column.Links
			.Select(link => (link.Label, Open: AppNav.ForWebPath(link.To)))
			.Where(link => link.Open is not null)
			.Select(link => new FooterLinkView(link.Label, link.Open!))
			.ToList()))
		.Where(column => column.Links.Count > 0)
		.ToList();

	public BrandFooter()
	{
		InitializeComponent();
		Root.BindingContext = this;
		BuildCredits();
		ShowCredits();
	}

	private async void OnLinkTapped(object? sender, TappedEventArgs e)
	{
		if (sender is BindableObject { BindingContext: FooterLinkView link }) await link.Open();
	}

	private void OnCreditsTapped(object? sender, TappedEventArgs e) { creditsOpen = !creditsOpen; ShowCredits(); }

	private void ShowCredits()
	{
		CreditsToggle.Text = $"{(creditsOpen ? "▼" : "▶")} {BrandContent.PhotoCreditsTitle}";
		CreditsList.IsVisible = creditsOpen;
	}

	/// <summary>«{descripción}: {autor}, {licencia} (redimensionada).», con el autor y la licencia como enlaces (CC BY-SA exige indicar la licencia y que se modificó).</summary>
	private void BuildCredits()
	{
		var link = (Color)Application.Current!.Resources["ColorLink"];
		foreach (var photo in BrandContent.Photos)
		{
			var text = new FormattedString();
			text.Spans.Add(new Span { Text = $"{photo.Alt}: " });
			text.Spans.Add(LinkSpan(photo.Author, photo.SourceUrl, link));
			text.Spans.Add(new Span { Text = ", " });
			text.Spans.Add(LinkSpan(photo.License, photo.LicenseUrl, link));
			text.Spans.Add(new Span { Text = " (redimensionada)." });
			CreditsList.Add(new Label { FormattedText = text, Style = (Style)Application.Current.Resources["Hint"] });
		}
	}

	private static Span LinkSpan(string text, string url, Color color)
	{
		var span = new Span { Text = text, TextColor = color, TextDecorations = TextDecorations.Underline };
		span.GestureRecognizers.Add(new TapGestureRecognizer { Command = new Command(async () => { try { await Launcher.Default.OpenAsync(url); } catch (Exception ex) when (ex is not OutOfMemoryException) { /* sin navegador: no pasa nada */ } }) });
		return span;
	}
}
