import { afterEach, describe, expect, it } from '@jest/globals';
import supertest from 'supertest';
import { AIRPORTS, isKnownAirport } from '../src/vendor/airports';
import { todayAt } from '../src/vendor/datetime';
import { harness, ok, type Harness } from './helpers';

/** E03 y E25: las reglas del buscador son las de la web (platform/web/src/search/search-model.ts). La hora del servidor se fija en 2026-12-01 12:00 UTC. */
const FP = 'fp-test-0123456789';
let h: Harness;
const http = (): ReturnType<typeof supertest> => supertest(h.app.getHttpServer());
afterEach(async () => { await h?.app.close(); });

const leg = (origin: string, destination: string, departureDate: string): { origin: string; destination: string; departureDate: string } => ({ origin, destination, departureDate });
const search = (itineraries: unknown[], passengers: Record<string, number> = { adults: 1 }) =>
  http().post('/mobile/v1/flights/search').set('X-Device-Fingerprint', FP).send({ itineraries, passengers });
const fieldsOf = (body: { error: { fields: Array<{ path: string; reason: string }> } }): string[] => body.error.fields.map((field) => `${field.path}:${field.reason}`);

describe('E25 aeropuertos', () => {
  it('devuelve la tabla de la web con su zona IANA, sin llamar al Gateway y cacheable', async () => {
    h = await harness();
    const res = await http().get('/mobile/v1/airports');
    expect(res.status).toBe(200); expect(res.headers['cache-control']).toBe('public, max-age=3600');
    expect(res.body.airports).toHaveLength(AIRPORTS.length); expect(res.body.airports.length).toBeGreaterThanOrEqual(19);
    expect(res.body.airports.find((a: { iata: string }) => a.iata === 'GPS')).toEqual({ iata: 'GPS', city: 'Baltra (Galápagos)', name: 'Seymour', country: 'Ecuador', zone: 'Pacific/Galapagos' });
    expect(h.gateway.sent).toHaveLength(0);
    expect(res.body.airports.map((a: { city: string }) => a.city)).toEqual([...res.body.airports.map((a: { city: string }) => a.city)].sort((a: string, b: string) => a.localeCompare(b, 'es')));
  });
});

describe('E03 reglas del buscador (iguales a la web)', () => {
  it('acepta ida, ida y vuelta, y multidestino ordenado; reenvía solo lo validado', async () => {
    h = await harness({ handler: () => ok({ totalOffers: 0, offers: [] }) });
    expect((await search([leg('UIO', 'GPS', '2026-12-15')])).status).toBe(200);
    expect((await search([leg('UIO', 'GPS', '2026-12-15'), leg('GPS', 'UIO', '2026-12-15')])).status).toBe(200); // vuelta el mismo día: permitido
    expect((await search([leg('UIO', 'GYE', '2026-12-15'), leg('GYE', 'CUE', '2026-12-20'), leg('CUE', 'UIO', '2026-12-22')], { adults: 2, youths: 1, children: 1, infants: 2 })).status).toBe(200);
    expect(h.gateway.sent).toHaveLength(3);
  });

  it('rechaza un aeropuerto fuera de la lista (nada de texto libre) y origen igual a destino', async () => {
    h = await harness();
    const res = await search([leg('ZZZ', 'UIO', '2026-12-15'), leg('UIO', 'UIO', '2026-12-15')]);
    expect(res.status).toBe(400);
    expect(fieldsOf(res.body)).toEqual(['itineraries.0.origin:INVALID_FORMAT', 'itineraries.1.destination:INCONSISTENT']);
    expect(isKnownAirport('ZZZ')).toBe(false); expect(h.gateway.sent).toHaveLength(0);
  });

  it('la fecha mínima es HOY en la zona del aeropuerto de origen (no la del servidor)', async () => {
    // 2026-12-01 12:00 UTC: en Madrid ya es 1 dic (13:00); en Miami y Quito, 1 dic (07:00)… pero a las 03:00 UTC del 2 dic en Madrid sería 2 dic y en Quito 1 dic.
    h = await harness({ handler: () => ok({ totalOffers: 0, offers: [] }) });
    h.clock.time = Date.parse('2026-12-02T03:00:00Z');
    expect(todayAt('MAD', new Date(h.clock.now()))).toBe('2026-12-02'); expect(todayAt('UIO', new Date(h.clock.now()))).toBe('2026-12-01');
    expect((await search([leg('UIO', 'GYE', '2026-12-01')])).status).toBe(200); // en Quito todavía es 1 dic
    const res = await search([leg('MAD', 'UIO', '2026-12-01')]); // en Madrid ya pasó
    expect(res.status).toBe(400); expect(fieldsOf(res.body)).toEqual(['itineraries.0.departureDate:OUT_OF_RANGE']);
    expect(res.body.error.fields[0].message).toBe('La fecha ya pasó en el aeropuerto de origen.');
  });

  it('la vuelta (o un tramo) no puede ser anterior al tramo previo; no hay fecha máxima, como en la web', async () => {
    h = await harness({ handler: () => ok({ totalOffers: 0, offers: [] }) });
    const bad = await search([leg('UIO', 'GPS', '2026-12-20'), leg('GPS', 'UIO', '2026-12-19')]);
    expect(bad.status).toBe(400); expect(fieldsOf(bad.body)).toEqual(['itineraries.1.departureDate:INCONSISTENT']);
    expect((await search([leg('UIO', 'GPS', '2030-06-01')])).status).toBe(200);
  });

  it.each([
    [{ adults: 0 }, 'Debe viajar al menos un adulto.'],
    [{ adults: 1, infants: 2 }, 'Cada infante debe viajar con un adulto.'],
    [{ adults: 5, youths: 2, children: 1, infants: 2 }, 'Puedes buscar hasta 9 pasajeros.'] // 10 con los infantes: la web los cuenta en el total
  ])('cantidades %j → passengers: %s', async (passengers, message) => {
    h = await harness();
    const res = await search([leg('UIO', 'GPS', '2026-12-15')], passengers);
    expect(res.status).toBe(400); expect(res.body.error.fields).toHaveLength(1);
    expect(res.body.error.fields[0]).toMatchObject({ path: 'passengers', message }); expect(h.gateway.sent).toHaveLength(0);
  });

  it('nueve pasajeros con infantes incluidos es el máximo permitido', async () => {
    h = await harness({ handler: () => ok({ totalOffers: 0, offers: [] }) });
    expect((await search([leg('UIO', 'GPS', '2026-12-15')], { adults: 4, youths: 2, children: 1, infants: 2 })).status).toBe(200);
  });

  it('un error de reglas no repite lo que el usuario escribió', async () => {
    h = await harness();
    const res = await search([leg('QQQ', 'UIO', '2026-12-15')]);
    expect(JSON.stringify(res.body)).not.toContain('QQQ');
  });
});
