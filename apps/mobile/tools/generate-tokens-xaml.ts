/* global __dirname */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { tokensToXaml } from './tokens-xaml';

// Escribe Tokens.xaml en el proyecto MAUI. Uso: npx tsx apps/mobile/tools/generate-tokens-xaml.ts (desde la raíz, tras `npm ci`).
export const TOKENS_XAML_PATH = join(__dirname, '..', 'src', 'FlightPlatform.Mobile', 'Resources', 'Styles', 'Tokens.xaml');
writeFileSync(TOKENS_XAML_PATH, tokensToXaml());
process.stdout.write('mobile: Tokens.xaml generado\n');
