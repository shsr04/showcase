/**
 * Tutor storage: how often each concept has been shown, under 'goban.tutor.v1'.
 * Pure; the storage argument is Storage-like so node tests can pass a fake.
 */
export const TUTOR_KEY = 'goban.tutor.v1';

const BANNED = new Set(['__proto__', 'constructor', 'prototype']);

/** @returns {Storage|null} localStorage when available */
function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Loads the seen counts; junk entries are dropped.
 * @param {Storage} [storage]
 * @returns {{seen: Record<string, number>}} `seen` has no prototype
 */
export function loadTutorMemory(storage = defaultStorage()) {
  const seen = Object.create(null);
  try {
    const raw = storage?.getItem(TUTOR_KEY);
    const data = raw ? JSON.parse(raw) : null;
    const src = data && typeof data === 'object' ? data.seen : null;
    if (src && typeof src === 'object' && !Array.isArray(src)) {
      for (const [k, v] of Object.entries(src)) {
        if (BANNED.has(k) || !Number.isInteger(v) || v < 0) continue;
        seen[k] = v;
      }
    }
  } catch {
    // Note: Unreadable storage counts as empty memory.
  }
  return { seen };
}

/**
 * Returns a new memory with the count of one concept raised by one.
 * @param {{seen: Record<string, number>}} memory
 * @param {string} conceptId
 * @returns {{seen: Record<string, number>}}
 */
export function noteSeen(memory, conceptId) {
  const seen = Object.assign(Object.create(null), memory.seen);
  if (!BANNED.has(conceptId)) seen[conceptId] = (seen[conceptId] ?? 0) + 1;
  return { seen };
}

/**
 * @param {{seen: Record<string, number>}} memory
 * @param {Storage} [storage]
 * @returns {boolean} true when written
 */
export function saveTutorMemory(memory, storage = defaultStorage()) {
  if (!storage) return false;
  try {
    storage.setItem(TUTOR_KEY, JSON.stringify({ seen: { ...memory.seen } }));
    return true;
  } catch {
    return false;
  }
}
