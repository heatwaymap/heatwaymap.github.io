import geojsonvt from 'geojson-vt';
import { describe, expect, it } from 'vitest';
// @ts-expect-error no types
import vtpbf from 'vt-pbf';
import { depthIn, unitsPerMetre } from '../src/scramble';
import { streetsIn } from '../src/streets';
import { toLat, toLon, toX, toY, WORLD } from '../src/trip';

// A made-up town: a main road each way, side streets every 150 m, and one estate that no road leads to
const X = toX(-1.1), Y = toY(52.9), u = unitsPerMetre(Y), at = (e: number, n: number) => [toLon(X + e * u), toLat(Y - n * u)];
const road = (cls: string, ...pts: [number, number][]) => ({ type: 'Feature', properties: { class: cls }, geometry: { type: 'LineString', coordinates: pts.map(([e, n]) => at(e, n)) } });
/** A straight road with a point at every crossing, as on the real map. */
const along = (cls: string, far: number, to: (v: number) => [number, number]) => road(cls, ...Array.from({ length: far / 75 + 1 }, (_, i) => to(i * 150 - far)));
const lines = [along('primary', 6000, v => [v, 0]), along('secondary', 6000, v => [0, v]), road('minor', [790, 790], [840, 840])];
for (let i = -10; i <= 10; i++) if (i) lines.push(along('minor', 1500, v => [v, i * 150]), along('minor', 1500, v => [i * 150, v]));
const index = new (geojsonvt as any)({ type: 'FeatureCollection', features: lines } as any, { maxZoom: 14, extent: 4096, buffer: 64, tolerance: 0 }), span = WORLD / 2 ** 14, tiles: any[] = [];
for (let x = Math.floor((X - 2600 * u) / span); x * span < X + 2600 * u; x++) for (let y = Math.floor((Y - 2600 * u) / span); y * span < Y + 2600 * u; y++) {
  const tile = index.getTile(14, x, y);
  if (tile) tiles.push({ z: 14, x, y, bytes: vtpbf.fromGeojsonVt({ transportation: tile }, { version: 2 }) });
}
const patch = (seed: number) => ({ x: Math.round(X), y: Math.round(Y), seed }), place = (e: number, n: number) => [X + e * u, Y - n * u];
/** The parts that do not touch each other. */
function parts(streets: number[][]) {
  const up = new Map<string, string>(), find = (k: string): string => (up.has(k) && up.get(k) !== k ? find(up.get(k)!) : k), key = (x: number, y: number) => `${Math.round(x)},${Math.round(y)}`;
  for (const s of streets) up.set(find(key(s[0], s[1])), find(key(s[s.length - 2], s[s.length - 1])));
  return new Set(streets.map(s => find(key(s[0], s[1])))).size;
}
const reaches = (streets: number[][], [x, y]: number[]) => streets.some(s => s.some((v, i) => i % 2 === 0 && Math.hypot(v - x, s[i + 1] - y) < 5 * u));

describe('streets in a scrambled area', () => {
  it('all hang together, across map tiles, with every trip that comes in', () => {
    expect(tiles.length).toBeGreaterThan(4);
    for (let seed = 0; seed < 20; seed++) {
      const ends = [place(-2300, 0), place(2250, 0), place(0, 2300)], streets = streetsIn(patch(seed), tiles, ends.flat());
      expect(parts(streets)).toBe(1); expect(streets.length).toBeGreaterThan(10);
      for (const e of ends) expect(reaches(streets, e)).toBe(true);
    }
  });
  it('leave no road ending at the outline where no trip comes in', () => {
    for (let seed = 0; seed < 20; seed++) for (const s of streetsIn(patch(seed), tiles, place(-2300, 0))) for (let i = 0; i < s.length; i += 2) if (s[i] > X) expect(depthIn(patch(seed), s[i], s[i + 1])).toBeLessThan(1);
  });
  it('are none when no trip comes in or no roads are known', () => {
    expect(streetsIn(patch(1), tiles, [])).toEqual([]); expect(streetsIn(patch(1), [], place(-2300, 0))).toEqual([]); expect(streetsIn(patch(1), tiles, place(-2300, 300))).toEqual([]);
  });
});
