import { test } from "node:test";
import assert from "node:assert/strict";
import {
  groupDisks,
  numeral,
  spread,
  readDrawer,
  saveDrawer,
  createSwitcher,
  clearOf,
  pickMode,
} from "../public/drawers/logic.js";

const KEYS_8 = ["NVG-01", "CBF-02", "SPH-03", "AET-04", "LNG-05", "SPC-06", "RAD-07", "ORB-08"];

test("22 diskettes make drawers of 8, 8 and 6", () => {
  assert.deepEqual(groupDisks([...Array(22).keys()]).map((g) => g.length), [8, 8, 6]);
});

test("the 25th diskette creates drawer IV", () => {
  assert.equal(groupDisks(Array(25).fill(0)).length, 4);
  assert.deepEqual([1, 2, 3, 4, 9].map(numeral), ["I", "II", "III", "IV", "IX"]);
});

test("a wide spread stays inside, is uneven and leaves the reader clear", () => {
  const places = spread(KEYS_8, "wide");
  for (const p of places) {
    assert.ok(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1 && Math.abs(p.tilt) <= 14);
    if (p.x > 0.3 && p.x < 0.7) assert.ok(p.y <= 0.25);
  }
  assert.ok(new Set(places.map((p) => p.y.toFixed(2))).size >= 5);
  assert.deepEqual(spread(KEYS_8, "wide"), places);
});

test("a narrow spread has two rows of four", () => {
  const ys = spread(KEYS_8, "narrow").map((p) => p.y);
  assert.ok(Math.max(...ys.slice(0, 4)) < Math.min(...ys.slice(4)));
});

test("bad or blocked storage gives the first drawer", () => {
  for (const v of [null, "9", "-1", "x", "1.5"]) assert.equal(readDrawer({ getItem: () => v }, 3), 0);
  assert.equal(readDrawer({ getItem: () => "2" }, 3), 2);
  const blocked = {
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("blocked"); },
  };
  assert.equal(readDrawer(blocked, 3), 0);
  assert.doesNotThrow(() => saveDrawer(blocked, 1));
});

test("fast clicks open only the last choice", async () => {
  const log = [];
  const switcher = createSwitcher({
    initial: 0,
    hurry: () => log.push("hurry"),
    close: async (i) => { log.push(`close ${i}`); },
    open: async (i) => { log.push(`open ${i}`); },
  });
  await Promise.all([switcher.request(1), switcher.request(2)]);
  assert.deepEqual(log, ["close 0", "hurry", "open 2"]);
  assert.equal(switcher.current, 2);
  await switcher.request(2);
  assert.equal(log.length, 3);
});

test("a diskette over the reader takes the shortest way out that stays inside", () => {
  const area = { width: 1000, height: 500 };
  const reader = { left: 300, top: 250, width: 400, height: 250 };
  const box = (left, top) => ({ left, top, width: 150, height: 200 });
  assert.deepEqual(clearOf(box(20, 200), reader, area), { left: 20, top: 200 });
  assert.deepEqual(clearOf(box(400, 60), reader, area), { left: 400, top: 50 });
  assert.deepEqual(clearOf(box(170, 260), reader, area), { left: 150, top: 260 });
  assert.deepEqual(clearOf(box(690, 260), reader, area), { left: 700, top: 260 });
  assert.deepEqual(clearOf(box(400, 60), { ...reader, top: 100, height: 400 }, area), { left: 150, top: 60 });
});

test("the layout follows the free room around the reader", () => {
  const disk = { width: 170, height: 185 };
  const room = { windowWidth: 1366, above: 270, beside: 470, disk };
  assert.equal(pickMode(room), "wide");
  assert.equal(pickMode({ ...room, above: 200 }), "tight");
  assert.equal(pickMode({ ...room, beside: 300 }), "tight");
  assert.equal(pickMode({ ...room, windowWidth: 899 }), "narrow");
});

test("a tight spread keeps all but the outer two above the reader", () => {
  const places = spread(KEYS_8, "tight");
  assert.equal(places.filter((p) => p.y < 0.1).length, 6);
  for (const p of places) if (p.x > 0.1 && p.x < 0.9) assert.ok(p.y < 0.1);
});
