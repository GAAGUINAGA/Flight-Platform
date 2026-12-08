/* global __dirname */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COUNTRIES } from '../../../packages/shared/src/countries';
import { countriesToCSharp } from './countries-cs';

const generatedPath = join(__dirname, '..', 'src', 'FlightPlatform.Mobile.Core', 'Common', 'Countries.g.cs');

describe('Countries.g.cs generado desde packages/shared (la lista de países de la web es la única fuente)', () => {
  it('el archivo versionado coincide con la salida del generador', () => {
    expect(readFileSync(generatedPath, 'utf8').replace(/\r\n/g, '\n')).toBe(countriesToCSharp());
  });
  it('trae todos los países, con código ISO-2 y prefijo numérico', () => {
    const text = countriesToCSharp();
    expect((text.match(/new\("/g) ?? []).length).toBe(COUNTRIES.length);
    for (const country of COUNTRIES) { expect(country.code).toMatch(/^[A-Z]{2}$/); expect(country.dial).toMatch(/^\d{1,4}$/); }
    expect(text).toContain('new("EC", "Ecuador", "593")');
  });
});
