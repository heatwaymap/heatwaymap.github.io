import { unzlibSync } from 'fflate';
import data from './places.bin?inline';
import { metres, toLat, toLon } from './trip';

/** Towns of the world with 1,000 people or more, built into the app, so naming a trip sends nothing anywhere. */
interface Places { lat: Float64Array; lon: Float64Array; size: Uint8Array; names: string[] }
let places: Places | null = null;
function load(): Places {
  if (places) return places;
  const b = unzlibSync(Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), c => c.charCodeAt(0)));
  const v = new DataView(b.buffer, b.byteOffset), n = v.getUint32(0, true), lat = new Float64Array(n), lon = new Float64Array(n);
  for (let i = 0, at = -90000; i < n; i++) { at += v.getUint16(4 + i * 2, true); lat[i] = at / 1000; lon[i] = v.getInt32(4 + n * 2 + i * 4, true) / 1000; }
  return (places = { lat, lon, size: b.slice(4 + n * 6, 4 + n * 7), names: new TextDecoder().decode(b.subarray(4 + n * 7)).split('\n') });
}

const FAR_M = 60000; // no town this near: open sea, desert
/** The town a place belongs to. A bigger town reaches further than a village. */
export function townAt(lon: number, lat: number): string | null {
  const p = load(), span = FAR_M / 111000;
  let lo = 0, hi = p.lat.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (p.lat[mid] < lat - span) lo = mid + 1; else hi = mid; }
  let best = Infinity, name: string | null = null;
  const wide = span / Math.max(0.05, Math.cos(lat * Math.PI / 180));
  for (let i = lo; i < p.lat.length && p.lat[i] <= lat + span; i++) {
    if (Math.abs(p.lon[i] - lon) > wide) continue;
    const d = metres(lon, lat, p.lon[i], p.lat[i]);
    if (d > FAR_M) continue;
    const score = (d + 300) / 2 ** (p.size[i] / 8 / 3); // eight times the people reach twice as far
    if (score < best) { best = score; name = p.names[i]; }
  }
  return name;
}

const ROUND_TRIP_M = 5000;
/** "York to Leeds", or for a trip that ends where it began, "York round trip via Leeds". */
export function nameByPlaces(lines: Int32Array[]): string | null {
  const first = lines[0], last = lines.at(-1);
  if (!first?.length || !last) return null;
  const lon0 = toLon(first[0]), lat0 = toLat(first[1]), lon1 = toLon(last[last.length - 2]), lat1 = toLat(last[last.length - 1]);
  const from = townAt(lon0, lat0), to = townAt(lon1, lat1);
  if (!from || !to) return null;
  if (from !== to && metres(lon0, lat0, lon1, lat1) > ROUND_TRIP_M) return `${from} to ${to}`;
  let far = -1, fx = 0, fy = 0;
  for (const p of lines) for (let i = 0; i < p.length; i += 2) {
    const d = (p[i] - first[0]) ** 2 + (p[i + 1] - first[1]) ** 2;
    if (d > far) { far = d; fx = p[i]; fy = p[i + 1]; }
  }
  const via = townAt(toLon(fx), toLat(fy));
  return via && via !== from ? `${from} round trip via ${via}` : `${from} round trip`;
}
