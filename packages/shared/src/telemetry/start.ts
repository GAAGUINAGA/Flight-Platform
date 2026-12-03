// Punto de entrada de arranque (F12d-1, T1/T8). Va como PRIMERA sentencia de cada main.ts:
//   import '@flight-platform/shared/dist/src/telemetry/start';
// Solo importa ./runtime (y este, ./config): ni el índice de `shared`, ni @grpc/grpc-js, Nest o Prisma antes de iniciar el SDK.
import { startTelemetry } from './runtime';

startTelemetry();
