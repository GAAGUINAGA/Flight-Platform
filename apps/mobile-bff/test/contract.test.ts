/* global __dirname */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { harness } from './helpers';

/**
 * Prueba de contrato (diseño §2.6): cada ruta registrada en el BFF está en contracts/mobile/mobile-bff-openapi.yaml y viceversa,
 * ninguna coincide con rutas de administración, y el contrato móvil NO es el del socio (contracts/openapi/ no se toca).
 */
const spec = readFileSync(join(__dirname, '..', '..', '..', 'contracts', 'mobile', 'mobile-bff-openapi.yaml'), 'utf8').replace(/\r\n/g, '\n'); // un clon en Windows trae CRLF
const specRoutes = [...spec.matchAll(/^ {2}(\/mobile\/v1\/[^\s:]+):\s*\n((?: {4}.*\n|\n)+?)(?=^ {2}\/|^components:)/gm)].flatMap((match) =>
  [...match[2].matchAll(/^ {4}(get|post|put|delete):/gm)].map((method) => `${method[1].toUpperCase()} ${match[1]}`));

const registeredRoutes = (app: INestApplication): string[] => {
  const router = (app.getHttpAdapter().getInstance() as { router?: { stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }> }; _router?: { stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }> } });
  const stack = (router.router ?? router._router)?.stack ?? [];
  return stack.flatMap((layer) => (layer.route ? Object.keys(layer.route.methods).map((method) => `${method.toUpperCase()} ${layer.route!.path.replace(/:(\w+)/g, '{$1}')}`) : []));
};

describe('contrato BFF ↔ app', () => {
  it('cada ruta registrada está en el OpenAPI y cada ruta del OpenAPI está registrada', async () => {
    const h = await harness();
    try {
      const registered = registeredRoutes(h.app).sort();
      expect(registered.length).toBeGreaterThanOrEqual(6);
      expect(registered).toEqual([...specRoutes].sort());
    } finally { await h.app.close(); }
  });
  it('ninguna ruta del contrato ni del BFF es de administración, operaciones, promociones, eventos ni v1', () => {
    for (const route of specRoutes) expect(route).not.toMatch(/admin|operaciones|promociones|events|webhook|\/v1\/vuelos/i);
    expect(specRoutes.every((route) => route.includes('/mobile/v1/'))).toBe(true);
  });
  it('declara que NO es el contrato con el socio y no define salesChannel, paymentChannel ni provider', () => {
    expect(spec).toContain('NO es el contrato con el socio');
    for (const banned of ['salesChannel:', 'paymentChannel:', 'provider:']) expect(spec).not.toContain(banned);
  });
});
