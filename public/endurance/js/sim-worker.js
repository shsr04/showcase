'use strict';
// Both the browser and the Node adapter enter through this bootstrap.
importScripts('worker-manifest.js');
function bootSimulation(event) {
  const message = event.data || {};
  if (message.type !== 'boot') return;
  self.removeEventListener('message', bootSimulation);
  self.__HALCYON_BOOT = { seed: message.seed, storage: message.storage || {}, search: message.search || '', autoStart: !!message.autoStart };
  try {
    importScripts('worker-preamble.js');
    importScripts(...self.__HALCYON_WORKER_FILES);
    importScripts('sim-worker-runtime.js');
  } catch (error) {
    self.postMessage({ type: 'boot-error', file: 'sim-worker.js', error: String(error.stack || error) });
  }
}
self.addEventListener('message', bootSimulation);
