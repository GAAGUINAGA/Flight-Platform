/* global __dirname, Buffer */
// F12d-1 · T11. Prueba de scripts (patrón de postman.spec.ts y local-auth.spec.ts): estática sobre up.ps1 y de comportamiento sobre health.cjs.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { join } from 'node:path';
import process from 'node:process';

const up = readFileSync(join(__dirname, 'up.ps1'), 'utf8');

describe('T11 up.ps1 -Telemetry', () => {
  it('declara -Telemetry y un endpoint local por defecto; no arranca Docker por su cuenta para el laboratorio', () => {
    expect(up).toMatch(/\[switch\]\$Telemetry/);
    expect(up).toMatch(/\$TelemetryEndpoint = 'http:\/\/127\.0\.0\.1:4318'/);
    expect(up).toMatch(/TelemetryEndpoint debe ser local/);
    expect(up).not.toMatch(/observability\/docker-compose/);
    expect(up).not.toMatch(/docker compose -f observability/);
  });
  it('si el Collector no responde, avisa y sigue sin telemetría', () => {
    expect(up).toMatch(/Test-PortOpen \$telemetryUri\.Port/);
    expect(up).toMatch(/sigue SIN telemetría/);
  });
  it('pasa TELEMETRY_TARGET=lab, el endpoint y OTEL_SERVICE_NAME solo por el entorno de cada proceso, y solo con -Telemetry', () => {
    const helper = /function Add-TelemetryVars[\s\S]*?\n}/.exec(up)![0];
    expect(helper).toMatch(/if \(-not \$telemetryOn\) \{ return \}/);
    expect(helper).toMatch(/\$Vars\['TELEMETRY_TARGET'\] = 'lab'/);
    expect(helper).toMatch(/\$Vars\['OTEL_EXPORTER_OTLP_ENDPOINT'\] = \$TelemetryEndpoint/);
    expect(helper).toMatch(/\$Vars\['OTEL_SERVICE_NAME'\] = \$ServiceName/);
    // Ningún otro lugar fija estas variables (nada en el entorno de la terminal ni en archivos).
    expect(up.match(/\['TELEMETRY_TARGET'\]/g)).toHaveLength(1);
    expect(up).not.toMatch(/SetEnvironmentVariable\('(TELEMETRY|OTEL)/);
  });
  it('cada uno de los 10 procesos recibe su service.name fp-<servicio>', () => {
    expect(up).toMatch(/Add-TelemetryVars \$vars "fp-\$\(\$svc\.Name\)"/); // los siete microservicios (inventory, pricing, ancillaries, ticketing, operations, webhooks, reservation)
    for (const name of ['fp-esb', 'fp-gateway', 'fp-graphql']) expect(up).toContain(`'${name}'`);
    expect(up.match(/^\s+Add-TelemetryVars \$/gm)).toHaveLength(4); // servicios, esb, gateway y graphql
  });
  it('local:health recibe --telemetry solo cuando se usó -Telemetry', () => {
    expect(up).toMatch(/if \(\$telemetryOn\) \{ \$healthArgs \+= @\('--telemetry'/);
  });
});

describe('T11 health.cjs --telemetry', () => {
  const healthBody = { status: 'HEALTHY', nodo_id: 'n', nombre_proveedor: 'p', dependencias: Array.from({ length: 7 }, (_, index) => ({ nombre: `s${index}`, status: 'UP', latencia_ms: 1 })) };
  const run = (gatewayPort: number, extra: string[]) => new Promise<{ status: number | null; stdout: string }>((resolve) => {
    const child = spawn(process.execPath, [join(__dirname, 'health.cjs'), '--url', `http://127.0.0.1:${gatewayPort}`, ...extra]);
    let stdout = ''; child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
    child.once('exit', (status) => resolve({ status, stdout }));
  });

  it('informa el Collector (OK o AVISO) sin cambiar el resultado de la salud; sin --telemetry no dice nada', async () => {
    const gateway = http.createServer((_request, response) => { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(healthBody)); });
    const collector = net.createServer((socket) => { socket.end(); });
    const listen = (server: net.Server | http.Server) => new Promise<number>((resolve) => { server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port)); });
    const gatewayPort = await listen(gateway); const collectorPort = await listen(collector);
    try {
      const up1 = await run(gatewayPort, ['--telemetry', `127.0.0.1:${collectorPort}`]);
      expect(up1.status).toBe(0); expect(up1.stdout).toMatch(/OK\s+collector OTLP 127\.0\.0\.1:\d+/);
    } finally { collector.close(); }
    const down = await run(gatewayPort, ['--telemetry', `127.0.0.1:${collectorPort}`]);
    const plain = await run(gatewayPort, []);
    gateway.close();
    expect(down.status).toBe(0); // un Collector caído no rompe la salud
    expect(down.stdout).toMatch(/AVISO collector OTLP .*no responde/);
    expect(plain.status).toBe(0); expect(plain.stdout).not.toMatch(/collector/);
  });
});
