/* global __dirname, process, console */
// Proceso de prueba (TEL-I3): usa el CÓDIGO REAL de salida hacia Booking, dentro de un span SERVER activo:
// la entrega de webhooks (FetchHttpPoster de webhooks-service) y el stock gRPC (GrpcStockPusher del Gateway).
require('../../../dist/src/telemetry/start');
const { join } = require('node:path');
const { SpanKind, trace } = require('@opentelemetry/api');
const { shutdownTelemetry } = require('../../../dist/src/telemetry/runtime');

const root = join(__dirname, '../../../../..');
const { GrpcStockPusher } = require(join(root, 'platform/api-gateway/dist/src/v2/stock/stock-sync.js'));
const { FetchHttpPoster } = require(join(root, 'microservices/webhooks-service/dist/infrastructure/clients/fetch-http-poster.js'));

const { BookingPaymentVerifier, bookingPaymentsConfigFromEnv } = require(join(root, 'microservices/reservation-service/dist/infrastructure/clients/booking-payments.js'));

const { SUBSCRIBER_URL, STOCK_URL, PAYMENTS_URL, WEBHOOK_BODY, WEBHOOK_SIGNATURE } = process.env;
const tracer = trace.getTracer('caller');
tracer.startActiveSpan('POST /internal/v1/webhooks/dispatch', { kind: SpanKind.SERVER }, async (span) => {
  try {
    const status = await new FetchHttpPoster().post(SUBSCRIBER_URL, WEBHOOK_BODY, { 'content-type': 'application/cloudevents+json', 'x-webhook-signature': WEBHOOK_SIGNATURE }, 3000);
    const pusher = new GrpcStockPusher({ url: STOCK_URL, tls: false, apiKey: 'stock-key-de-prueba', timeoutMs: 3000 });
    await pusher.push({ service_id: 'FP-100', item_id: 'ECONOMY', date: '2026-12-01', time_slot: '10:00', available_units: 7, timestamp: 1 }, 'corr-i3');
    pusher.close();
    // T14: consulta de Reservation a la API de pagos de Booking (BOOKING_PAYMENTS_BASE_URL) con el verificador real.
    const verifier = new BookingPaymentVerifier(bookingPaymentsConfigFromEnv({ BOOKING_PAYMENTS_BASE_URL: PAYMENTS_URL, BOOKING_PAYMENTS_AUTH_HEADER: 'x-api-key', BOOKING_PAYMENTS_AUTH_VALUE: 'pagos-key-de-prueba' }));
    const payment = await verifier.verify({ paymentReference: 'PAY-I3', currency: 'USD', total: '10.00' });
    console.log(JSON.stringify({ done: true, status, payment }));
  } finally { span.end(); await shutdownTelemetry(); }
});
