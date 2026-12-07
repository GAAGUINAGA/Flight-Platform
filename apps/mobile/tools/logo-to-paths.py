"""Genera los logotipos de la app (logo_dark.svg y logo_light.svg) con el texto convertido en trazos.

Motivo (CI de M1): el Resizetizer de MAUI dibuja los SVG con Svg.Skia, y con `<text>` falla en algunas combinaciones de versiones
(MissingMethodException en SKTextBlob.CreatePositioned, MAUIR0001). Sin `<text>` no depende de SkiaSharp para el texto, y el logotipo
se ve igual en cualquier teléfono (no necesita la fuente instalada).

Reproducible: parte de packages/brand/assets/logo.svg y logo-dark.svg (que no se tocan) y de Inter-Bold.ttf de la app (SIL OFL 1.1).
Cada salida lleva el SHA-256 de su origen; una prueba exige que coincida. Uso (desde la raíz del repositorio; requiere `pip install fonttools`):

    python apps/mobile/tools/logo-to-paths.py

Diferencia aceptada: no se aplica el kerning del par de letras (GPOS); solo el avance de cada letra y el `letter-spacing` del original.
"""
import hashlib
import re
import xml.etree.ElementTree as ET
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[3]
BRAND = ROOT / 'packages' / 'brand' / 'assets'
IMAGES = ROOT / 'apps' / 'mobile' / 'src' / 'FlightPlatform.Mobile' / 'Resources' / 'Images'
FONT = ROOT / 'apps' / 'mobile' / 'src' / 'FlightPlatform.Mobile' / 'Resources' / 'Fonts' / 'Inter-Bold.ttf'
SVG = '{http://www.w3.org/2000/svg}'
TARGETS = [('logo-dark.svg', 'logo_dark.svg'), ('logo.svg', 'logo_light.svg')]


def normalized(path: Path) -> bytes:
    return path.read_bytes().decode('utf-8').replace('\r\n', '\n').encode('utf-8')


def number(value: float) -> str:
    return f'{value:.2f}'.rstrip('0').rstrip('.')


def text_paths(font: TTFont, text: ET.Element) -> list[tuple[str, str]]:
    """Lista de (color, trazo) para un <text>: un trazo por tramo de color, con el avance y el letter-spacing del original."""
    size = float(text.get('font-size'))
    spacing = float(text.get('letter-spacing', '0'))
    x = float(text.get('x'))
    y = float(text.get('y'))
    base = text.get('fill')
    glyphs, cmap, upem = font.getGlyphSet(), font.getBestCmap(), font['head'].unitsPerEm
    scale = size / upem
    runs: list[tuple[str, str]] = [(base, text.text or '')]
    for child in text:
        runs.append((child.get('fill', base), child.text or ''))
        runs.append((base, child.tail or ''))
    out: list[tuple[str, str]] = []
    for color, content in runs:
        pen = SVGPathPen(glyphs, ntos=number)
        for char in content:
            name = cmap[ord(char)]
            glyphs[name].draw(TransformPen(pen, (scale, 0, 0, -scale, x, y)))  # el eje Y de la fuente va hacia arriba
            x += glyphs[name].width * scale + spacing
        if pen.getCommands(): out.append((color, pen.getCommands()))
    return out


def convert(font: TTFont, source: Path, target: Path) -> None:
    ET.register_namespace('', SVG[1:-1])
    root = ET.parse(source).getroot()
    title = root.find(f'{SVG}title').text
    lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{root.get("viewBox")}" role="img" aria-label="{title}">',
        f'  <!-- GENERADO por apps/mobile/tools/logo-to-paths.py desde packages/brand/assets/{source.name}: el texto va como trazos, sin elementos de texto. NO editar a mano. -->',
        f'  <!-- source-sha256: {hashlib.sha256(normalized(source)).hexdigest()} -->'
    ]
    for node in root:
        if node.tag == f'{SVG}path':
            lines.append(f'  <path d="{node.get("d")}" fill="{node.get("fill")}"/>')
        elif node.tag == f'{SVG}text':
            lines += [f'  <path d="{d}" fill="{color}"/>' for color, d in text_paths(font, node)]
    lines.append('</svg>')
    target.write_text('\n'.join(lines) + '\n', encoding='utf-8', newline='\n')
    print(target.relative_to(ROOT))


if __name__ == '__main__':
    inter = TTFont(FONT)
    for brand_file, app_file in TARGETS:
        convert(inter, BRAND / brand_file, IMAGES / app_file)
