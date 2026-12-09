using ZXing;
using ZXing.Common;

namespace FlightPlatform.Mobile.Core.Passes;

/// <summary>El código del pase como una matriz de módulos (true = oscuro) lista para dibujar. <see cref="Text"/> es EXACTAMENTE el código de barras del servidor.</summary>
public sealed record BarcodeMatrix(string Text, string Type, bool[,] Modules)
{
    public int Width => Modules.GetLength(0);
    public int Height => Modules.GetLength(1);
}

/// <summary>
/// Codifica el <c>barcode</c> del pase (E22) sin transformarlo. El tipo lo fija el servidor: <c>QR</c> (el normal), <c>AZTEC</c> o <c>PDF417</c>. Si el texto no cabe en el código, devuelve null
/// y la pantalla muestra el texto en claro (nunca un código que decodifique otra cosa).
/// </summary>
public static class QrCodes
{
    public static BarcodeMatrix? Encode(string barcode, string type)
    {
        if (string.IsNullOrEmpty(barcode)) return null;
        var format = type switch { "AZTEC" => BarcodeFormat.AZTEC, "PDF417" => BarcodeFormat.PDF_417, _ => BarcodeFormat.QR_CODE };
        var options = new EncodingOptions { Margin = 0, PureBarcode = true };
        if (format == BarcodeFormat.QR_CODE) options.Hints[EncodeHintType.ERROR_CORRECTION] = ZXing.QrCode.Internal.ErrorCorrectionLevel.M;
        // IATA BCBP es ASCII y ahí no se toca nada. Con otros caracteres el código lleva su juego declarado (ECI, UTF-8) para que cualquier lector devuelva el MISMO texto.
        if (barcode.Any(c => c > 127)) options.Hints[EncodeHintType.CHARACTER_SET] = "UTF-8";
        try
        {
            var writer = new MultiFormatWriter();
            var matrix = writer.encode(barcode, format, 0, 0, options.Hints);
            var modules = new bool[matrix.Width, matrix.Height];
            for (var x = 0; x < matrix.Width; x++) for (var y = 0; y < matrix.Height; y++) modules[x, y] = matrix[x, y];
            return new BarcodeMatrix(barcode, type, modules);
        }
        catch (Exception ex) when (ex is WriterException or ArgumentException) { return null; }
    }

    /// <summary>Decodifica una matriz (con el mismo margen de silencio que añade el dibujo) para comprobar que el código dice lo mismo que el servidor. Lo usan las pruebas.</summary>
    public static string? Decode(BarcodeMatrix code, int scale = 6, int quiet = 4)
    {
        var width = (code.Width + 2 * quiet) * scale; var height = (code.Height + 2 * quiet) * scale;
        var pixels = new byte[width * height]; Array.Fill(pixels, (byte)255);
        for (var x = 0; x < code.Width; x++) for (var y = 0; y < code.Height; y++)
            if (code.Modules[x, y]) for (var dx = 0; dx < scale; dx++) for (var dy = 0; dy < scale; dy++) pixels[((y + quiet) * scale + dy) * width + (x + quiet) * scale + dx] = 0;
        var source = new RGBLuminanceSource(pixels, width, height, RGBLuminanceSource.BitmapFormat.Gray8);
        var reader = new MultiFormatReader();
        var hints = new Dictionary<DecodeHintType, object> { [DecodeHintType.TRY_HARDER] = true, [DecodeHintType.POSSIBLE_FORMATS] = new List<BarcodeFormat> { BarcodeFormat.QR_CODE, BarcodeFormat.AZTEC, BarcodeFormat.PDF_417 } };
        return reader.decode(new BinaryBitmap(new HybridBinarizer(source)), hints)?.Text;
    }
}
