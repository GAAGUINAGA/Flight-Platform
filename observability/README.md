# Laboratorio de observabilidad (local)

Solo para la plataforma local (`npm run local:up`). Nunca se despliega. Todo escucha en `127.0.0.1`.
Diseño: `docs/dev/f12d-diseno-telemetria.md` §9.

## Perfil `trazas` (F12d-1)

Encender (antes de `local:up -- -Telemetry`):

```powershell
docker compose -f observability/docker-compose.yml --profile trazas up -d
```

Apagar (al terminar; la memoria libre es escasa):

```powershell
docker compose -f observability/docker-compose.yml --profile trazas down
```

| Servicio | Puerto | Para qué |
|---|---|---|
| OTel Collector | 4317 (gRPC), 4318 (HTTP), 8889 (`/metrics`) | Recibe lo que exportan los procesos con `-Telemetry` |
| Jaeger v2 | http://127.0.0.1:16686 | Trazas (en memoria: se pierden al apagar) |
| Prometheus | http://127.0.0.1:9090 | Métricas (vacías hasta F12d-3) |
| Grafana | http://127.0.0.1:3300 (admin / admin, solo local) | Fuentes Prometheus y Jaeger ya aprovisionadas |

Uso: `npm run local:up -- -SkipDocker -Telemetry`, `npm run local:journey`, y en Jaeger elegir el servicio `fp-gateway`
(o buscar el tag `fp.correlation_id`). Sin `-Telemetry` la plataforma no exporta nada.

Sin Docker, para probar la exportación se puede usar el receptor falso: `node scripts/local-platform/otlp-receiver.cjs --port 4318 --out .local/telemetry-spans.jsonl`.

## Otros perfiles

- `registros` (Elasticsearch, Kibana, Filebeat): vacío hasta F12d-3.
- `todo`: por ahora equivale a `trazas`.
