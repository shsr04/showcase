import { restore } from "./sim/season.js";

// Note: the number changes when old lap times no longer compare.
const KEY = "phoenix-racer.v1";
// Note: the game was called Duskline before, and its saved data moves over.
const OLD_KEY = "duskline.v3";
const OLDER_KEY = "duskline.v2";

export const DEFAULTS = {
  music: 0.6,
  effects: 0.8,
  retro: true,
  camera: "chase",
  difficulty: "medium",
  track: "desert",
  car: "marl",
};

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

function read(storage, key) {
  try {
    const saved = JSON.parse(storage.getItem(key));
    return isObject(saved) ? saved : null;
  } catch {
    return null;
  }
}

/** Settings, best laps and the running championship. Works without storage, but then forgets on reload. */
export function createStore(storage) {
  const saved = read(storage, KEY) ?? read(storage, OLD_KEY) ?? { settings: read(storage, OLDER_KEY)?.settings };
  const settings = { ...DEFAULTS };
  if (isObject(saved.settings)) {
    for (const k of Object.keys(DEFAULTS)) {
      if (typeof saved.settings[k] === typeof DEFAULTS[k]) settings[k] = saved.settings[k];
    }
  }
  const best = isObject(saved.best) ? saved.best : {};
  let season = restore(saved.season);

  function write() {
    try {
      storage.setItem(KEY, JSON.stringify({ settings, best, season }));
    } catch {
      // Note: storage is blocked or full, so the game carries on without saving.
    }
  }

  return {
    settings,
    saveSettings(patch) {
      Object.assign(settings, patch);
      write();
    },
    get season() { return season; },
    saveSeason(next) {
      season = next;
      write();
    },
    best: (trackId) => (Number.isFinite(best[trackId]?.time) ? best[trackId] : null),
    saveBest(trackId, lap) {
      const old = best[trackId];
      if (Number.isFinite(old?.time) && old.time <= lap.time) return false;
      best[trackId] = lap;
      write();
      return true;
    },
  };
}
