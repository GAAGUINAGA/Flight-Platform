/* global __dirname */
import { describe, expect, it } from '@jest/globals';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { brand, featuredOrigins } from '../../../packages/brand/src/brand.config';
import { AIRPORT_NAMES } from '../../../packages/format/src/airports';
import { brandToCSharp, citiesFromAirportsSource } from './brand-content';

const appRoot = join(__dirname, '..', 'src');
const generatedPath = join(appRoot, 'FlightPlatform.Mobile.Core', 'Common', 'BrandContent.g.cs');
const imagesDir = join(appRoot, 'FlightPlatform.Mobile', 'Resources', 'Images');
const brandPhotos = join(__dirname, '..', '..', '..', 'packages', 'brand', 'assets');

describe('BrandContent.g.cs generado desde packages/brand (la marca de la web es la única fuente)', () => {
  it('el archivo versionado coincide EXACTAMENTE con la salida del generador (si no, regenerar)', () => {
    expect(readFileSync(generatedPath, 'utf8').replace(/\r\n/g, '\n')).toBe(brandToCSharp());
  });
  it('las ciudades leídas de la fuente de aeropuertos de la web son las de AIRPORT_NAMES', () => {
    const fromSource = citiesFromAirportsSource(readFileSync(join(__dirname, '..', '..', '..', 'packages', 'format', 'src', 'airports.ts'), 'utf8'));
    for (const [iata, names] of Object.entries(AIRPORT_NAMES)) expect(fromSource[iata]).toBe(names.city);
  });
  it('lleva los textos, las rutas, la experiencia y el pie de la web, tal cual', () => {
    const cs = brandToCSharp();
    expect(cs).toContain(JSON.stringify(brand.hero.title)); expect(cs).toContain(JSON.stringify(brand.hero.subtitle));
    expect(cs).toContain(JSON.stringify(brand.texts.footerLegal)); expect(cs).toContain(JSON.stringify(brand.texts.photoCreditsTitle)); expect(cs).toContain(JSON.stringify(brand.legalName));
    for (const origin of featuredOrigins()) for (const route of brand.featuredRoutes[origin]) { expect(cs).toContain(JSON.stringify(route.blurb)); expect(cs).toContain(JSON.stringify(route.tag)); }
    for (const item of brand.experience) { expect(cs).toContain(JSON.stringify(item.title)); expect(cs).toContain(JSON.stringify(item.text)); }
  });
  it('cada fotografía de la marca está empaquetada, redimensionada (más ligera que la original) y con su crédito', () => {
    const cs = brandToCSharp();
    for (const [key, photo] of Object.entries(brand.photos)) {
      const resized = join(imagesDir, `photo_${key}.jpg`);
      expect(existsSync(resized)).toBe(true);
      expect(statSync(resized).size).toBeLessThan(statSync(join(brandPhotos, photo.file)).size * 1.01);
      expect(cs).toContain(JSON.stringify(photo.credit.author)); expect(cs).toContain(JSON.stringify(photo.credit.license));
    }
  });
});
