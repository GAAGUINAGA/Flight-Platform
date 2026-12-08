using FlightPlatform.Mobile.Core.Purchase;

namespace FlightPlatform.Mobile.Behaviors;

/// <summary>
/// Pone los guiones de AAAA-MM-DD mientras se escribe. El texto NUNCA se reescribe dentro del propio evento TextChanged (en Android eso reentra en el EditText nativo y
/// cierra la app): se reescribe en el siguiente turno del hilo de la interfaz, con un guardia contra la reentrada y el cursor siempre dentro del texto.
/// La lógica de formato vive en <see cref="DateMask"/> (Core, con pruebas).
/// </summary>
public sealed class DateEntryBehavior : Behavior<Entry>
{
	private Entry? entry;
	private bool applying;
	private bool pending;

	protected override void OnAttachedTo(Entry bindable)
	{
		base.OnAttachedTo(bindable);
		entry = bindable;
		bindable.TextChanged += OnTextChanged;
	}

	protected override void OnDetachingFrom(Entry bindable)
	{
		bindable.TextChanged -= OnTextChanged;
		entry = null;
		base.OnDetachingFrom(bindable);
	}

	private void OnTextChanged(object? sender, TextChangedEventArgs e)
	{
		try
		{
			if (applying || pending || entry is null) return;
			var current = entry.Text ?? "";
			if (DateMask.Apply(current, entry.CursorPosition).Text == current) return;
			pending = true;
			entry.Dispatcher.Dispatch(Reformat);
		}
		catch (Exception ex) { Core.Common.Guard.Report(ex); }
	}

	private void Reformat()
	{
		pending = false;
		try
		{
			var target = entry;
			if (target is null) return;
			var current = target.Text ?? "";
			var result = DateMask.Apply(current, target.CursorPosition);
			if (result.Text == current) return;
			applying = true;
			try
			{
				target.Text = result.Text;
				target.CursorPosition = Math.Clamp(result.Cursor, 0, result.Text.Length);
			}
			finally { applying = false; }
		}
		catch (Exception ex) { Core.Common.Guard.Report(ex); }
	}
}
