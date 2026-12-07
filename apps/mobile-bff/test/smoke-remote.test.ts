/* global __dirname */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// H7: scripts/smoke-remote.ps1 prueba el BFF DESPLEGADO contra el Gateway real. No lleva valores fijos (la URL es un parámetro obligatorio), no envía credenciales y solo lee.
const script = readFileSync(join(__dirname, '..', 'scripts', 'smoke-remote.ps1'), 'utf8');
describe('smoke-remote.ps1', () => {
  it('recibe la URL por parámetro obligatorio y no trae ninguna URL ni credencial fija', () => {
    expect(script).toMatch(/\[Parameter\(Mandatory = \$true\)\]\[string\]\$BffUrl/);
    expect(script).not.toMatch(/run\.app|onrender\.com|supabase\.co|eyJ[A-Za-z0-9_-]{10,}|sb_(publishable|secret)_|Authorization/i);
  });
  it('comprueba lo pedido: health, deep, airports, config, /me 401, administración 404 y una búsqueda con totalOffers > 0', () => {
    for (const piece of ["'/mobile/v1/health'", "'/mobile/v1/health?deep=1'", "'/mobile/v1/airports'", "'/mobile/v1/config'", "'/mobile/v1/me'", "'/api/admin/v1/flights'", "'/mobile/v1/flights/search'", 'totalOffers -gt 0', '$Status -eq 401', '$p.Status -eq 404']) expect(script).toContain(piece.replace('$Status', '$p.Status'));
    expect(script).toContain('exit 1');
  });
});
