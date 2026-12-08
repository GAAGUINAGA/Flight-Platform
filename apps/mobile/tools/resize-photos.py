"""Redimensiona las fotografías de la marca (packages/brand/assets/photos, solo lectura) para empaquetarlas en la app.

Uso (desde la raíz del repositorio; requiere Pillow): python apps/mobile/tools/resize-photos.py
Escribe apps/mobile/src/FlightPlatform.Mobile/Resources/Images/photo_<clave>.jpg (MAUI/Android exigen minúsculas y guion bajo).
Las tarjetas de destino se muestran a ~355 dp de ancho (≈ 1000 px en un teléfono de 446 dpi): 800 px de ancho bastan.
El encabezado cubre toda la tarjeta del buscador con «cover»: se reduce a 1080 px de ancho (el ancho de pantalla).
Las fotos llevan licencia CC (ver packages/brand/assets/photos/CREDITS.md): la app las marca como redimensionadas en sus créditos.
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / "packages" / "brand" / "assets" / "photos"
DST = ROOT / "apps" / "mobile" / "src" / "FlightPlatform.Mobile" / "Resources" / "Images"
MAX_WIDTH = {"hero": 1080}  # el resto: 800
DEFAULT_WIDTH = 800
QUALITY = 78
QUALITY_BY_KEY = {"hero": 62}  # el encabezado va bajo un velo azul: tolera más compresión

for source in sorted(SRC.glob("*.jpg")):
    key = source.stem
    with Image.open(source) as image:
        image = image.convert("RGB")
        width = MAX_WIDTH.get(key, DEFAULT_WIDTH)
        if image.width > width:
            image = image.resize((width, round(image.height * width / image.width)), Image.LANCZOS)
        target = DST / f"photo_{key}.jpg"
        image.save(target, "JPEG", quality=QUALITY_BY_KEY.get(key, QUALITY), optimize=True, progressive=False)  # sin EXIF
        print(f"{key}: {source.stat().st_size} -> {target.stat().st_size} bytes ({image.width}x{image.height})")
