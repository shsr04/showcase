/** Rules for the diskette drawers. No DOM access. */

export const DRAWER_SIZE = 8;

const STORAGE_KEY = "digital-dreams.drawer";
const NUMERALS = [[10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];

/** Base places as [x, y]. The seeded jitter comes on top. */
const PLACES = {
    wide: [[0.03, 0.66], [0.13, 0.13], [0.23, 0.72], [0.39, 0.08], [0.6, 0.12], [0.77, 0.68], [0.87, 0.16], [0.97, 0.74]],
    tight: [[0.01, 0.94], [0.01, 0.04], [0.2, 0.01], [0.4, 0.05], [0.6, 0.01], [0.8, 0.05], [0.99, 0.02], [0.99, 0.97]],
    narrow: [[0.04, 0.05], [0.34, 0.12], [0.66, 0.04], [0.96, 0.1], [0.04, 0.94], [0.35, 0.88], [0.65, 0.97], [0.96, 0.9]],
};
const JITTER = {
    wide: { x: 0.014, y: 0.08, tilt: 12 },
    tight: { x: 0.008, y: 0.03, tilt: 3.5 },
    narrow: { x: 0.02, y: 0.05, tilt: 7 },
};
const NARROW = 900;

/**
 * Chooses the layout: `narrow` has two rows of four, `wide` has room for the wild spread, and `tight` puts
 * six diskettes above the reader and one on each side. `above` and `beside` are the free sizes around the reader.
 */
export function pickMode({ windowWidth, above, beside, disk }) {
    if (windowWidth < NARROW) return "narrow";
    const tilt = JITTER.wide.tilt * Math.PI / 180;
    const height = disk.height * Math.cos(tilt) + disk.width * Math.sin(tilt);
    return above >= height && beside >= disk.width * 2.5 ? "wide" : "tight";
}

/** Splits the items into drawers, keeping their order. */
export function groupDisks(items) {
    const groups = [];
    for (let i = 0; i < items.length; i += DRAWER_SIZE) {
        groups.push(items.slice(i, i + DRAWER_SIZE));
    }
    return groups;
}

/** Roman numeral for a positive integer. */
export function numeral(n) {
    let rest = n;
    let text = "";
    for (const [value, sign] of NUMERALS) {
        while (rest >= value) {
            text += sign;
            rest -= value;
        }
    }
    return text;
}

function seededRandom(key) {
    let state = 2166136261;
    for (const char of key) {
        state = Math.imul(state ^ char.charCodeAt(0), 16777619);
    }
    return () => {
        state = Math.imul(state ^ (state >>> 15), 2246822507) + 0x6d2b79f5 | 0;
        return ((state ^ (state >>> 13)) >>> 0) / 4294967296;
    };
}

function limit(value) {
    return Math.max(0, Math.min(1, value));
}

/** Spreads fewer than eight diskettes over the whole width, not just its left part. */
function pickPlaces(count, mode) {
    const places = PLACES[mode];
    if (mode === "narrow" || count >= places.length) return places.slice(0, count);
    if (count === 1) return [[0.5, 0.1]];
    return Array.from({ length: count }, (_, i) => places[Math.round((i * (places.length - 1)) / (count - 1))]);
}

/** Centre of each diskette as fractions of the free area, plus its tilt in degrees. */
export function spread(keys, mode) {
    const jitter = JITTER[mode];
    return pickPlaces(keys.length, mode).map(([x, y], i) => {
        const random = seededRandom(keys[i]);
        const around = (amount) => (random() * 2 - 1) * amount;
        return {
            x: limit(x + around(jitter.x)),
            y: limit(y + around(jitter.y)),
            tilt: around(jitter.tilt),
        };
    });
}

/** Moves a box off an obstacle by the shortest way up, left or right that stays inside the area. */
export function clearOf(box, obstacle, area) {
    const { left, top, width, height } = box;
    const hit = left < obstacle.left + obstacle.width && left + width > obstacle.left
        && top < obstacle.top + obstacle.height && top + height > obstacle.top;
    if (!hit) return { left, top };

    const exits = [
        { left, top: obstacle.top - height },
        { left: obstacle.left - width, top },
        { left: obstacle.left + obstacle.width, top },
    ].filter((exit) => exit.top >= 0 && exit.left >= 0 && exit.left + width <= area.width);
    const way = (exit) => Math.abs(exit.left - left) + Math.abs(exit.top - top);
    return exits.sort((a, b) => way(a) - way(b))[0] ?? { left, top };
}

/** The drawer used last, or the first one if nothing valid is stored. */
export function readDrawer(storage, count) {
    try {
        const stored = storage.getItem(STORAGE_KEY);
        const index = Number(stored);
        return stored && Number.isInteger(index) && index >= 0 && index < count ? index : 0;
    } catch {
        return 0;
    }
}

export function saveDrawer(storage, index) {
    try {
        storage.setItem(STORAGE_KEY, String(index));
    } catch {
        // Note: Without storage the page starts with the first drawer.
    }
}

/** Runs one switch at a time. A request during a switch replaces the target and skips drawers in between. */
export function createSwitcher({ initial, close, open, hurry }) {
    let current = initial;
    let target = initial;
    let running = null;

    async function run() {
        try {
            while (current !== target) {
                await close(current);
                current = target;
                await open(current);
            }
        } finally {
            running = null;
        }
    }

    return {
        get current() {
            return current;
        },
        get busy() {
            return running !== null;
        },
        request(index) {
            if (index === target) return running ?? Promise.resolve();
            target = index;
            if (running) {
                hurry();
            } else {
                running = run();
            }
            return running;
        },
    };
}
