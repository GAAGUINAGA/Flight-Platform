import { tokens } from '../../../packages/design-tokens/src/tokens';

/**
 * Segunda salida de los tokens de diseño (D4): `Tokens.xaml` para MAUI, generado desde la MISMA fuente que `tokens.css`
 * (`packages/design-tokens/src/tokens.ts`). Nada de esto se escribe a mano: cambiar la marca = editar `tokens.ts` y regenerar.
 * Función pura (sin E/S): la prueba compara su salida con el archivo versionado.
 */
const pascal = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);

/** `#RRGGBB` o `rgba(r, g, b, a)` → `#AARRGGBB` (el formato de color de MAUI). */
export function toMauiColor(value: string): string {
  const hex = /^#([0-9A-Fa-f]{6})$/.exec(value);
  if (hex) return `#FF${hex[1].toUpperCase()}`;
  const rgba = /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*([0-9.]+)\s*\)$/.exec(value);
  if (!rgba) throw new Error(`Color no soportado: ${value}`);
  const byte = (n: number): string => n.toString(16).toUpperCase().padStart(2, '0');
  return `#${byte(Math.round(Number(rgba[4]) * 255))}${byte(Number(rgba[1]))}${byte(Number(rgba[2]))}${byte(Number(rgba[3]))}`;
}

/** Familias de la fuente por peso: MAUI no tiene «peso», así que cada peso es una fuente registrada (Inter estático, OFL). */
export const FONT_FAMILY_BY_WEIGHT: Readonly<Record<string, string>> = { regular: 'InterRegular', medium: 'InterMedium', semibold: 'InterSemiBold', bold: 'InterBold' };

export function tokensToXaml(): string {
  const lines: string[] = [];
  const add = (line: string): void => { lines.push(`  ${line}`); };
  const section = (title: string): void => { lines.push('', `  <!-- ${title} -->`); };

  section('Colores');
  for (const [name, value] of Object.entries(tokens.color)) {
    add(`<Color x:Key="Color${pascal(name)}">${toMauiColor(value)}</Color>`);
    add(`<SolidColorBrush x:Key="Brush${pascal(name)}" Color="{StaticResource Color${pascal(name)}}" />`);
  }
  section('Tipografía: familias (una por peso), tamaños en sp e interlineado');
  for (const [weight, family] of Object.entries(FONT_FAMILY_BY_WEIGHT)) add(`<x:String x:Key="Font${pascal(weight)}">${family}</x:String>`);
  for (const [name, value] of Object.entries(tokens.font.size)) add(`<x:Double x:Key="FontSize${pascal(name)}">${value}</x:Double>`);
  for (const [name, value] of Object.entries(tokens.font.lineHeight)) add(`<x:Double x:Key="LineHeight${pascal(name)}">${value}</x:Double>`);
  section('Espaciado (x:Double y Thickness uniforme)');
  for (const [name, value] of Object.entries(tokens.space)) {
    add(`<x:Double x:Key="Space${pascal(name)}">${value}</x:Double>`);
    add(`<Thickness x:Key="Pad${pascal(name)}">${value}</Thickness>`);
  }
  section('Radios');
  for (const [name, value] of Object.entries(tokens.radius)) {
    add(`<x:Double x:Key="Radius${pascal(name)}">${value}</x:Double>`);
    add(`<CornerRadius x:Key="Corner${pascal(name)}">${value}</CornerRadius>`);
  }
  section('Tamaños (control y cabecera)');
  add(`<x:Double x:Key="SizeControl">${tokens.size.control}</x:Double>`);
  add(`<x:Double x:Key="SizeControlSmall">${tokens.size.controlSmall}</x:Double>`);
  add(`<x:Double x:Key="SizeHeader">${tokens.size.header}</x:Double>`);

  return [
    '<?xml version="1.0" encoding="UTF-8" ?>',
    '<!-- GENERADO por apps/mobile/tools/generate-tokens-xaml.ts desde packages/design-tokens/src/tokens.ts. NO EDITAR A MANO. -->',
    '<ResourceDictionary xmlns="http://schemas.microsoft.com/dotnet/2021/maui" xmlns:x="http://schemas.microsoft.com/winfx/2009/xaml">',
    ...lines,
    '</ResourceDictionary>',
    ''
  ].join('\n');
}
