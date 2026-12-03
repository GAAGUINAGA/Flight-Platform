-- F12d2 (ADR-F12d2-02): contexto de traza del ingreso del evento, para que la entrega del webhook cuelgue de la misma traza.
-- Aditiva: una columna nullable, sin valor por defecto y sin tocar datos. Los eventos anteriores y los ingresados con la telemetría apagada quedan en NULL.
ALTER TABLE "webhooks"."events" ADD COLUMN "trace_context" VARCHAR(128);
