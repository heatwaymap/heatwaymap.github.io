/**
 * Hides the places someone visits often in anything meant for others. Around each such place lies a circle whose
 * centre was moved at random. Everything recorded inside is dropped, and the map draws every road there instead.
 */
import { metres, toLat, toX, toY, WORLD, type RawPoints } from './trip';

/** A circle, its centre in world units. Chosen once and kept: new random centres for each share would average out to the real place. */
export interface Patch { x: number; y: number }
/** World units, x0,y0,x1,y1,… */
export interface Places { ends: number[]; stops: number[] }

export const PATCH_M = 1500;
const SHIFT = 0.8; // how far the centre may move, as a share of the radius
const COVERED = 0.95; // a place this far out still counts as inside, so GPS scatter around one home does not add circles
const STOP_M = 100, STOP_MS = 15 * 60000;
const HOT_DAYS = 3; // a place where trips start, end or stop on this many days is visited often
const SAME_M = 300; // visits this close are to the same place
const GROUP_M = 500; // places this close share one circle

/** World units per metre. */
const unitsPerMetre = (y: number) => WORLD / (40075016.7 * Math.cos((toLat(y) * Math.PI) / 180));
export const patchRadius = (p: Patch) => PATCH_M * unitsPerMetre(p.y);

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
 * The circles kept so far, plus new ones until every place visited on HOT_DAYS different days is covered. Days, not trips:
 * a ride out and back is one visit. Trips without a day each count as a day of their own.
 */
export function addPatches(kept: Patch[], trips: { day: number | null; places: Places }[], rand = random): Patch[] {
  const out = [...kept], visits = trips.flatMap(({ day, places: { ends, stops } }, trip) => {
    const all = [...ends, ...stops], on = day ?? `trip ${trip}`;
    return Array.from({ length: all.length / 2 }, (_, i) => ({ at: [all[i * 2], all[i * 2 + 1]] as [number, number], on }));
  });
  const covers = (p: Patch, [x, y]: [number, number], share: number) => Math.hypot(p.x - x, p.y - y) <= PATCH_M * unitsPerMetre(y) * share;
  const close = ([x, y]: [number, number], m: number) => { const r = m * unitsPerMetre(y); return visits.filter(({ at }) => Math.abs(at[0] - x) <= r && Math.hypot(at[0] - x, at[1] - y) <= r); };
  // A hotspot takes the other starts, ends and stops around it along: parking round the corner would point at it
  const places = new Set<[number, number]>();
  for (const { at } of visits) if (!out.some(p => covers(p, at, COVERED)) && new Set(close(at, SAME_M).map(v => v.on)).size >= HOT_DAYS)
    for (const v of close(at, GROUP_M)) places.add(v.at);
  let open = [...places].filter(at => !out.some(p => covers(p, at, COVERED)));
  // The busiest place first, with everything close to it under one circle: where two circles overlap, a home common to both is easier to find
  const near = (at: [number, number], m: number) => open.filter(o => Math.hypot(o[0] - at[0], o[1] - at[1]) <= m * unitsPerMetre(at[1]));
  const crowd = new Map(open.map(at => [at, near(at, SAME_M).length]));
  for (const at of [...open].sort((a, b) => crowd.get(b)! - crowd.get(a)!)) {
    if (!open.includes(at)) continue;
    const group = near(at, GROUP_M), r = PATCH_M * unitsPerMetre(at[1]);
    let patch: Patch, tries = 0;
    do {
      const angle = rand() * 2 * Math.PI, far = r * SHIFT * Math.sqrt(rand()); // the root spreads centres evenly over the disc
      patch = { x: Math.round(at[0] + far * Math.cos(angle)), y: Math.round(at[1] + far * Math.sin(angle)) };
    } while (++tries < 100 && !group.every(g => covers(patch, g, COVERED)));
    out.push(patch);
    open = open.filter(o => !covers(patch, o, COVERED));
  }
  return out;
}

/** Circles from a backup. Own circles win where both have one, as two circles around one home would narrow it down. */
export const mergePatches = (own: Patch[], other: Patch[]) => [...own, ...other.filter(o => !own.some(p => Math.hypot(p.x - o.x, p.y - o.y) < 2 * patchRadius(p)))];

export const isPatch = (p: any): p is Patch => [p?.x, p?.y].every(v => Number.isInteger(v) && v >= 0 && v <= WORLD);

/**
 * The parts of the lines outside all circles, and which circles the lines entered. A step from outside to inside is dropped
 * whole: its visible part would point at the hidden end.
 */
export function clipLines(lines: Int32Array[], patches: Patch[]): { lines: Int32Array[]; entered: number[] } {
  const circles = patches.map((p, i) => ({ ...p, i, r: patchRadius(p) })), out: Int32Array[] = [], entered = new Set<number>();
  for (const line of lines) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < line.length; i += 2) { x0 = Math.min(x0, line[i]); x1 = Math.max(x1, line[i]); y0 = Math.min(y0, line[i + 1]); y1 = Math.max(y1, line[i + 1]); }
    const near = circles.filter(c => c.x + c.r >= x0 && c.x - c.r <= x1 && c.y + c.r >= y0 && c.y - c.r <= y1);
    if (!near.length) { out.push(line); continue; }
    let run: number[] = [];
    const flush = () => { if (run.length > 2) out.push(Int32Array.from(run)); run = []; }; // a lone point is no road
    for (let i = 0; i < line.length; i += 2) {
      const x = line[i], y = line[i + 1];
      let inside = false;
      for (const c of near) {
        if (Math.abs(x - c.x) <= c.r && Math.abs(y - c.y) <= c.r && Math.hypot(x - c.x, y - c.y) <= c.r) { inside = true; entered.add(c.i); }
        else if (run.length && crosses(run[run.length - 2], run[run.length - 1], x, y, c)) { flush(); entered.add(c.i); }
      }
      if (inside) flush(); else run.push(x, y);
    }
    flush();
  }
  return { lines: out, entered: [...entered] };
}
/** Whether a step between two outside points passes through a circle. */
function crosses(ax: number, ay: number, bx: number, by: number, c: { x: number; y: number; r: number }) {
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
  if (!len) return false;
  const u = Math.max(0, Math.min(1, ((c.x - ax) * dx + (c.y - ay) * dy) / len));
  return Math.hypot(ax + u * dx - c.x, ay + u * dy - c.y) < c.r;
}
