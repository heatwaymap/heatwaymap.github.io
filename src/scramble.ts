/**
 * Hides the places someone visits often in anything meant for others. Around each such place lies an area with a
 * random outline and a randomly moved centre. Everything recorded inside is dropped, and the map draws some of the streets there instead.
 */
import { metres, toLat, toX, toY, WORLD, type RawPoints } from './trip';

/** An area: its centre in world units, and the number its outline and streets follow from. Chosen once and kept: new random areas for each share would average out to the real place. */
export interface Patch { x: number; y: number; seed: number }
/** World units, x0,y0,x1,y1,… */
export interface Places { ends: number[]; stops: number[] }

export const PATCH_M = 1500;
const UNEVEN = 0.35; // how far the outline strays from PATCH_M, as a share of it
const SHIFT = 0.8; // how far the centre may move, as a share of the way to the outline
const COVERED = 0.95; // a place this far out still counts as inside, so GPS scatter around one home does not add areas
export const AROUND_M = 400; // roads this far outside an area count too: a trip can be cut short of it
const STOP_M = 100, STOP_MS = 15 * 60000;
const HOT_DAYS = 3; // a place where trips start, end or stop on this many days is visited often
const SAME_M = 300; // visits this close are to the same place
const GROUP_M = 500; // places this close share one area

/** World units per metre. */
export const unitsPerMetre = (y: number) => WORLD / (40075016.7 * Math.cos((toLat(y) * Math.PI) / 180));
/** How far from its centre an area can reach, in world units. */
export const patchReach = (p: Patch) => PATCH_M * (1 + UNEVEN) * unitsPerMetre(p.y);

/** The same number from 0 to 1 for the same input, on every device. */
function hash(seed: number, a: number, b = 0) {
  let h = Math.imul(seed ^ Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca6b), 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x27d4eb2f); h = Math.imul(h ^ (h >>> 13), 0x165667b1);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}
const STEPS = 180, outlines = new Map<number, Float64Array>();
/** Distances in metres from the centre to the outline, all the way round. */
export function outline(seed: number): Float64Array {
  let r = outlines.get(seed);
  if (r) return r;
  r = Float64Array.from({ length: STEPS }, (_, i) => { let v = 0; for (let k = 2; k < 9; k++) v += (0.5 + hash(seed, k)) / k ** 0.7 * Math.cos(k * i / STEPS * 2 * Math.PI + hash(seed, k, 1) * 2 * Math.PI); return v; });
  const most = Math.max(...r.map(Math.abs));
  r = r.map(v => PATCH_M * (1 + UNEVEN * v / most));
  outlines.set(seed, r);
  return r;
}
/** How far out a place lies: 0 at the centre, 1 on the outline. Takes metres from the centre. */
function depth(seed: number, dx: number, dy: number) {
  const r = outline(seed), at = ((Math.atan2(dy, dx) / (2 * Math.PI) + 1) % 1) * STEPS, i = Math.floor(at), f = at - i;
  return Math.hypot(dx, dy) / (r[i % STEPS] * (1 - f) + r[(i + 1) % STEPS] * f);
}
/** The same for a place in world units. */
export const depthIn = (p: Patch, x: number, y: number) => { const u = unitsPerMetre(p.y); return depth(p.seed, (x - p.x) / u, (y - p.y) / u); };

const CLUMP_M = 280; // streets this close tend to be drawn or left out together
/** Whether the map draws the street here: fewer towards the outline, so no edge stands out. It knows nothing of the trips. */
export function drawsStreet(p: Patch, x: number, y: number): boolean {
  const u = unitsPerMetre(p.y), cx = (x - p.x) / u / CLUMP_M, cy = (y - p.y) / u / CLUMP_M, i = Math.floor(cx), j = Math.floor(cy), d = depthIn(p, x, y);
  const ease = (t: number) => t * t * (3 - 2 * t), fx = ease(cx - i), fy = ease(cy - j), n = (a: number, b: number) => hash(p.seed, a, b + 1000);
  const noise = (n(i, j) * (1 - fx) + n(i + 1, j) * fx) * (1 - fy) + (n(i, j + 1) * (1 - fx) + n(i + 1, j + 1) * fx) * fy;
  return d < 1 && noise > 0.42 + 0.4 * d * d;
}

/** Where the trip begins and ends, and every stop of 15 minutes or more. */
export function placesOf(lines: Int32Array[], raw: RawPoints): Places {
  const ends = lines.length ? [...lines[0].slice(0, 2), ...lines[lines.length - 1].slice(-2)] : [], stops: number[] = [];
  const n = raw.lon.length, away = (i: number, j: number) => metres(raw.lon[i] / 1e7, raw.lat[i] / 1e7, raw.lon[j] / 1e7, raw.lat[j] / 1e7) > STOP_M;
  for (let i = 0; i < n - 1;) {
    let j = i + 1;
    while (j < n && !away(i, j)) j++;
    if (raw.time[Math.min(j, n - 1)] - raw.time[i] >= STOP_MS) { stops.push(toX(raw.lon[i] / 1e7), toY(raw.lat[i] / 1e7)); i = j; } else i++;
  }
  return { ends, stops };
}

const random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
/**
 * The areas kept so far, plus new ones until every place visited on HOT_DAYS different days is covered. Days, not trips:
 * a ride out and back is one visit. Trips without a day each count as a day of their own.
 */
export function addPatches(kept: Patch[], trips: { day: number | null; places: Places }[], rand = random): Patch[] {
  const out = [...kept], visits = trips.flatMap(({ day, places: { ends, stops } }, trip) => {
    const all = [...ends, ...stops], on = day ?? `trip ${trip}`;
    return Array.from({ length: all.length / 2 }, (_, i) => ({ at: [all[i * 2], all[i * 2 + 1]] as [number, number], on }));
  });
  const covers = (p: Patch, [x, y]: [number, number]) => depthIn(p, x, y) <= COVERED;
  const close = ([x, y]: [number, number], m: number) => { const r = m * unitsPerMetre(y); return visits.filter(({ at }) => Math.abs(at[0] - x) <= r && Math.hypot(at[0] - x, at[1] - y) <= r); };
  // A hotspot takes the other starts, ends and stops around it along: parking round the corner would point at it
  const places = new Set<[number, number]>();
  for (const { at } of visits) if (!out.some(p => covers(p, at)) && new Set(close(at, SAME_M).map(v => v.on)).size >= HOT_DAYS)
    for (const v of close(at, GROUP_M)) places.add(v.at);
  let open = [...places].filter(at => !out.some(p => covers(p, at)));
  // The busiest place first, with everything close to it under one area: where two areas overlap, a home common to both is easier to find
  const near = (at: [number, number], m: number) => open.filter(o => Math.hypot(o[0] - at[0], o[1] - at[1]) <= m * unitsPerMetre(at[1]));
  const crowd = new Map(open.map(at => [at, near(at, SAME_M).length]));
  for (const at of [...open].sort((a, b) => crowd.get(b)! - crowd.get(a)!)) {
    if (!open.includes(at)) continue;
    const group = near(at, GROUP_M), u = unitsPerMetre(at[1]), seed = Math.floor(rand() * 2 ** 32), far = PATCH_M * (1 + UNEVEN);
    let patch: Patch, tries = 0;
    do {
      // The outline comes first, and the place can then be anywhere in it: an outline chosen to fit the place would point at it
      let dx, dy;
      do { dx = (rand() * 2 - 1) * far; dy = (rand() * 2 - 1) * far; } while (depth(seed, dx, dy) > SHIFT);
      patch = { x: Math.round(at[0] - dx * u), y: Math.round(at[1] - dy * u), seed };
    } while (++tries < 100 && !group.every(g => covers(patch, g)));
    out.push(patch);
    open = open.filter(o => !covers(patch, o));
  }
  return out;
}

/** Areas from a backup. Own areas win where both have one, as two areas around one home would narrow it down. */
export const mergePatches = (own: Patch[], other: Patch[]) => [...own, ...other.filter(o => !own.some(p => Math.hypot(p.x - o.x, p.y - o.y) < 2 * patchReach(p)))];

export const isPatch = (p: any): p is Patch => [p?.x, p?.y].every(v => Number.isInteger(v) && v >= 0 && v <= WORLD) && Number.isInteger(p.seed) && p.seed >= 0 && p.seed < 2 ** 32;

/**
 * The parts of the lines outside all areas, which areas the lines entered, and where they were cut (area, x, y, …). A step from outside to inside is dropped
 * whole: its visible part would point at the hidden end.
 */
export function clipLines(lines: Int32Array[], patches: Patch[]): { lines: Int32Array[]; entered: number[]; cuts: number[] } {
  const areas = patches.map((p, i) => ({ ...p, i, r: patchReach(p), step: 50 * unitsPerMetre(p.y) })), out: Int32Array[] = [], cuts: number[] = [], entered = new Set<number>();
  for (const line of lines) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < line.length; i += 2) { x0 = Math.min(x0, line[i]); x1 = Math.max(x1, line[i]); y0 = Math.min(y0, line[i + 1]); y1 = Math.max(y1, line[i + 1]); }
    const near = areas.filter(c => c.x + c.r >= x0 && c.x - c.r <= x1 && c.y + c.r >= y0 && c.y - c.r <= y1);
    if (!near.length) { out.push(line); continue; }
    let run: number[] = [], into = -1; // the area the line was cut at last
    const flush = (area: number) => {
      if (run.length > 2) { // a lone point is no road
        out.push(Int32Array.from(run));
        if (into >= 0) cuts.push(into, run[0], run[1]);
        if (area >= 0) cuts.push(area, run[run.length - 2], run[run.length - 1]);
      }
      run = []; into = area;
    };
    for (let i = 0; i < line.length; i += 2) {
      const x = line[i], y = line[i + 1];
      let inside = -1;
      for (const c of near) {
        if (Math.abs(x - c.x) <= c.r && Math.abs(y - c.y) <= c.r && depthIn(c, x, y) <= 1) { inside = c.i; entered.add(c.i); }
        else if (run.length && crosses(run[run.length - 2], run[run.length - 1], x, y, c)) { flush(c.i); entered.add(c.i); }
      }
      if (inside >= 0) { if (run.length) flush(inside); else into = inside; } else run.push(x, y);
    }
    flush(-1);
  }
  return { lines: out, entered: [...entered], cuts };
}
/** Whether a step between two outside points passes through an area. */
function crosses(ax: number, ay: number, bx: number, by: number, c: Patch & { r: number; step: number }) {
  if (Math.min(ax, bx) > c.x + c.r || Math.max(ax, bx) < c.x - c.r || Math.min(ay, by) > c.y + c.r || Math.max(ay, by) < c.y - c.r) return false;
  const n = Math.ceil(Math.hypot(bx - ax, by - ay) / c.step);
  for (let i = 1; i < n; i++) if (depthIn(c, ax + (bx - ax) * i / n, ay + (by - ay) * i / n) <= 1) return true;
  return false;
}
