/* global process */
import { describe, expect, it, jest } from '@jest/globals';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { contractValidator } from '../src/infrastructure/contract-validator';
import { buildCorpus, CORPUS_DIR, serialize, type CorpusFile } from './corpus-generator';

/**
 * Corpus de compatibilidad con la app (MOVIL #6, decisión 2). `contracts/mobile/corpus/` guarda, por operación, cuerpos que el validador ACEPTA; la prueba xUnit
 * `CorpusTests` los deserializa TODOS con los DTO de la app. Aquí se exige que el archivo coincida con lo que se genera ahora (misma semilla) y que cada caso siga aceptado.
 * Regenerar: `UPDATE_CORPUS=1 npx jest test/corpus.test.ts` (desde apps/mobile-bff).
 */
jest.setTimeout(120_000);
const norm = (text: string): string => text.replace(/\r\n/g, '\n');
const corpus = buildCorpus();

describe('corpus de cuerpos aceptados', () => {
  if (process.env.UPDATE_CORPUS === '1') it('escribe el corpus', () => {
    mkdirSync(CORPUS_DIR, { recursive: true });
    for (const file of corpus) writeFileSync(join(CORPUS_DIR, `${file.operationId}.json`), serialize(file));
    expect(existsSync(CORPUS_DIR)).toBe(true);
  });
  it('hay un archivo por operación y ninguno de más', () => {
    expect(readdirSync(CORPUS_DIR).filter((f) => f.endsWith('.json')).sort()).toEqual(corpus.map((f) => `${f.operationId}.json`).sort());
  });
  it.each(corpus.map((file) => [file.operationId, file] as [string, CorpusFile]))('%s: el archivo coincide EXACTAMENTE con lo que se genera (misma semilla)', (id, file) => {
    expect(norm(readFileSync(join(CORPUS_DIR, `${id}.json`), 'utf8'))).toBe(norm(serialize(file)));
  });
  it.each(corpus.map((file) => [file.operationId, file] as [string, CorpusFile]))('%s: cada caso del archivo sigue ACEPTADO por el validador, y hay casos de cada estado declarado', (id, file) => {
    const onDisk = JSON.parse(readFileSync(join(CORPUS_DIR, `${id}.json`), 'utf8')) as CorpusFile;
    for (const c of onDisk.cases) expect({ name: c.name, violation: contractValidator.check(onDisk.operation, c.status, c.body) }).toEqual({ name: c.name, violation: null });
    expect([...new Set(onDisk.cases.map((c) => c.status))].sort()).toEqual([...new Set(file.cases.map((c) => c.status))].sort());
    expect(onDisk.cases.length).toBeGreaterThan(5);
  });
  it('cubre el 200 de cada operación con casos variados (nulos, opcionales ausentes, valores límite)', () => {
    for (const file of corpus) { const ok = file.cases.filter((c) => c.status === 200); /* releaseHold solo admite dos cuerpos distintos (un `holdId` y un booleano): dos casos agotan su espacio. */ expect({ op: file.operationId, many: ok.length >= (file.operationId === 'releaseHold' ? 2 : 3) }).toEqual({ op: file.operationId, many: true }); }
    const search = corpus.find((f) => f.operationId === 'searchFlights')!.cases.filter((c) => c.status === 200);
    expect(search.length).toBeGreaterThan(100);
  });
});
