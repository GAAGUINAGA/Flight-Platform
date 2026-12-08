/* global __dirname */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { brandToCSharp } from './brand-content';

// Escribe BrandContent.g.cs en el proyecto Core. Uso: npx tsx apps/mobile/tools/generate-brand-content.ts (desde la raíz, tras `npm ci`).
export const BRAND_CONTENT_PATH = join(__dirname, '..', 'src', 'FlightPlatform.Mobile.Core', 'Common', 'BrandContent.g.cs');
writeFileSync(BRAND_CONTENT_PATH, brandToCSharp());
process.stdout.write('mobile: BrandContent.g.cs generado\n');
