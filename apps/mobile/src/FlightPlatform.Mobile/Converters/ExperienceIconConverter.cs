using System.Globalization;

namespace FlightPlatform.Mobile.Converters;

/// <summary>El nombre de icono de la marca («luggage», «map-pin», «plane») → el recurso empaquetado («icon_luggage_primary.png»), con el trazo en el azul de marca como en la web.</summary>
public sealed class ExperienceIconConverter : IValueConverter
{
	public object Convert(object? value, Type targetType, object? parameter, CultureInfo culture) =>
		$"icon_{(value as string ?? string.Empty).Replace('-', '_')}_primary.png";

	public object ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) => throw new NotSupportedException();
}
