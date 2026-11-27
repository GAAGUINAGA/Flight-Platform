/* global require */
import process from 'node:process';
import { setTimeout } from 'node:timers';
// Ciclo de vida de la telemetría (F12d-1, T1). No importa el índice de `shared`, `@grpc/grpc-js`, Nest ni Prisma.
// Sin TELEMETRY_TARGET (o con none, o con OTEL_SDK_DISABLED=true) no se carga el SDK y todo se comporta como antes.
import { readTelemetryConfig, type TelemetryConfig, type TelemetryEnv } from './config';

interface Running { config: TelemetryConfig; shutdown(): Promise<void>; forceFlush(): Promise<void> }
let running: Running | undefined;
let stopping: Promise<void> | undefined;

export function startTelemetry(env: TelemetryEnv = process.env): Running | undefined {
  if (running) return running;
  // Un TELEMETRY_TARGET no admitido (p. ej. google en F12d1) aborta el arranque con un mensaje claro.
  const config = readTelemetryConfig(env);
  if (!config.enabled) return undefined;
  try {
    // require perezoso: con la telemetría apagada no se carga ni un módulo de OpenTelemetry.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const handle = (require('./sdk') as typeof import('./sdk')).startSdk(config);
    running = { config, shutdown: handle.shutdown, forceFlush: handle.forceFlush };
    process.once('beforeExit', () => { void shutdownTelemetry(); });
    for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => { void shutdownTelemetry(); });
  } catch (error) {
    // La telemetría nunca debe impedir que el servicio arranque.
    process.stderr.write(`telemetry disabled: ${error instanceof Error ? error.name : 'error'}\n`);
  }
  return running;
}

/** Cierre ordenado: vacía el lote pendiente y detiene el SDK, con un tope para no retrasar el apagado. */
export function shutdownTelemetry(timeoutMs = 2000): Promise<void> {
  const current = running;
  if (!current) return Promise.resolve();
  stopping ??= Promise.race([current.shutdown(), new Promise<void>((resolve) => { setTimeout(resolve, timeoutMs).unref(); })]).catch(() => undefined);
  return stopping;
}

export function flushTelemetry(): Promise<void> { return running ? running.forceFlush() : Promise.resolve(); }
