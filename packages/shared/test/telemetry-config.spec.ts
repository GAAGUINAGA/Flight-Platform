import { DEFAULT_PROPAGATE_TO, readTelemetryConfig } from '../src/telemetry/config';
import { createOriginMatcher } from '../src/telemetry/origins';

describe('telemetría: lector de configuración (T1/T2)', () => {
  it('sin variables: apagada (none)', () => {
    const config = readTelemetryConfig({});
    expect(config).toMatchObject({ enabled: false, target: 'none', requestRatio: 1, schedulerRatio: 0.05, edge: false });
  });
  it('lab enciende con endpoint y nombre de servicio; el borde se reconoce por nombre', () => {
    const config = readTelemetryConfig({ TELEMETRY_TARGET: 'lab', OTEL_SERVICE_NAME: 'fp-gateway', OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318' });
    expect(config).toMatchObject({ enabled: true, target: 'lab', serviceName: 'fp-gateway', endpoint: 'http://127.0.0.1:4318', edge: true, environment: 'local' });
  });
  it('OTEL_SDK_DISABLED=true apaga aunque el destino sea lab', () => {
    expect(readTelemetryConfig({ TELEMETRY_TARGET: 'lab', OTEL_SDK_DISABLED: 'true' }).enabled).toBe(false);
  });
  it('google se rechaza con un mensaje claro (es de F12d4) y un destino desconocido también', () => {
    expect(() => readTelemetryConfig({ TELEMETRY_TARGET: 'google' })).toThrow(/F12d4/);
    expect(() => readTelemetryConfig({ TELEMETRY_TARGET: 'otro' })).toThrow(/inválido/);
  });
  it('tasas: valores válidos, y los inválidos o fuera de rango vuelven al valor por defecto', () => {
    expect(readTelemetryConfig({ FP_TRACE_REQUEST_RATIO: '0.5', FP_TRACE_SCHEDULER_RATIO: '0' })).toMatchObject({ requestRatio: 0.5, schedulerRatio: 0 });
    expect(readTelemetryConfig({ FP_TRACE_REQUEST_RATIO: 'x', FP_TRACE_SCHEDULER_RATIO: '7' })).toMatchObject({ requestRatio: 1, schedulerRatio: 0.05 });
  });
  it('orígenes propios por defecto: solo 127.0.0.1 y localhost en los puertos de la plataforma', () => {
    const own = createOriginMatcher(readTelemetryConfig({}).propagateTo);
    expect(DEFAULT_PROPAGATE_TO.length).toBeGreaterThan(0);
    expect(own('127.0.0.1', 3100)).toBe(true);
    expect(own('localhost', 50057)).toBe(true);
    expect(own('127.0.0.1', 9999)).toBe(false);
    expect(own('booking.example.com', 443)).toBe(false);
  });
  it('FP_TRACE_PROPAGATE_TO acepta host, host:puerto y URL', () => {
    const own = createOriginMatcher(readTelemetryConfig({ FP_TRACE_PROPAGATE_TO: 'fp-esb.run.app, https://fp-gw.example.org, 10.0.0.1:8080' }).propagateTo);
    expect(own('fp-esb.run.app', 443)).toBe(true);
    expect(own('fp-gw.example.org', 443)).toBe(true);
    expect(own('fp-gw.example.org', 80)).toBe(false);
    expect(own('10.0.0.1', 8080)).toBe(true);
    expect(own('10.0.0.1', 8081)).toBe(false);
  });
});
