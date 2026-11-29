#!/bin/sh
# Humo del contenedor del BFF móvil (M1): construye la imagen (contexto = raíz), la ejecuta con NODE_ENV=production y PORT=8080 con datos ficticios y comprueba
#   - GET /mobile/v1/health responde 200 {"bff":"UP"} desde el contenedor;
#   - la copia de las reglas de pasajeros se generó DENTRO de la imagen (E24 responde, no 500);
#   - no corre como root; una ruta de administración responde 404.
# Uso: sh apps/mobile-bff/scripts/image-smoke.sh [nombre-de-la-imagen]. Todos los valores son ficticios; no imprime credenciales.
set -u
image="${1:-mobile-bff-smoke}"; container="mobile-bff-smoke-$$"; port="${MOBILE_BFF_SMOKE_PORT:-18100}"
cleanup() { docker rm -f "$container" >/dev/null 2>&1 || true; rm -f "/tmp/mobile-bff-health.$$"; }
trap cleanup EXIT

docker build -f apps/mobile-bff/Dockerfile -t "$image" . || { echo "FALLA: no se pudo construir $image"; exit 1; }
docker run -d --name "$container" -p "127.0.0.1:${port}:8080" \
  -e NODE_ENV=production -e PORT=8080 \
  -e GATEWAY_BASE_URL=https://gateway.example.invalid \
  -e 'JWT_ISSUERS=[{"iss":"https://auth.example.invalid/auth/v1","aud":"authenticated","jwksUri":"https://auth.example.invalid/jwks.json"}]' \
  "$image" >/dev/null || { echo "FALLA: no se pudo arrancar $image"; exit 1; }

status=""; i=0
while [ "$i" -lt 30 ]; do
  status="$(curl -s -o "/tmp/mobile-bff-health.$$" -w '%{http_code}' "http://127.0.0.1:${port}/mobile/v1/health" 2>/dev/null || true)"
  [ "$status" = "200" ] && break
  i=$((i + 1)); sleep 1
done
if [ "$status" != "200" ]; then echo "FALLA: /mobile/v1/health no respondió 200 (último estado: ${status:-sin respuesta})"; docker logs "$container" 2>&1 | tail -n 30; exit 1; fi
grep -q '"bff":"UP"' "/tmp/mobile-bff-health.$$" || { echo "FALLA: /mobile/v1/health no devolvió bff UP"; cat "/tmp/mobile-bff-health.$$"; exit 1; }

# Sin token E24 responde 401 (no 500): prueba que el módulo con la copia de las reglas se cargó dentro de la imagen.
rules="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "http://127.0.0.1:${port}/mobile/v1/passengers/validate")"
[ "$rules" = "401" ] || { echo "FALLA: E24 sin token debía responder 401 y respondió $rules"; exit 1; }
# E25: la tabla de aeropuertos de la web (copia generada en la imagen) responde con Quito y su zona.
curl -s "http://127.0.0.1:${port}/mobile/v1/airports" | grep -q '"iata":"UIO".*"zone":"America/Guayaquil"' || { echo "FALLA: E25 no devolvió los aeropuertos de la web"; exit 1; }
admin="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${port}/api/admin/v1/flights")"
[ "$admin" = "404" ] || { echo "FALLA: una ruta de administración debía responder 404 y respondió $admin"; exit 1; }
docker exec "$container" sh -c 'ls dist/vendor/passenger-rules.js dist/vendor/airports.js dist/vendor/datetime.js' >/dev/null 2>&1 || { echo "FALLA: la copia de las reglas no se compiló dentro de la imagen"; exit 1; }
user="$(docker exec "$container" id -un 2>/dev/null || echo desconocido)"
[ "$user" != "root" ] || { echo "FALLA: el contenedor corre como root"; exit 1; }
echo "OK: $image responde en /mobile/v1/health con PORT=8080, la copia de reglas se generó en la imagen, sin rutas de administración y corre como '$user'"
