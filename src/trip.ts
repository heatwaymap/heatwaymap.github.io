import type { RawTrack } from './gpx';

export const MAX_GAP_M = 2000; // spec, How heat works, rule 6
export const MAX_SPEED_KMH = 300; // rule 7
/** Web Mercator world square mapped to 0..2^30, about 4 cm per unit at the equator. */
export const WORLD = 2 ** 30;
const MIN_JUMP_M = 100; // GPS jitter while standing still is not a spike
const RESYNC_POINTS = 5; // this many consistent points in a row mean we really are there

/** The recording as it came, for backup, later re-cleaning and sync. Degrees × 10^7; time is NaN when missing. */
export interface RawPoints { lon: Int32Array; lat: Int32Array; time: Float64Array; segments: number[] }
export interface Trip {
  name: string; start: number; end: number; distanceKm: number; points: number;
  dropped: number; gaps: number; planned: boolean;
  raw: RawPoints;
  /** Unbroken lines, each x0,y0,x1,y1,… in world units. */
  lines: Int32Array[];
  /** lon/lat bounds: west, south, east, north */
  bounds: [number, number, number, number];
  fingerprint: string;
}

const RAD = Math.PI / 180;
export function metres(lon1: number, lat1: number, lon2: number, lat2: number) {
  const a = Math.sin(((lat2 - lat1) * RAD) / 2) ** 2 +
    Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lon2 - lon1) * RAD) / 2) ** 2;
  return 12742017.6 * Math.asin(Math.min(1, Math.sqrt(a)));
}
export const toX = (lon: number) => Math.round((lon / 360 + 0.5) * WORLD);
export const toY = (lat: number) => {
  const s = Math.sin(Math.max(-85.0511, Math.min(85.0511, lat)) * RAD);
  return Math.round((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD);
};

export const toLon = (x: number) => (x / WORLD - 0.5) * 360;
export const toLat = (y: number) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) / RAD;

/** Indexes of the points to keep. A point is a spike when reaching it from the last good one needs over 300 km/h. */
export function dropSpikes(lon: number[], lat: number[], time: number[]): number[] {
  const tooFast = (a: number, b: number) => {
    const dt = (time[b] - time[a]) / 1000;
    if (Number.isNaN(dt)) return false;
    const d = metres(lon[a], lat[a], lon[b], lat[b]);
    return d > MIN_JUMP_M && d / Math.max(dt, 0.001) * 3.6 > MAX_SPEED_KMH;
  };
  const keep: number[] = [];
  let suspects: number[] = [];
  for (let i = 0; i < lon.length; i++) {
    if (!keep.length || !tooFast(keep[keep.length - 1], i)) { keep.push(i); suspects = []; continue; }
    if (suspects.length && tooFast(suspects[suspects.length - 1], i)) suspects = [];
    suspects.push(i);
    if (suspects.length >= RESYNC_POINTS) {
      if (keep.length < RESYNC_POINTS) keep.length = 0; // the start was the bad fix
      keep.push(...suspects); suspects = [];
    }
  }
  return keep;
}

export function makeTrip(track: RawTrack, fallbackName: string, planned = false): Trip {
  const lines: Int32Array[] = [];
  let km = 0, points = 0, dropped = 0, gaps = 0, start = NaN, end = NaN;
  let w = 180, s = 90, e = -180, n = -90;
  // FNV-1a over coordinates and times, used to skip exact copies
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  const mix = (v: number) => { h1 = Math.imul(h1 ^ v, 16777619); h2 = Math.imul(h2 ^ (v + 0x9e3779b9), 2246822519); };
  for (const { lon, lat, time } of track.segments) {
    const keep = dropSpikes(lon, lat, time);
    points += lon.length; dropped += lon.length - keep.length;
    let line: number[] = [];
    const flush = () => { if (line.length) lines.push(Int32Array.from(line)); line = []; };
    for (let k = 0; k < keep.length; k++) {
      const i = keep[k], x = toX(lon[i]), y = toY(lat[i]);
      if (!Number.isNaN(time[i])) { if (Number.isNaN(start)) start = time[i]; end = time[i]; }
      if (k) {
        const j = keep[k - 1], d = metres(lon[j], lat[j], lon[i], lat[i]);
        // Crossing the 180° meridian would also draw a line across the whole map
        if ((d > MAX_GAP_M && !planned) || // planned points are far apart on purpose
           Math.abs(lon[i] - lon[j]) > 180) { gaps++; flush(); } else km += d / 1000;
      }
      line.push(x, y);
      w = Math.min(w, lon[i]); e = Math.max(e, lon[i]); s = Math.min(s, lat[i]); n = Math.max(n, lat[i]);
      mix(x); mix(y); mix(Number.isNaN(time[i]) ? -1 : (time[i] / 1000) | 0);
    }
    flush();
  }
  const all = (pick: (s: RawTrack['segments'][0]) => number[], k: number) => Int32Array.from(track.segments.flatMap(pick), v => Math.round(v * k));
  const raw: RawPoints = { lon: all(s => s.lon, 1e7), lat: all(s => s.lat, 1e7), time: Float64Array.from(track.segments.flatMap(s => s.time)), segments: track.segments.map(s => s.lon.length) };
  const hex = (v: number) => (v >>> 0).toString(16).padStart(8, '0');
  return { name: track.name || fallbackName, start, end, planned, raw, distanceKm: km, points, dropped, gaps, lines, bounds: [w, s, e, n], fingerprint: `${points}-${hex(h1)}${hex(h2)}` };
}
