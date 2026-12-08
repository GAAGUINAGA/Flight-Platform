/* global __dirname */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tokens } from '../../../packages/design-tokens/src/tokens';
import { FONT_FAMILY_BY_WEIGHT, toMauiColor, tokensToXaml } from './tokens-xaml';

const xamlPath = join(__dirname, '..', 'src', 'FlightPlatform.Mobile', 'Resources', 'Styles', 'Tokens.xaml');

describe('Tokens.xaml generado desde tokens.ts (D4)', () => {
  it('el archivo versionado coincide EXACTAMENTE con la salida del generador (si no, regenerar)', () => {
    expect(readFileSync(xamlPath, 'utf8').replace(/\r\n/g, '\n')).toBe(tokensToXaml());
  });
  it('convierte #RRGGBB y rgba() al formato #AARRGGBB de MAUI', () => {
    expect(toMauiColor('#0B2A5B')).toBe('#FF0B2A5B');
    expect(toMauiColor('#fff000')).toBe('#FFFFF000');
    expect(toMauiColor('rgba(11, 42, 91, 0.55)')).toBe('#8C0B2A5B');
    expect(toMauiColor('rgba(11, 42, 91, 0.20)')).toBe('#330B2A5B');
    expect(() => toMauiColor('red')).toThrow();
  });
  it('cada token de color, tamaño de letra, espacio y radio tiene su recurso con el valor de tokens.ts', () => {
    const xaml = tokensToXaml();
    for (const [name, value] of Object.entries(tokens.color)) expect(xaml).toContain(`<Color x:Key="Color${name[0].toUpperCase()}${name.slice(1)}">${toMauiColor(value)}</Color>`);
    for (const [name, value] of Object.entries(tokens.font.size)) expect(xaml).toContain(`x:Key="FontSize${name[0].toUpperCase()}${name.slice(1)}">${value}<`);
    for (const [name, value] of Object.entries(tokens.space)) expect(xaml).toContain(`x:Key="Space${name[0].toUpperCase()}${name.slice(1)}">${value}<`);
    for (const [name, value] of Object.entries(tokens.radius)) expect(xaml).toContain(`x:Key="Radius${name[0].toUpperCase()}${name.slice(1)}">${value}<`);
    expect(xaml).toContain(`x:Key="SizeControl">${tokens.size.control}<`);
  });
  it('hay una familia por cada peso de tokens.ts', () => {
    expect(Object.keys(FONT_FAMILY_BY_WEIGHT).sort()).toEqual(Object.keys(tokens.font.weight).sort());
  });
  it('la marca es la misma que la de la web: primary #0B2A5B y accent #C2410C', () => {
    const xaml = tokensToXaml();
    expect(xaml).toContain('x:Key="ColorPrimary">#FF0B2A5B<'); expect(xaml).toContain('x:Key="ColorAccent">#FFC2410C<');
  });
});
