// Preload for the test runner and benchmarks only, never part of the plugin.
// Even if an error is caught by a retry path, an unmocked connection fails CI.
import { Socket } from 'node:net';
function denyExternalRequest() {
  process.exitCode = 1;
  throw new Error('Network disabled: use synthetic fixtures');
}
Socket.prototype.connect = denyExternalRequest;
globalThis.fetch = denyExternalRequest;
