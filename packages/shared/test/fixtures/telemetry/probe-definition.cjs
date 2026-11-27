/* global require, module, Buffer */
// Definición gRPC mínima (JSON sobre el cable) para las pruebas de telemetría: sin .proto.
const serialize = (value) => Buffer.from(JSON.stringify(value));
const deserialize = (buffer) => JSON.parse(buffer.toString('utf8'));
module.exports = {
  probe: { Query: { path: '/fp.test.Probe/Query', requestStream: false, responseStream: false, requestSerialize: serialize, requestDeserialize: deserialize, responseSerialize: serialize, responseDeserialize: deserialize } }
};
