using FlightPlatform.Mobile.Core.Passes;

namespace FlightPlatform.Mobile.Controls;

/// <summary>Dibuja el código del pase módulo a módulo (blanco con margen de silencio, negro encima) para que cualquier lector lo decodifique. Sin código, no dibuja nada.</summary>
public sealed class BarcodeView : GraphicsView
{
	public static readonly BindableProperty CodeProperty = BindableProperty.Create(nameof(Code), typeof(BarcodeMatrix), typeof(BarcodeView), null, propertyChanged: (b, _, _) => ((BarcodeView)b).Invalidate());
	public BarcodeMatrix? Code { get => (BarcodeMatrix?)GetValue(CodeProperty); set => SetValue(CodeProperty, value); }
	public BarcodeView() { Drawable = new Painter(this); HeightRequest = 220; WidthRequest = 220; HorizontalOptions = LayoutOptions.Center; }

	private sealed class Painter(BarcodeView owner) : IDrawable
	{
		public void Draw(ICanvas canvas, RectF area)
		{
			canvas.FillColor = Colors.White; canvas.FillRectangle(area);
			if (owner.Code is not { } code) return;
			const int quiet = 4;
			var cellsX = code.Width + quiet * 2; var cellsY = code.Height + quiet * 2;
			var rows = code.Type == "PDF417" ? 3f : 1f; // PDF417 es apaisado: sus filas son más altas
			var cell = MathF.Max(1, MathF.Floor(MathF.Min(area.Width / cellsX, area.Height / (cellsY * rows))));
			var cellH = cell * rows;
			var left = (area.Width - cell * cellsX) / 2; var top = (area.Height - cellH * cellsY) / 2;
			canvas.FillColor = Colors.Black;
			for (var x = 0; x < code.Width; x++)
				for (var y = 0; y < code.Height; y++)
					if (code.Modules[x, y]) canvas.FillRectangle(left + (x + quiet) * cell, top + (y + quiet) * cellH, cell, cellH);
		}
	}
}
