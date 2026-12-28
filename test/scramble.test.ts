import { describe, expect, it } from 'vitest';
import { addPatches, clipLines, depthIn, drawsStreet, mergePatches, outline, placesOf, unitsPerMetre, type Patch } from '../src/scramble';
import { sharedTrips } from '../src/share';
import { toX, toY } from '../src/trip';

/** Repeatable random numbers. */
const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const HOME: [number, number] = [-1.1, 52.9], unit = unitsPerMetre(toY(HOME[1])); // world units per metre
const at = (east: number, north: number): [number, number] => [toX(HOME[0]) + Math.round(east * unit), toY(HOME[1]) - Math.round(north * unit)];
const h = at(0, 0), off = (x: number, y: number) => Math.hypot(x - h[0], y - h[1]) / unit;
/** Rides from home along straight roads in many directions, starting up to 40 m from the door. */
const rides = (n: number, rand: () => number) => Array.from({ length: n }, (_, k) => {
  const a = (k / n) * 2 * Math.PI, sx = (rand() - 0.5) * 80, sy = (rand() - 0.5) * 80;
  return [Int32Array.from(Array.from({ length: 601 }, (_, i) => at(sx + i * 20 * Math.cos(a), sy + i * 20 * Math.sin(a))).flat())];
});
const places = (lines: Int32Array[], day: number) => ({ day, places: placesOf(lines, { lon: new Int32Array(0), lat: new Int32Array(0), time: new Float64Array(0), segments: [] }) });
/** Someone who has only the shared map: takes the cut ends, and works out the middle of the circle that fits them best. */
function guessHome(ends: number[][]) {
  let m = ends.map(([x, y]) => [x - h[0], y - h[1], 1, (x - h[0]) ** 2 + (y - h[1]) ** 2]);
  const a = [0, 1, 2].map(r => [0, 1, 2, 3].map(c => m.reduce((s, p) => s + (r < 2 ? 2 * p[r] : 1) * (c < 2 ? 2 * p[c] : p[c]), 0)));
  for (let i = 0; i < 3; i++) for (let r = 0; r < 3; r++) if (r !== i) { const f = a[r][i] / a[i][i]; for (let c = i; c < 4; c++) a[r][c] -= f * a[i][c]; }
  return Math.hypot(a[0][3] / a[0][0], a[1][3] / a[1][1]) / unit;
}
const cutEnds = (all: Int32Array[][], patches: Patch[]) => all.flatMap(l => clipLines(l, patches).lines).map(l => [l[0], l[1]]).filter(([x, y]) => off(x, y) < 4000);

describe('scrambling', () => {
  it('P2: working out the middle of the area does not give the home away', () => {
    const maps = Array.from({ length: 200 }, (_, seed) => { const rand = dice(seed), all = rides(40, rand); return { all, patches: addPatches([], all.map(places), rand) }; });
    const fitted = maps.map(({ all, patches }) => guessHome(cutEnds(all, patches))), known = maps.map(({ patches }) => Math.min(...patches.map(p => off(p.x, p.y)))); // even knowing the exact centre
    for (const misses of [fitted, known].map(m => m.sort((a, b) => a - b))) { expect(misses[20]).toBeGreaterThan(300); expect(misses[100]).toBeGreaterThan(700); }
  }, 30000);
  it('and the test would notice an area around the home itself', () => {
    const misses = Array.from({ length: 20 }, (_, seed) => guessHome(cutEnds(rides(40, dice(seed)), [{ x: h[0], y: h[1], seed }]))).sort((a, b) => a - b);
    expect(misses[10]).toBeLessThan(300);
  });
  it('P2: no area is a circle, and no two look the same', () => {
    for (let seed = 0; seed < 50; seed++) { const r = outline(seed); expect(Math.max(...r) - Math.min(...r)).toBeGreaterThan(500); expect(Math.min(...r)).toBeGreaterThan(900); expect(Math.max(...r)).toBeLessThan(2100); expect(r).not.toEqual(outline(seed + 1)); }
  });
  it('P4: draws fewer streets towards the outline, and none outside', () => {
    const drawn = [0, 0, 0], all = [0, 0, 0];
    for (let seed = 0; seed < 40; seed++) for (let e = -2000; e <= 2000; e += 100) for (let n = -2000; n <= 2000; n += 100) {
      const p = { x: h[0], y: h[1], seed }, [x, y] = at(e, n), d = depthIn(p, x, y), ring = d < 0.5 ? 0 : d < 1 ? 1 : 2;
      all[ring]++; if (drawsStreet(p, x, y)) drawn[ring]++;
    }
    expect(drawn[0] / all[0]).toBeGreaterThan(0.4); expect(drawn[1] / all[1]).toBeLessThan(drawn[0] / all[0] * 0.7); expect(drawn[2]).toBe(0);
  });
  it('P1: covers a place visited on 3 days, by starts, ends or stops', () => {
    const go = (day: number | null, east: number, stop?: number) => ({ day, places: { ends: [...at(0, 0), ...at(east, 9000)] as number[], stops: stop === undefined ? [] : at(stop, 20000) as number[] } });
    const count = (...t: ReturnType<typeof go>[]) => addPatches([], t).length;
    expect(count(go(1, 0), go(2, 5000))).toBe(0);
    expect(count(go(1, 0), go(1, 5000), go(1, 10000), go(2, 15000))).toBe(0); // many trips, two days
    expect(count(go(1, 0), go(2, 5000), go(3, 10000))).toBe(1);
    expect(count(go(1, 0), go(2, 0), go(3, 0))).toBe(2);
    expect(count(go(1, 0, 0), go(2, 5000, 50), go(3, 10000, 100))).toBe(2);
    expect(count(go(null, 0), go(null, 5000), go(null, 10000))).toBe(1);
  });
  it('P1: leaves no start or end close to a hotspot in view', () => {
    const near = { day: 9, places: { ends: [...at(450, 0), ...at(30000, 0)] as number[], stops: [] } };
    for (let seed = 0; seed < 50; seed++) {
      const patches = addPatches([], [...[1, 2, 3].map(day => ({ day, places: { ends: [...at(0, 0)] as number[], stops: [] } })), near], dice(seed)), [x, y] = at(450, 0);
      expect(patches.some(p => depthIn(p, x, y) < 1)).toBe(true);
    }
  });
  it('P3: keeps areas, and adds none for a new trip from the same home', () => {
    const rand = dice(3), all = rides(10, rand), first = addPatches([], all.map(places), rand), again = addPatches(first, [...all, ...rides(1, dice(4))].map(places), rand);
    expect(again).toEqual(first);
  });
  it('P4: leaves no point inside an area, and drops steps that lead in', () => {
    const rand = dice(5), all = rides(12, rand), patches = addPatches([], all.map(places), rand);
    for (const l of all.flatMap(r => clipLines(r, patches).lines)) for (let i = 0; i < l.length; i += 2) for (const p of patches) expect(depthIn(p, l[i], l[i + 1])).toBeGreaterThan(1);
    const sparse = clipLines([Int32Array.from([...at(-9000, 0), ...at(-5000, 0), ...at(0, 0)])], [{ x: h[0] + 100, y: h[1], seed: 1 }]);
    expect(sparse.lines.map(l => [...l])).toEqual([[...at(-9000, 0), ...at(-5000, 0)]]); expect(sparse.entered).toEqual([0]);
  });
  it('P4: cuts a long step that jumps over an area', () => {
    const c = clipLines([Int32Array.from([...at(-6000, 0), ...at(-4000, 0), ...at(4000, 0), ...at(6000, 0)])], [{ x: h[0], y: h[1], seed: 1 }]);
    expect(c.lines).toHaveLength(2); expect(c.entered).toEqual([0]);
  });
  it('finds a stop of 15 minutes', () => {
    const minutes = [0, 1, 2, 20, 21], lon = [0, 0.01, 0.02, 0.02, 0.03].map(v => v * 1e7), raw = { lon: Int32Array.from(lon), lat: new Int32Array(5), time: Float64Array.from(minutes, m => m * 60000), segments: [5] };
    expect(placesOf([Int32Array.of(1, 2, 3, 4)], raw)).toEqual({ ends: [1, 2, 3, 4], stops: [toX(0.02), toY(0)] });
  });
  it('a backup never adds a second area around the same home', () => {
    const own = [{ x: h[0], y: h[1], seed: 1 }], far = { x: h[0] + Math.round(9000 * unit), y: h[1], seed: 2 };
    expect(mergePatches(own, [{ x: h[0] + Math.round(1000 * unit), y: h[1], seed: 3 }, far])).toEqual([...own, far]); expect(mergePatches([], [far])).toEqual([far]);
  });
});

it('P6: a shared map has every trip but the hidden ones', () => {
  const trips = [{ id: 'old', hidden: false }, { id: 'hidden', hidden: true }, { id: 'today', hidden: false }] as any;
  expect(sharedTrips(trips).map(t => t.id)).toEqual(['old', 'today']);
});
