import { randomUUID } from 'node:crypto';
import { status } from '@grpc/grpc-js';
import { type MetadataLike } from './security';
import { resolveRequestId } from './contract-log';

// Contrato v2 §6 regla 4 (audit-60 H3, ampliado en audit-61 H1; ADR-F12d1-07): `correlation_id`, `request_id` y `status` de los registros de operaciones RPC.
// `contractLogFields` los deriva de `correlationId`, `requestId` y `status`; este ayudante los entrega a los interceptores de cada servicio.

/** `x-request-id` de la metadata si es seguro registrarlo; si no, uno generado por operación (mismo criterio que el resto de los procesos). */
export function rpcRequestId(metadata: MetadataLike | undefined): string {
  return resolveRequestId(metadata?.get('x-request-id')?.[0]);
}

/** Campos a sumar al registro de una operación RPC: `correlationId` (nunca vacío), `requestId` y `status` (código gRPC numérico; 0 = OK). */
export function rpcLogFields(metadata: MetadataLike | undefined, correlationId: string | undefined, code: number = status.OK): { correlationId: string; requestId: string; status: number } {
  return { correlationId: correlationId || randomUUID(), requestId: rpcRequestId(metadata), status: code };
}
