/* global __dirname */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { countriesToCSharp } from './countries-cs';

// Escribe Countries.g.cs en el proyecto Core. Uso: npx tsx apps/mobile/tools/generate-countries.ts (desde la raíz, tras `npm ci`).
export const COUNTRIES_PATH = join(__dirname, '..', 'src', 'FlightPlatform.Mobile.Core', 'Common', 'Countries.g.cs');
writeFileSync(COUNTRIES_PATH, countriesToCSharp());
process.stdout.write('mobile: Countries.g.cs generado\n');
