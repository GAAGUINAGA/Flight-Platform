import { status } from '@grpc/grpc-js';
import { type MetadataLike } from './security';

// Contrato v2 §6 regla 4 (F12d-1, audit-60 H3): `request_id` y `status` en los registros de operaciones RPC.
// `contractLogFields` los deriva de `requestId` y `status`; este ayudante los entrega a los interceptores de cada servicio.
const REQUEST_ID = /^[\w.:-]{1,128}$/;

/** `x-request-id` de la metadata si es seguro registrarlo; si no, el `correlationId` (mismo criterio en todos los servicios). */
export function rpcRequestId(metadata: MetadataLike | undefined, correlationId: string | undefined): string | undefined {
  const value = metadata?.get('x-request-id')?.[0];
  return typeof value === 'string' && REQUEST_ID.test(value) ? value : correlationId;
}

/** Campos a sumar al registro de una operación RPC: `requestId` y `status` (código gRPC numérico; 0 = OK). */
export function rpcLogFields(metadata: MetadataLike | undefined, correlationId: string | undefined, code: number = status.OK): { requestId?: string; status: number } {
  const requestId = rpcRequestId(metadata, correlationId);
  return { ...(requestId ? { requestId } : {}), status: code };
}
