'use strict';
self.window = self;
self.__HALCYON_BOOT = self.__HALCYON_BOOT || {};
self.__halcyonBootErrors = [];
function __halcyonFileError(file, e) { self.postMessage({ type: "boot-error", file, error: String(e && e.stack || e) }); }
self.document = self.document || { hidden: false, addEventListener() {}, removeEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, createElement() { return { style: {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, addEventListener() {}, appendChild() {}, setAttribute() {}, textContent: "", innerHTML: "" }; } };
const __halcyonWorkerStore = new Map(Object.entries(self.__HALCYON_BOOT.storage || {}));
self.localStorage = { getItem(k) { return __halcyonWorkerStore.has(k) ? __halcyonWorkerStore.get(k) : null; }, setItem(k, v) { const value = String(v); __halcyonWorkerStore.set(k, value); const bytes = new TextEncoder().encode(value); self.postMessage({ type: "storage-write", key: k, bytes: bytes.buffer }, [bytes.buffer]); }, removeItem(k) { __halcyonWorkerStore.delete(k); self.postMessage({ type: "storage-write", key: k, value: null }); } };
const H = (self.H = self.H || {});
self.__HALCYON_FILES_IN_WORKER = self.__HALCYON_WORKER_FILES.slice();
