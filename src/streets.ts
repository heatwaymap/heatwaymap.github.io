/**
 * The streets a scrambled area shows instead of the real trips: the main roads, a random part of the side streets, and a way
 * in from every place where a visible trip stops at the area. All of it hangs together. It follows from the road map, the
 * area and what is visible outside it, never from what was recorded inside.
 */
import { MAIN_ROADS, OTHER_ROADS, readRoads, SIDE_STREETS } from './roads';
import { AROUND_M, depthIn, drawsStreet, patchReach, unitsPerMetre, type Patch } from './scramble';
import { WORLD } from './trip';
import type { RoadTile } from './worker';

const JOIN_M = 2; // road ends this close to a road meet it
const ENTRY_M = 40; // a trip this close to a road is on it
interface Line { pts: number[]; kind: number; x0: number; y0: number; x1: number; y1: number }
interface Edge { a: number; b: number; pts: number[]; len: number; kind: number; shown: boolean }
/** How gladly the way in uses main roads, side streets, and tracks or paths. */
const COST = [1, 1.3, 4];

/** `ends` are the places where visible trips stop at this area. The result is in world units. */
export function streetsIn(p: Patch, tiles: RoadTile[], ends: number[]): number[][] {
  const u = unitsPerMetre(p.y), reach = patchReach(p) / u + AROUND_M, lines: Line[] = [];
  for (const { z, x, y, bytes } of tiles) {
    const span = WORLD / 2 ** z, x0 = (x * span - p.x) / u, y0 = (y * span - p.y) / u, size = span / u;
    [MAIN_ROADS, SIDE_STREETS, OTHER_ROADS].forEach((wanted, kind) => {
      for (const { pts } of readRoads(bytes, size, wanted)) for (const run of within(pts, size)) {
        const line = { kind, pts: run.map((v, i) => v + (i % 2 ? y0 : x0)), x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
        line.pts.forEach((v, i) => { if (i % 2) { line.y0 = Math.min(line.y0, v); line.y1 = Math.max(line.y1, v); } else { line.x0 = Math.min(line.x0, v); line.x1 = Math.max(line.x1, v); } });
        lines.push(line);
      }
    });
  }
  const near = lines.filter(l => l.x0 < reach && l.x1 > -reach && l.y0 < reach && l.y1 > -reach);
  const ins: [number, number][] = [];
  for (let i = 0; i < ends.length; i += 2) {
    const at = onto(near, (ends[i] - p.x) / u, (ends[i + 1] - p.y) / u, ENTRY_M);
    if (at) ins.push(at);
  }
  if (!ins.length) return [];
  for (const { pts } of [...near]) for (const i of [0, pts.length - 2]) onto(near, pts[i], pts[i + 1], JOIN_M);

  // ---- The roads as a network: edges between the places where roads meet or end
  const cells = new Map<string, number[]>(), xs: number[] = [], ys: number[] = [];
  const node = (x: number, y: number) => {
    const i = Math.floor(x / JOIN_M), j = Math.floor(y / JOIN_M);
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (const n of cells.get(`${a},${b}`) ?? []) if (Math.hypot(xs[n] - x, ys[n] - y) < 1) return n;
    const key = `${i},${j}`, n = xs.push(x) - 1;
    ys.push(y);
    cells.get(key)?.push(n) ?? cells.set(key, [n]);
    return n;
  };
  const ids = near.map(({ pts }) => Array.from({ length: pts.length / 2 }, (_, i) => node(pts[i * 2], pts[i * 2 + 1]))), uses: number[] = [];
  for (const line of ids) for (const n of line) uses[n] = (uses[n] ?? 0) + 1;
  const entries = [...new Set(ins.map(([x, y]) => node(x, y)))];
  for (const n of entries) uses[n] = 2;
  const edges: Edge[] = [], at: Edge[][] = [];
  near.forEach(({ kind }, l) => {
    const line = ids[l];
    for (let from = 0, i = 1; i < line.length; i++) {
      if (uses[line[i]] < 2 && i < line.length - 1) continue;
      const some = line.slice(from, i + 1), pts = some.flatMap(n => [xs[n], ys[n]]), a = some[0], b = some[some.length - 1];
      from = i;
      let len = 0;
      for (let k = 2; k < pts.length; k += 2) len += Math.hypot(pts[k] - pts[k - 2], pts[k + 1] - pts[k - 1]);
      if (!len) continue;
      const inside = some.every(n => depthIn(p, p.x + xs[n] * u, p.y + ys[n] * u) < 1), m = some.length >> 1;
      const shown = inside && (kind === 0 || (kind === 1 && drawsStreet(p, p.x + (pts[m * 2] + pts[m * 2 - 2]) / 2 * u, p.y + (pts[m * 2 + 1] + pts[m * 2 - 1]) / 2 * u)));
      const edge = { a, b, pts, len, kind, shown };
      edges.push(edge); (at[a] ??= []).push(edge); (at[b] ??= []).push(edge);
    }
  });

  // ---- Everything that hangs together with the largest part
  const spread = (from: number[], to: Set<number>) => { for (let n; (n = from.pop()) !== undefined;) if (!to.has(n)) { to.add(n); for (const e of at[n] ?? []) if (e.shown) from.push(e.a, e.b); } return to; };
  const seen = new Set<number>();
  let joined = new Set<number>(), most = 0;
  for (const e of edges) if (e.shown && !seen.has(e.a)) {
    const part = spread([e.a], new Set());
    let len = 0;
    for (const n of part) { seen.add(n); for (const o of at[n]) if (o.shown) len += o.len; }
    if (len > most) { most = len; joined = part; }
  }
  for (const n of entries) {
    if (joined.has(n)) continue;
    const way = joined.size ? wayTo(n, joined, at) : [];
    for (const e of way ?? []) e.shown = true;
    if (way) spread([n], joined);
  }
  return edges.filter(e => e.shown && joined.has(e.a)).map(e => e.pts.map((v, i) => (i % 2 ? p.y : p.x) + v * u));
}

/** The cheapest way from a place to any of the others, preferring streets that show already. */
function wayTo(start: number, goal: Set<number>, at: Edge[][]): Edge[] | null {
  const cost = new Map([[start, 0]]), by = new Map<number, Edge>(), done = new Set<number>(), open: [number, number][] = [[0, start]];
  while (open.length) {
    const [c, n] = pop(open);
    if (done.has(n)) continue;
    done.add(n);
    if (goal.has(n)) {
      const way: Edge[] = [];
      for (let k = n; k !== start;) { const e = by.get(k)!; way.push(e); k = e.a === k ? e.b : e.a; }
      return way;
    }
    for (const e of at[n] ?? []) {
      const to = e.a === n ? e.b : e.a, d = c + e.len * COST[e.kind] * (e.shown ? 0.3 : 1);
      if (d < (cost.get(to) ?? Infinity)) { cost.set(to, d); by.set(to, e); push(open, [d, to]); }
    }
  }
  return null;
}
type Heap = [number, number][];
function push(h: Heap, item: [number, number]) {
  let i = h.push(item) - 1;
  for (let up; i && h[up = (i - 1) >> 1][0] > h[i][0]; i = up) [h[up], h[i]] = [h[i], h[up]];
}
function pop(h: Heap): [number, number] {
  const top = h[0], last = h.pop()!;
  if (!h.length) return top;
  h[0] = last;
  for (let i = 0; ;) {
    let k = i * 2 + 1;
    if (k >= h.length) return top;
    if (k + 1 < h.length && h[k + 1][0] < h[k][0]) k++;
    if (h[k][0] >= h[i][0]) return top;
    [h[k], h[i]] = [h[i], h[k]]; i = k;
  }
}

/** Finds the nearest place on a road, and makes it a point of that road so that roads can meet there. */
function onto(lines: Line[], x: number, y: number, most: number): [number, number] | null {
  let best = most, line: number[] | null = null, after = 0, px = 0, py = 0;
  for (const { pts, x0, y0, x1, y1 } of lines) if (x >= x0 - best && x <= x1 + best && y >= y0 - best && y <= y1 + best) for (let i = 2; i < pts.length; i += 2) {
    const ax = pts[i - 2], ay = pts[i - 1], bx = pts[i], by = pts[i + 1];
    if (x < Math.min(ax, bx) - best || x > Math.max(ax, bx) + best || y < Math.min(ay, by) - best || y > Math.max(ay, by) + best) continue;
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))), qx = ax + t * dx, qy = ay + t * dy, d = Math.hypot(qx - x, qy - y);
    if (most === JOIN_M) { // every road that passes here, not just the nearest
      if (d <= most && Math.hypot(ax - x, ay - y) > 1 && Math.hypot(bx - x, by - y) > 1) { pts.splice(i, 0, x, y); i += 2; }
    } else if (d < best) { best = d; line = pts; after = i; px = qx; py = qy; }
  }
  if (!line) return null;
  for (const i of [after - 2, after]) if (Math.hypot(line[i] - px, line[i + 1] - py) < 1) return [line[i], line[i + 1]];
  line.splice(after, 0, px, py);
  return [px, py];
}

/** The parts of a line inside its tile. Tiles overlap a little, and each street should come once. */
function within(pts: ArrayLike<number>, size: number): number[][] {
  const out: number[][] = [];
  let run: number[] = [];
  for (let i = 2; i < pts.length; i += 2) {
    const ax = pts[i - 2], ay = pts[i - 1], dx = pts[i] - ax, dy = pts[i + 1] - ay;
    let from = 0, to = 1;
    for (const [d, a] of [[dx, ax], [dy, ay]]) {
      if (!d) { if (a < 0 || a > size) from = 2; continue; }
      const t0 = -a / d, t1 = (size - a) / d;
      from = Math.max(from, Math.min(t0, t1)); to = Math.min(to, Math.max(t0, t1));
    }
    if (from >= to) { if (run.length) out.push(run); run = []; continue; }
    if (!run.length || from > 0) { if (run.length) out.push(run); run = [ax + from * dx, ay + from * dy]; }
    run.push(ax + to * dx, ay + to * dy);
    if (to < 1) { out.push(run); run = []; }
  }
  if (run.length) out.push(run);
  return out;
}
