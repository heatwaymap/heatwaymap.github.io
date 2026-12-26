/**
 * Snaps trips to the road network of one map tile. For every trip it finds the most likely sequence of
 * roads (a small hidden Markov model), then draws along those roads. Stretches with no fitting road keep
 * their recorded line.
 */
export const SNAP_M = 15; // how far a line may move
export interface Road { pts: Float64Array; oneway: 0 | 1 | -1; penalty: number } // pts: x0,y0,x1,y1,… in metres
interface Edge { a: number; b: number; ax: number; ay: number; bx: number; by: number; len: number; oneway: number; penalty: number }
interface Spot { edge: number; t: number; x: number; y: number; d: number } // a place on an edge, t metres from its start

const GPS_ERROR = 6; // metres, typical
const STRAY = 0.5 * (SNAP_M / GPS_ERROR) ** 2; // cost of a point staying off the road: as bad as the farthest snap
const SWITCH = 2.5; // cost of joining or leaving the roads, so a line does not flicker between the two
const DETOUR_M = 6; // extra metres of road per unit of cost
const SPACING_M = 10; // points closer than this add noise, not information
const BACKWARD_M = 12; // GPS wobble that looks like reversing
const MAX_STEP_M = 800;
const CELL = 40;

export class RoadNet {
  private edges: Edge[] = [];
  private out = new Map<number, { edge: number; to: number; forward: boolean }[]>();
  private cells = new Map<number, number[]>();
  private nodes = new Map<string, number>();

  constructor(roads: Road[]) {
    for (const r of roads) {
      const p = r.pts;
      for (let i = 0; i + 3 < p.length; i += 2) {
        const len = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
        if (len < 0.01) continue;
        const a = this.node(p[i], p[i + 1]), b = this.node(p[i + 2], p[i + 3]), id = this.edges.length;
        this.edges.push({ a, b, ax: p[i], ay: p[i + 1], bx: p[i + 2], by: p[i + 3], len, oneway: r.oneway, penalty: r.penalty });
        if (r.oneway >= 0) this.link(a, id, b, true);
        if (r.oneway <= 0) this.link(b, id, a, false);
        const x1 = Math.floor((Math.max(p[i], p[i + 2]) + SNAP_M) / CELL), y1 = Math.floor((Math.max(p[i + 1], p[i + 3]) + SNAP_M) / CELL);
        for (let cx = Math.floor((Math.min(p[i], p[i + 2]) - SNAP_M) / CELL); cx <= x1; cx++)
          for (let cy = Math.floor((Math.min(p[i + 1], p[i + 3]) - SNAP_M) / CELL); cy <= y1; cy++) {
            const k = cx * 100003 + cy, list = this.cells.get(k);
            if (list) list.push(id); else this.cells.set(k, [id]);
          }
      }
    }
  }
  private node(x: number, y: number) {
    const k = `${Math.round(x * 10)},${Math.round(y * 10)}`;
    let n = this.nodes.get(k);
    if (n === undefined) this.nodes.set(k, (n = this.nodes.size));
    return n;
  }
  private link(from: number, edge: number, to: number, forward: boolean) {
    const l = this.out.get(from), v = { edge, to, forward };
    if (l) l.push(v); else this.out.set(from, [v]);
  }

  /** The nearest places on nearby roads. */
  near(x: number, y: number): Spot[] {
    const found: Spot[] = [];
    for (const id of this.cells.get(Math.floor(x / CELL) * 100003 + Math.floor(y / CELL)) ?? []) {
      const e = this.edges[id], ux = (e.bx - e.ax) / e.len, uy = (e.by - e.ay) / e.len;
      const t = Math.max(0, Math.min(e.len, (x - e.ax) * ux + (y - e.ay) * uy));
      const sx = e.ax + ux * t, sy = e.ay + uy * t, d = Math.hypot(x - sx, y - sy);
      if (d <= SNAP_M) found.push({ edge: id, t, x: sx, y: sy, d });
    }
    return found.sort((p, q) => p.d - q.d).slice(0, 5);
  }
  penalty(s: Spot) { return this.edges[s.edge].penalty; }

  /** Road distance from one place to each of several others, or Infinity. With `path`, also the corners on the way. */
  route(from: Spot, targets: Spot[], limit: number, path?: number[][]): number[] {
    const res = targets.map(() => Infinity), e = this.edges[from.edge];
    targets.forEach((to, i) => {
      if (to.edge !== from.edge) return;
      const ahead = to.t - from.t;
      if (ahead === 0 || (ahead > 0 ? e.oneway >= 0 : e.oneway <= 0)) res[i] = Math.abs(ahead);
      else if (Math.abs(ahead) <= BACKWARD_M) res[i] = 0;
    });
    const open = targets.map((_, i) => i).filter(i => res[i] === Infinity);
    if (!open.length) return res;
    const dist = new Map<number, number>(), prev = new Map<number, number>(), done = new Set<number>(), where = new Map<number, [number, number]>();
    const reach = (n: number, d: number, p: number, x: number, y: number) => { if (d <= limit && d < (dist.get(n) ?? Infinity)) { dist.set(n, d); prev.set(n, p); where.set(n, [x, y]); } };
    if (e.oneway >= 0) reach(e.b, e.len - from.t, -1, e.bx, e.by);
    if (e.oneway <= 0) reach(e.a, from.t, -1, e.ax, e.ay);
    const last = new Map<number, number>();
    for (;;) {
      let n = -1, d = Infinity;
      for (const [k, v] of dist) if (v < d && !done.has(k)) { n = k; d = v; } // the frontier is tiny
      if (n < 0) break;
      done.add(n);
      for (const i of open) {
        const to = targets[i], g = this.edges[to.edge];
        if (g.a === n && g.oneway >= 0 && d + to.t < res[i]) { res[i] = d + to.t; last.set(i, n); }
        if (g.b === n && g.oneway <= 0 && d + g.len - to.t < res[i]) { res[i] = d + g.len - to.t; last.set(i, n); }
      }
      if (open.every(i => res[i] <= d)) break;
      for (const l of this.out.get(n) ?? []) {
        const g = this.edges[l.edge];
        if (!done.has(l.to)) reach(l.to, d + g.len, n, l.forward ? g.bx : g.ax, l.forward ? g.by : g.ay);
      }
    }
    if (path) targets.forEach((_, i) => {
      const corners: number[] = [];
      for (let n = last.get(i) ?? -1; n >= 0; n = prev.get(n)!) corners.unshift(...where.get(n)!);
      path[i] = corners;
    });
    return res;
  }
}

/** Snaps one unbroken line (x0,y0,x1,y1,… in metres). */
export function snapLine(net: RoadNet, line: ArrayLike<number>): number[] {
  const n = line.length / 2;
  // Points worth matching: spaced out, plus both ends
  const at: number[] = [];
  for (let i = 0; i < n; i++) {
    const l = at[at.length - 1];
    if (!at.length || i === n - 1 || Math.hypot(line[i * 2] - line[l * 2], line[i * 2 + 1] - line[l * 2 + 1]) >= SPACING_M) at.push(i);
  }
  // Each step's choices: index 0 is "off the road", then the nearby roads
  const spots: Spot[][] = [], back: number[][] = [];
  let cost: number[] = [];
  at.forEach((i, s) => {
    const x = line[i * 2], y = line[i * 2 + 1], here = net.near(x, y);
    const own = [STRAY, ...here.map(h => 0.5 * (h.d / GPS_ERROR) ** 2 + net.penalty(h))];
    spots.push(here);
    if (!s) { cost = own; back.push([]); return; }
    const j = at[s - 1], straight = Math.hypot(x - line[j * 2], y - line[j * 2 + 1]);
    const next = own.map(() => Infinity), from = own.map(() => 0);
    const offer = (k: number, c: number, p: number) => { if (c < next[k]) { next[k] = c; from[k] = p; } };
    offer(0, cost[0], 0);
    here.forEach((_, k) => offer(k + 1, cost[0] + SWITCH, 0));
    spots[s - 1].forEach((p, q) => {
      if (cost[q + 1] === Infinity) return;
      offer(0, cost[q + 1] + SWITCH, q + 1);
      if (!here.length || straight > MAX_STEP_M) return;
      net.route(p, here, straight * 1.5 + 40).forEach((r, k) => { if (r < Infinity) offer(k + 1, cost[q + 1] + Math.abs(r - Math.hypot(here[k].x - p.x, here[k].y - p.y)) / DETOUR_M, q + 1); });
    });
    cost = next.map((c, k) => c + own[k]);
    back.push(from);
  });
  const chosen: number[] = new Array(at.length);
  let k = cost.indexOf(Math.min(...cost));
  for (let s = at.length - 1; s >= 0; s--) { chosen[s] = k; if (s) k = back[s][k]; }

  const out: number[] = [];
  at.forEach((i, s) => {
    const c = chosen[s];
    if (s) {
      const p = chosen[s - 1];
      if (p && c) {
        const a = spots[s - 1][p - 1], b = spots[s][c - 1], path: number[][] = [];
        net.route(a, [b], Math.hypot(line[i * 2] - line[at[s - 1] * 2], line[i * 2 + 1] - line[at[s - 1] * 2 + 1]) * 1.5 + 40, path);
        if (path[0]) out.push(...path[0]);
      } else if (!p && !c) for (let m = at[s - 1] + 1; m < i; m++) out.push(line[m * 2], line[m * 2 + 1]); // keep the recording as it was
    }
    if (c) out.push(spots[s][c - 1].x, spots[s][c - 1].y); else out.push(line[i * 2], line[i * 2 + 1]);
  });
  return out;
}
