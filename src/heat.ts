import type { Road } from './snap';
import { depthIn, drawsStreet, outline, patchReach, unitsPerMetre, type Patch } from './scramble';
import { WORLD } from './trip';

export const STEPS = [1, 2, 3, 6, 11, 21]; // first count of each colour, rule 2
export const TILE = 512;
export const MAX_TILE_ZOOM = 17;
const CHUNK = 64;
const LEVELS = [4, 6, 8, 10, 12, 14]; // zooms that get a simplified copy; above 14 the full points are used
const UNIT = 8; // red added per trip, so counts stay exact up to 31

export interface HeatStyle { linePx: number; groundM: number; colours: string[]; /** Only whether anyone passed, not how often: not even in the soft edges. */ flat?: boolean }
interface Chunk { pts: Int32Array; from: number; to: number; x0: number; y0: number; x1: number; y1: number }
export interface IndexedTrip { levels: Chunk[][] }

/** Douglas-Peucker without recursion. */
export function simplify(p: Int32Array, tolerance: number): Int32Array {
  const n = p.length / 2;
  if (n < 3) return p;
  const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
  const stack = [0, n - 1], t2 = tolerance * tolerance;
  while (stack.length) {
    const b = stack.pop()!, a = stack.pop()!;
    const ax = p[a * 2], ay = p[a * 2 + 1], dx = p[b * 2] - ax, dy = p[b * 2 + 1] - ay, len = dx * dx + dy * dy;
    let worst = t2, at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = p[i * 2] - ax, py = p[i * 2 + 1] - ay;
      const u = len ? Math.max(0, Math.min(1, (px * dx + py * dy) / len)) : 0;
      const ex = px - u * dx, ey = py - u * dy, d = ex * ex + ey * ey;
      if (d > worst) { worst = d; at = i; }
    }
    if (at > 0) { keep[at] = 1; stack.push(a, at, at, b); }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 2], p[i * 2 + 1]);
  return Int32Array.from(out);
}

function chunks(lines: Int32Array[]): Chunk[] {
  const out: Chunk[] = [];
  for (const pts of lines) {
    const n = pts.length / 2;
    for (let from = 0; from === 0 || from < n - 1; from += CHUNK) {
      const to = Math.min(n - 1, from + CHUNK); // shares its end point with the next chunk
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = from; i <= to; i++) {
        const x = pts[i * 2], y = pts[i * 2 + 1];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      out.push({ pts, from, to, x0, y0, x1, y1 });
    }
  }
  return out;
}

export function indexTrip(lines: Int32Array[]): IndexedTrip {
  const levels: Chunk[][] = new Array(LEVELS.length + 1);
  levels[LEVELS.length] = chunks(lines);
  let current = lines;
  for (let l = LEVELS.length - 1; l >= 0; l--) {
    const halfPixel = WORLD / (TILE * 2 ** LEVELS[l]) / 2;
    current = current.map(line => simplify(line, halfPixel));
    levels[l] = chunks(current);
  }
  return { levels };
}
const levelFor = (z: number) => { const l = LEVELS.findIndex(v => z <= v); return l < 0 ? LEVELS.length : l; };

/** Line width in CSS pixels: fixed on screen, or the ground width if that is wider (rule 4). */
export function lineWidth(z: number, y: number, style: HeatStyle) {
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z)));
  const metresPerPx = (40075016.7 * Math.cos(lat)) / (TILE * 2 ** z);
  return Math.max(style.linePx, style.groundM / metresPerPx);
}

type Ctx = OffscreenCanvasRenderingContext2D;
/** Adds one to every pixel each trip covers. Returns false when no trip is in the tile. */
export function countTrips(ctx: Ctx, trips: IndexedTrip[], z: number, x: number, y: number, scale: number, style: HeatStyle, snapped?: Float64Array[][]): boolean {
  const px = TILE * scale, span = WORLD / 2 ** z, ox = x * span, oy = y * span, k = px / span;
  const width = lineWidth(z, y, style) * scale, pad = width / 2 / k + span / px;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, px, px);
  ctx.globalCompositeOperation = style.flat ? 'lighten' : 'lighter';
  ctx.strokeStyle = `rgb(${UNIT},0,0)`;
  ctx.lineWidth = width; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  let any = false;
  if (snapped) {
    for (const lines of snapped) {
      let drawing = false;
      for (const p of lines) {
        let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
        for (let i = 0; i < p.length; i += 2) { if (p[i] < a) a = p[i]; if (p[i] > c) c = p[i]; if (p[i + 1] < b) b = p[i + 1]; if (p[i + 1] > d) d = p[i + 1]; }
        if (c < ox - pad || a > ox + span + pad || d < oy - pad || b > oy + span + pad) continue;
        if (!drawing) { ctx.beginPath(); drawing = true; }
        ctx.moveTo((p[0] - ox) * k, (p[1] - oy) * k);
        if (p.length === 2) ctx.lineTo((p[0] - ox) * k + 0.01, (p[1] - oy) * k);
        for (let i = 2; i < p.length; i += 2) ctx.lineTo((p[i] - ox) * k, (p[i + 1] - oy) * k);
      }
      if (drawing) { ctx.stroke(); any = true; }
    }
    return any;
  }
  const l = levelFor(z);
  for (const trip of trips) {
    let drawing = false, lastPts: Int32Array | null = null, lastTo = -1;
    for (const c of trip.levels[l]) {
      if (c.x1 < ox - pad || c.x0 > ox + span + pad || c.y1 < oy - pad || c.y0 > oy + span + pad) continue;
      if (!drawing) { ctx.beginPath(); drawing = true; }
      const p = c.pts;
      if (p !== lastPts || c.from !== lastTo) ctx.moveTo((p[c.from * 2] - ox) * k, (p[c.from * 2 + 1] - oy) * k);
      if (c.to === c.from) ctx.lineTo((p[c.from * 2] - ox) * k + 0.01, (p[c.from * 2 + 1] - oy) * k); // a lone point
      for (let i = c.from + 1; i <= c.to; i++) ctx.lineTo((p[i * 2] - ox) * k, (p[i * 2 + 1] - oy) * k);
      lastPts = p; lastTo = c.to;
    }
    // One stroke per trip: a path covers each pixel once however often it crosses itself (rule 1)
    if (drawing) { ctx.stroke(); any = true; }
  }
  return any;
}

/** Empties the scrambled areas and draws streets there: main roads up to the outline, and whole side streets here and there. The result depends on the map and the areas, never on the trips. */
export function drawPatches(ctx: Ctx, patches: Patch[], main: Road[], side: Road[], z: number, x: number, y: number, scale: number, style: HeatStyle): boolean {
  const px = TILE * scale, span = WORLD / 2 ** z, ox = x * span, oy = y * span, k = px / span, areas = new Path2D();
  const near = patches.filter(p => touches(p, ox, oy, span));
  if (!near.length) return false;
  for (const p of near) {
    const r = outline(p.seed), u = unitsPerMetre(p.y);
    r.forEach((m, i) => { const a = i / r.length * 2 * Math.PI; areas[i ? 'lineTo' : 'moveTo']((p.x + m * u * Math.cos(a) - ox) * k, (p.y + m * u * Math.sin(a) - oy) * k); });
    areas.closePath();
  }
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#000'; ctx.fill(areas);
  ctx.strokeStyle = `rgb(${UNIT},0,0)`; ctx.lineWidth = lineWidth(z, y, style) * scale; ctx.lineJoin = ctx.lineCap = 'round';
  const add = (pts: ArrayLike<number>) => { for (let i = 0; i < pts.length; i += 2) if (i) ctx.lineTo(pts[i] * scale, pts[i + 1] * scale); else ctx.moveTo(pts[0] * scale, pts[1] * scale); };
  const wx = (v: number) => ox + v * span / TILE, wy = (v: number) => oy + v * span / TILE;
  ctx.beginPath();
  joined(pieces(side).filter(pts => {
    const m = pts.length >> 2, mx = wx((pts[m * 2] + pts[(m - 1) * 2]) / 2), my = wy((pts[m * 2 + 1] + pts[(m - 1) * 2 + 1]) / 2);
    return near.some(p => drawsStreet(p, mx, my) && pts.every((v, i) => i % 2 || depthIn(p, wx(v), wy(pts[i + 1])) < 1));
  }), main).forEach(add);
  ctx.stroke();
  ctx.clip(areas);
  ctx.beginPath();
  for (const { pts } of main) add(pts);
  ctx.stroke();
  ctx.restore();
  return true;
}
/** Leaves out streets that hang in the air: nobody can ride there without a way in. */
function joined(streets: number[][], main: Road[]): number[][] {
  const key = (p: number[], i: number) => `${Math.round(p[i] * 8)},${Math.round(p[i + 1] * 8)}`, at = new Map<string, number[][]>(), out = new Set<number[]>(), REACH = 2; // pixels
  const ends = (p: number[]) => [0, p.length - 2];
  for (const p of streets) for (const i of ends(p)) { const k = key(p, i); at.get(k)?.push(p) ?? at.set(k, [p]); }
  const onMain = (x: number, y: number) => main.some(({ pts }) => {
    for (let i = 2; i < pts.length; i += 2) {
      const ax = pts[i - 2], ay = pts[i - 1], dx = pts[i] - ax, dy = pts[i + 1] - ay;
      if (x < Math.min(ax, pts[i]) - REACH || x > Math.max(ax, pts[i]) + REACH || y < Math.min(ay, pts[i + 1]) - REACH || y > Math.max(ay, pts[i + 1]) + REACH) continue;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(ax + t * dx - x, ay + t * dy - y) <= REACH) return true;
    }
    return false;
  });
  // Streets that leave the tile may be joined in the next one
  const open = streets.filter(p => ends(p).some(i => p[i] <= 0 || p[i + 1] <= 0 || p[i] >= TILE || p[i + 1] >= TILE || onMain(p[i], p[i + 1])));
  for (let p; (p = open.pop());) if (!out.has(p)) { out.add(p); for (const i of ends(p)) open.push(...at.get(key(p, i))!); }
  return [...out];
}
/** Streets cut where they meet, so that each piece is drawn whole or not at all. */
function pieces(roads: Road[]): number[][] {
  const met = new Map<string, number>(), key = (p: Float64Array, i: number) => `${Math.round(p[i] * 8)},${Math.round(p[i + 1] * 8)}`, out: number[][] = [];
  for (const { pts } of roads) for (let i = 0; i < pts.length; i += 2) met.set(key(pts, i), (met.get(key(pts, i)) ?? 0) + 1);
  for (const { pts } of roads) {
    let piece: number[] = [];
    for (let i = 0; i < pts.length; i += 2) {
      piece.push(pts[i], pts[i + 1]);
      if (piece.length > 2 && (i === pts.length - 2 || met.get(key(pts, i))! > 1)) { out.push(piece); piece = [pts[i], pts[i + 1]]; }
    }
  }
  return out;
}
export const touches = (p: Patch, x: number, y: number, span: number) => { const r = patchReach(p); return p.x + r >= x && p.x - r <= x + span && p.y + r >= y && p.y - r <= y + span; };

/** World-unit lines of each trip within a box, joined up again from the chunks that touch it. Full points, or as drawn at a zoom. */
export function linesIn(trip: IndexedTrip, x0: number, y0: number, x1: number, y1: number, z = Infinity): number[][] {
  const out: number[][] = [];
  let line: number[] | null = null, lastPts: Int32Array | null = null, lastTo = -1;
  for (const c of trip.levels[levelFor(z)]) {
    if (c.x1 < x0 || c.x0 > x1 || c.y1 < y0 || c.y0 > y1) continue;
    const p = c.pts;
    if (!line || p !== lastPts || c.from !== lastTo) { line = [p[c.from * 2], p[c.from * 2 + 1]]; out.push(line); }
    for (let i = c.from + 1; i <= c.to; i++) line.push(p[i * 2], p[i * 2 + 1]);
    lastPts = p; lastTo = c.to;
  }
  return out;
}

/** The point of a trip nearest to (x, y), and its squared distance. */
function nearest(lines: ArrayLike<number>[], x: number, y: number) {
  let best = { x, y, d: Infinity };
  for (const p of lines) for (let i = 0; i < Math.max(1, p.length / 2 - 1); i++) {
    const ax = p[i * 2], ay = p[i * 2 + 1], dx = (p[i * 2 + 2] ?? ax) - ax, dy = (p[i * 2 + 3] ?? ay) - ay, len = dx * dx + dy * dy;
    const u = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
    const qx = ax + u * dx, qy = ay + u * dy, d = (qx - x) ** 2 + (qy - y) ** 2;
    if (d < best.d) best = { x: qx, y: qy, d };
  }
  return best;
}
/**
 * The trips that passed a tapped place (M3), as counted by its colour. A tap rarely hits the middle of a line, so this
 * takes the busiest spot within half a line width of the nearest line. `reach` is how far off a tap may be.
 */
export function tripsAt(trips: [string, ArrayLike<number>[]][], x: number, y: number, reach: number, width: number) {
  const half = width / 2;
  const spots = trips.map(([, lines]) => nearest(lines, x, y)).sort((a, b) => a.d - b.d);
  if (!spots.length || spots[0].d > reach * reach) return null;
  const limit = (Math.sqrt(spots[0].d) + half) ** 2;
  let best = { x: 0, y: 0, ids: [] as string[] };
  for (const s of spots.filter(s => s.d <= limit).slice(0, 40)) {
    const ids = trips.filter(([, lines]) => nearest(lines, s.x, s.y).d <= half * half + 1).map(([id]) => id);
    if (ids.length > best.ids.length) best = { x: s.x, y: s.y, ids };
  }
  return best;
}

/** Turns counts into colours, in place. */
export function colourise(data: Uint8ClampedArray, colours: string[]) {
  const lut = new Uint8Array(256 * 4);
  const rgb = colours.map(c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)));
  for (let v = 1; v < 256; v++) {
    const count = v / UNIT;
    let step = 0;
    while (step + 1 < colours.length && Math.round(count) >= STEPS[step + 1]) step++;
    lut.set([...rgb[step], count < 1 ? Math.round(count * 255) : 255], v * 4); // soft edge on the outermost pixel
  }
  for (let i = 0; i < data.length; i += 4) {
    const v = data[i] * 4;
    data[i] = lut[v]; data[i + 1] = lut[v + 1]; data[i + 2] = lut[v + 2]; data[i + 3] = lut[v + 3];
  }
}
export const countAt = (data: Uint8ClampedArray, i: number) => data[i * 4] / UNIT;
