import { deflateSync } from 'fflate';
import { crc32, type Packed } from './zip';
import { parseGpx, writeGpx } from './gpx';
import { makeTrip, type RawPoints, type Trip } from './trip';
import { colourise, countTrips, drawPatches, indexTrip, linesIn, lineWidth, TILE, tripsAt, type HeatStyle, type IndexedTrip } from './heat';
import { MAIN_ROADS, readRoads } from './roads';
import { clipLines, placesOf, type Patch, type Places } from './scramble';
import { RoadNet, snapLine } from './snap';
import { streetsIn } from './streets';
import { WORLD } from './trip';

export interface RoadTile { z: number; x: number; y: number; bytes: Uint8Array }
export interface Drawable { id: string; lines: Int32Array[]; hidden: boolean }
/** World units of the place tapped, and the trips there. */
export interface Hit { x: number; y: number; ids: string[] }
export type Request =
  | { type: 'parse'; id: number; name: string; bytes: Uint8Array }
  | { type: 'add'; id: number; trips: Drawable[] }
  | { type: 'pack'; id: number; name: string; planned: boolean; points: RawPoints }
  | { type: 'hide'; id: number; trip: string; hidden: boolean }
  | { type: 'remove'; id: number; trips: string[] }
  | { type: 'places'; id: number; lines: Int32Array[]; points: RawPoints }
  /** Which trips the scrambled map shows, and its scrambled areas. */
  | { type: 'safe'; id: number; patches: Patch[]; trips: string[] }
  /** The streets one scrambled area shows. */
  | { type: 'streets'; id: number; patch: Patch; roads: RoadTile[] }
  | { type: 'safeTile'; id: number; z: number; x: number; y: number; scale: number; style: HeatStyle; snap: boolean; roads?: RoadTile; streets: number[][] | null }
  | { type: 'hit'; id: number; x: number; y: number; z: number; reach: number; style: HeatStyle; roads?: RoadTile }
  | { type: 'tile'; id: number; z: number; x: number; y: number; scale: number; style: HeatStyle; roads?: RoadTile; /** Highlight this one trip instead of the heat. */ only?: string };
export interface Parsed { packed: Packed; trips: Trip[]; planned: Trip[] }

const trips = new Map<string, IndexedTrip & { hidden: boolean }>();
let ctx: OffscreenCanvasRenderingContext2D | null = null;

/** Trips snapped to the roads of recently used road tiles: one entry per road tile, then lines per trip. */
type Snapped = Map<string, Float64Array[]>;
const snappedTiles = new Map<string, Snapped>(), safeSnapped = new Map<string, Snapped>();
/** Trips with everything inside the scrambled areas cut out. The scrambled map is drawn from these alone. */
const cut = new Map<string, { trip: IndexedTrip; entered: number[]; cuts: number[] }>();
let cutBy = '', safeTrips = new Map<string, IndexedTrip>(), safePatches: Patch[] = [];
const EXTRA_M = 150; // run-up outside the tile, so neighbouring tiles agree where they meet

function snapTile({ z, x, y, bytes }: RoadTile, trips: Map<string, IndexedTrip>, snappedTiles: Map<string, Snapped>): Snapped {
  const key = `${z}/${x}/${y}`, known = snappedTiles.get(key);
  if (known) { snappedTiles.delete(key); snappedTiles.set(key, known); return known; }
  const span = WORLD / 2 ** z, ox = x * span, oy = y * span;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z)));
  const m = (40075016.7 * Math.cos(lat)) / WORLD, extra = EXTRA_M / m;
  const net = new RoadNet(readRoads(bytes, span * m));
  const x0 = ox - extra, y0 = oy - extra, x1 = ox + span + extra, y1 = oy + span + extra;
  const result: Snapped = new Map();
  for (const [id, trip] of trips) {
    const lines: Float64Array[] = [];
    for (const line of linesIn(trip, x0, y0, x1, y1)) {
      // Chunks reach far outside the tile: cut down to the points around it
      let run: number[] = [];
      const flush = () => { if (run.length) lines.push(Float64Array.from(snapLine(net, run), (v, i) => v / m + (i % 2 ? oy : ox))); run = []; };
      const inside = (i: number) => line[i] >= x0 && line[i] <= x1 && line[i + 1] >= y0 && line[i + 1] <= y1;
      for (let i = 0; i < line.length; i += 2) {
        if (inside(i) || (i > 0 && inside(i - 2)) || (i + 3 < line.length && inside(i + 2))) run.push((line[i] - ox) * m, (line[i + 1] - oy) * m);
        else flush();
      }
      flush();
    }
    if (lines.length) result.set(id, lines);
  }
  snappedTiles.set(key, result);
  if (snappedTiles.size > 40) snappedTiles.delete(snappedTiles.keys().next().value!);
  return result;
}

const pack = (bytes: Uint8Array): Packed => ({ bytes: deflateSync(bytes, { level: 6 }), size: bytes.length, crc: crc32(bytes) });

async function handle(m: Request): Promise<unknown> {
  switch (m.type) {
    case 'parse': {
      const gpx = parseGpx(new TextDecoder().decode(m.bytes));
      const base = m.name.split('/').pop()!.replace(/\.gpx$/i, '');
      return { packed: pack(m.bytes), trips: gpx.tracks.map(t => makeTrip(t, base)), planned: gpx.routes.map(t => makeTrip(t, base, true)) } satisfies Parsed;
    }
    case 'add': for (const t of m.trips) trips.set(t.id, { ...indexTrip(t.lines), hidden: t.hidden }); snappedTiles.clear(); for (const t of m.trips) cut.delete(t.id); return null;
    case 'pack': {
      return pack(new TextEncoder().encode(writeGpx(m.name, m.points, m.planned)));
    }
    case 'hide': { const t = trips.get(m.trip); if (t) t.hidden = m.hidden; return null; }
    case 'remove': for (const id of m.trips) { trips.delete(id); cut.delete(id); safeTrips.delete(id); for (const s of snappedTiles.values()) s.delete(id); } return null;
    case 'places': return placesOf(m.lines, m.points) satisfies Places;
    case 'safe': {
      const by = JSON.stringify(m.patches), entered = new Set<number>();
      if (by !== cutBy) { cut.clear(); cutBy = by; }
      safeTrips = new Map(); safeSnapped.clear();
      for (const id of m.trips) {
        const trip = trips.get(id);
        if (!trip) continue;
        let c = cut.get(id);
        if (!c) {
          const { lines, ...rest } = clipLines([...new Set(trip.levels.at(-1)!.map(c => c.pts))], m.patches);
          cut.set(id, c = { trip: indexTrip(lines), ...rest });
        }
        safeTrips.set(id, c.trip);
        for (const i of c.entered) entered.add(i);
      }
      safePatches = m.patches.filter((_, i) => entered.has(i)); // an area no shown trip enters would only point at a place
      return safePatches.length;
    }
    case 'streets': {
      const i = (JSON.parse(cutBy || '[]') as Patch[]).findIndex(p => p.x === m.patch.x && p.y === m.patch.y), ends: number[] = [];
      for (const id of safeTrips.keys()) { const { cuts } = cut.get(id)!; for (let k = 0; k < cuts.length; k += 3) if (cuts[k] === i) ends.push(cuts[k + 1], cuts[k + 2]); }
      return streetsIn(m.patch, m.roads, ends);
    }
    case 'safeTile': {
      const px = TILE * m.scale;
      if (ctx?.canvas.width !== px) ctx = new OffscreenCanvas(px, px).getContext('2d', { willReadFrequently: true });
      const snapped = m.snap && m.roads ? snapTile(m.roads, safeTrips, safeSnapped) : undefined;
      const lines = countTrips(ctx!, [...safeTrips.values()], m.z, m.x, m.y, m.scale, m.style, snapped && [...snapped.values()]);
      const patches = drawPatches(ctx!, safePatches, m.streets, !m.streets && m.roads?.z === m.z ? readRoads(m.roads.bytes, TILE, MAIN_ROADS) : [], m.z, m.x, m.y, m.scale, m.style);
      if (!lines && !patches) return null;
      const image = ctx!.getImageData(0, 0, px, px);
      colourise(image.data, m.style.colours);
      return createImageBitmap(image);
    }
    case 'hit': {
      const unit = WORLD / (TILE * 2 ** m.z), width = lineWidth(m.z, Math.floor(m.y / (WORLD / 2 ** m.z)), m.style) * unit, r = m.reach + width;
      const snapped = m.roads && snapTile(m.roads, trips, snappedTiles), near: [string, ArrayLike<number>[]][] = [];
      for (const [id, trip] of trips) {
        if (trip.hidden) continue;
        const lines = snapped ? snapped.get(id) : linesIn(trip, m.x - r, m.y - r, m.x + r, m.y + r, m.z);
        if (lines?.length) near.push([id, lines]);
      }
      return tripsAt(near, m.x, m.y, m.reach, width) satisfies Hit | null;
    }
    case 'tile': {
      const px = TILE * m.scale;
      // Kept on the CPU: every tile is read back, and the arithmetic must be exact
      if (ctx?.canvas.width !== px) ctx = new OffscreenCanvas(px, px).getContext('2d', { willReadFrequently: true });
      const drawn = [...trips].filter(([id, t]) => (m.only ? id === m.only : !t.hidden)), snapped = m.roads && snapTile(m.roads, trips, snappedTiles);
      const count = (style: HeatStyle) => countTrips(ctx!, drawn.map(d => d[1]), m.z, m.x, m.y, m.scale, style, snapped && drawn.flatMap(d => { const l = snapped.get(d[0]); return l ? [l] : []; }))
        ? ctx!.getImageData(0, 0, px, px) : null;
      if (m.only) {
        // A coloured line with a white edge, a little wider than the heat
        const width = lineWidth(m.z, m.y, m.style);
        const edge = count({ linePx: width + 5, groundM: 0, colours: [] });
        if (!edge) return null;
        colourise(edge.data, ['#ffffff']);
        const line = count({ linePx: width + 1, groundM: 0, colours: [] });
        if (line) {
          colourise(line.data, m.style.colours);
          for (let i = 0; i < line.data.length; i += 4) for (let c = 0, a = line.data[i + 3] / 255; a && c < 3; c++) edge.data[i + c] = line.data[i + c] * a + 255 * (1 - a);
        }
        return createImageBitmap(edge);
      }
      const image = count(m.style);
      if (!image) return null;
      colourise(image.data, m.style.colours);
      return createImageBitmap(image);
    }
  }
}
self.onmessage = async (e: MessageEvent<Request>) => {
  const { id } = e.data;
  try {
    const result = await handle(e.data);
    postMessage({ id, result }, { transfer: result instanceof ImageBitmap ? [result] : [] });
  } catch (error) { postMessage({ id, error: (error as Error).message }); }
};
