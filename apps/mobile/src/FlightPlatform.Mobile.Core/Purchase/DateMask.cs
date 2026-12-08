namespace FlightPlatform.Mobile.Core.Purchase;

/// <summary>Resultado de aplicar la máscara: el texto formateado y la posición del cursor, siempre dentro de [0, Text.Length].</summary>
public readonly record struct MaskResult(string Text, int Cursor);

/// <summary>
/// Máscara AAAA-MM-DD para un campo de texto. Es PURA (sin vista): recibe el texto tal como quedó tras la edición y dónde estaba el cursor, y devuelve el texto formateado
/// y el cursor colocado después del mismo número de dígitos. Sirve para escribir, borrar (también a través de un guion), pegar y editar en medio.
/// </summary>
public static class DateMask
{
    public const int MaxDigits = 8;

    public static MaskResult Apply(string? text, int cursor)
    {
        text ??= "";
        var position = Math.Clamp(cursor, 0, text.Length);
        // Dígitos ASCII antes del cursor: el cursor se recoloca tras ese mismo número de dígitos (los guiones no cuentan).
        var before = 0; var digits = new System.Text.StringBuilder(MaxDigits);
        for (var i = 0; i < text.Length; i++)
        {
            if (!char.IsAsciiDigit(text[i])) continue;
            if (digits.Length < MaxDigits) { digits.Append(text[i]); if (i < position) before++; }
        }
        var formatted = DateInput.Format(digits.ToString());
        return new MaskResult(formatted, CursorAfter(formatted, before));
    }

    private static int CursorAfter(string formatted, int digitsBefore)
    {
        if (digitsBefore <= 0) return 0;
        var seen = 0;
        for (var i = 0; i < formatted.Length; i++)
        {
            if (!char.IsAsciiDigit(formatted[i])) continue;
            if (++seen == digitsBefore) return Math.Min(i + 1, formatted.Length);
        }
        return formatted.Length;
    }
}
