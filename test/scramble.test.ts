import { describe, expect, it } from 'vitest';
import { addPatches, clipLines, mergePatches, patchRadius, placesOf, type Patch } from '../src/scramble';
import { chooseTrips } from '../src/share';
import { toX, toY } from '../src/trip';

/** Repeatable random numbers. */
const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const HOME: [number, number] = [-1.1, 52.9], unit = patchRadius({ x: 0, y: toY(HOME[1]) }) / 1500; // world units per metre
const at = (east: number, north: number): [number, number] => [toX(HOME[0]) + Math.round(east * unit), toY(HOME[1]) - Math.round(north * unit)];
const h = at(0, 0), off = (x: number, y: number) => Math.hypot(x - h[0], y - h[1]) / unit;
/** Rides from home along straight roads in many directions, starting up to 40 m from the door. */
const rides = (n: number, rand: () => number) => Array.from({ length: n }, (_, k) => {
  const a = (k / n) * 2 * Math.PI, sx = (rand() - 0.5) * 80, sy = (rand() - 0.5) * 80;
  return [Int32Array.from(Array.from({ length: 601 }, (_, i) => at(sx + i * 20 * Math.cos(a), sy + i * 20 * Math.sin(a))).flat())];
});
const places = (lines: Int32Array[]) => ({ ends: lines.flatMap(l => [...l.slice(0, 2), ...l.slice(-2)]), stops: [] as number[] });
/** Someone who has only the shared map: takes the cut ends, and works out the middle of the circle they lie on. */
function guessHome(ends: number[][]) {
  let m = ends.map(([x, y]) => [x - h[0], y - h[1], 1, (x - h[0]) ** 2 + (y - h[1]) ** 2]);
  const a = [0, 1, 2].map(r => [0, 1, 2, 3].map(c => m.reduce((s, p) => s + (r < 2 ? 2 * p[r] : 1) * (c < 2 ? 2 * p[c] : p[c]), 0)));
  for (let i = 0; i < 3; i++) for (let r = 0; r < 3; r++) if (r !== i) { const f = a[r][i] / a[i][i]; for (let c = i; c < 4; c++) a[r][c] -= f * a[i][c]; }
  return Math.hypot(a[0][3] / a[0][0], a[1][3] / a[1][1]) / unit;
}
const cutEnds = (all: Int32Array[][], patches: Patch[]) => all.flatMap(l => clipLines(l, patches).lines).map(l => [l[0], l[1]]).filter(([x, y]) => off(x, y) < 4000);

describe('scrambling', () => {
  it('P2: working out the circle does not give the home away', () => {
    const misses = Array.from({ length: 200 }, (_, seed) => { const rand = dice(seed), all = rides(40, rand); return guessHome(cutEnds(all, addPatches([], all.map(places), rand))); }).sort((a, b) => a - b);
    expect(misses[20]).toBeGreaterThan(300); expect(misses[100]).toBeGreaterThan(700);
  }, 30000);
  it('and the test would notice a circle around the home itself', () => { const all = rides(40, dice(1)); expect(guessHome(cutEnds(all, [{ x: h[0], y: h[1] }]))).toBeLessThan(40); });
  it('P1: covers both ends of a single trip, with a margin', () => {
    const [ride] = rides(1, dice(2)), patches = addPatches([], [places(ride)]), l = ride[0];
    expect(patches).toHaveLength(2);
    for (const [x, y] of [[l[0], l[1]], [l[l.length - 2], l[l.length - 1]]]) expect(patches.some(p => Math.hypot(p.x - x, p.y - y) < patchRadius(p) * 0.96)).toBe(true);
  });
  it('P1: covers stops that two trips share, not a single one', () => {
    const p = (east: number, stop: number) => ({ ends: [...at(east, 0), ...at(east, 100)], stops: at(stop, 9000) as number[] });
    expect(addPatches([], [p(0, 0), p(0, 5000)])).toHaveLength(1); expect(addPatches([], [p(0, 0), p(0, 100)])).toHaveLength(2);
  });
  it('P3: keeps circles, and adds none for a new trip from the same home', () => {
    const rand = dice(3), all = rides(10, rand), first = addPatches([], all.map(places), rand), again = addPatches(first, [...all, ...rides(1, dice(4))].map(places), rand);
    expect(again).toEqual(first);
  });
  it('P4: leaves no point inside a circle, and drops steps that lead in', () => {
    const rand = dice(5), all = rides(12, rand), patches = addPatches([], all.map(places), rand);
    for (const l of all.flatMap(r => clipLines(r, patches).lines)) for (let i = 0; i < l.length; i += 2) for (const p of patches) expect(Math.hypot(l[i] - p.x, l[i + 1] - p.y)).toBeGreaterThan(patchRadius(p));
    const sparse = clipLines([Int32Array.from([...at(-9000, 0), ...at(-5000, 0), ...at(0, 0)])], [{ x: h[0] + 100, y: h[1] }]);
    expect(sparse.lines.map(l => [...l])).toEqual([[...at(-9000, 0), ...at(-5000, 0)]]); expect(sparse.entered).toEqual([0]);
  });
  it('P4: cuts a long step that jumps over a circle', () => {
    const c = clipLines([Int32Array.from([...at(-6000, 0), ...at(-4000, 0), ...at(4000, 0), ...at(6000, 0)])], [{ x: h[0], y: h[1] }]);
    expect(c.lines).toHaveLength(2); expect(c.entered).toEqual([0]);
  });
  it('finds a stop of 15 minutes', () => {
    const minutes = [0, 1, 2, 20, 21], lon = [0, 0.01, 0.02, 0.02, 0.03].map(v => v * 1e7), raw = { lon: Int32Array.from(lon), lat: new Int32Array(5), time: Float64Array.from(minutes, m => m * 60000), segments: [5] };
    expect(placesOf([Int32Array.of(1, 2, 3, 4)], raw)).toEqual({ ends: [1, 2, 3, 4], stops: [toX(0.02), toY(0)] });
  });
  it('a backup never adds a second circle around the same home', () => {
    const own = [{ x: h[0], y: h[1] }], far = { x: h[0] + Math.round(9000 * unit), y: h[1] };
    expect(mergePatches(own, [{ x: h[0] + Math.round(1000 * unit), y: h[1] }, far])).toEqual([...own, far]); expect(mergePatches([], [far])).toEqual([far]);
  });
});

describe('P6: what goes on a shared map', () => {
  const now = Date.parse('2026-06-20T12:00:00'), trip = (id: string, day: string | null, more = {}) => ({ id, start: day && Date.parse(`${day}T10:00:00`), end: day && Date.parse(`${day}T11:00:00`), addedAt: Date.parse('2026-01-01'), hidden: false, ...more }) as any;
  const all = [trip('old', '2026-05-01'), trip('new', '2026-06-18'), trip('hidden', '2026-05-02', { hidden: true }), trip('undated', null), trip('undated today', null, { addedAt: now })];
  const ids = (c: object) => chooseTrips(all, c, now).map(t => t.id).join();
  it('leaves out hidden and recent trips', () => { expect(ids({})).toBe('old,undated'); expect(ids({ recent: true })).toBe('old,new,undated,undated today'); });
  it('goes by dates and by picked trips', () => { expect(ids({ from: '2026-05-01', to: '2026-05-01' })).toBe('old'); expect(ids({ from: '2026-05-02' })).toBe(''); expect(ids({ ids: ['undated', 'hidden'] })).toBe('undated'); });
});
