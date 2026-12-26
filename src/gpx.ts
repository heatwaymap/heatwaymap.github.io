/** Reads and writes GPX text without a DOM, so it can run in a worker. */
import type { RawPoints } from './trip';
export interface RawTrack {
  name: string;
  /** One entry per <trkseg>: lon, lat in degrees and time in ms (NaN when missing). */
  segments: { lon: number[]; lat: number[]; time: number[] }[];
}
export interface GpxFile { tracks: RawTrack[]; routes: RawTrack[] }

const unescape = (s: string) =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();

const attr = (tag: string, name: string) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`));
  return m && m[1].trim() !== '' ? Number(m[1]) : NaN;
};

function points(text: string, tag: 'trkpt' | 'rtept') {
  const lon: number[] = [], lat: number[] = [], time: number[] = [];
  for (const pt of text.matchAll(new RegExp(`<${tag}(\\s[^>]*?)(?:/>|>([\\s\\S]*?)</${tag}\\s*>)`, 'g'))) {
    const x = attr(pt[1], 'lon'), y = attr(pt[1], 'lat');
    if (!(Math.abs(x) <= 180 && Math.abs(y) <= 90)) continue;
    lon.push(x); lat.push(y);
    const t = tag === 'trkpt' && pt[2]?.match(/<time[^>]*>([^<]*)</);
    time.push(t ? Date.parse(t[1].trim()) : NaN);
  }
  return { lon, lat, time };
}
const nameIn = (head: string) => unescape(head.match(/<name[^>]*>([\s\S]*?)<\/name\s*>/)?.[1] ?? '');

export function parseGpx(source: string): GpxFile {
  // Namespace prefixes (<gpx:trkpt>) are legal; drop them. Comments could hide tags.
  let text = source.replace(/<!--[\s\S]*?-->/g, '');
  if (/<\w+:(gpx|trk)\b/.test(text)) text = text.replace(/<(\/?)\w+:(gpx|trk|trkseg|trkpt|rte|rtept|name|time)\b/g, '<$1$2');
  if (!/<gpx[\s>]/.test(text)) throw new Error('not a GPX file');
  if (!/<\/gpx\s*>/.test(text)) throw new Error('file is incomplete');

  const tracks: RawTrack[] = [], routes: RawTrack[] = [];
  for (const [, body] of text.matchAll(/<trk(?:\s[^>]*)?>([\s\S]*?)<\/trk\s*>/g)) {
    const segments = [...body.matchAll(/<trkseg(?:\s[^>]*)?>([\s\S]*?)<\/trkseg\s*>/g)].map(m => points(m[1], 'trkpt')).filter(s => s.lon.length);
    if (segments.length) tracks.push({ name: nameIn(body.split(/<trkseg[\s>]/, 1)[0]), segments });
  }
  for (const [, body] of text.matchAll(/<rte(?:\s[^>]*)?>([\s\S]*?)<\/rte\s*>/g)) {
    const line = points(body, 'rtept');
    if (line.lon.length) routes.push({ name: nameIn(body.split(/<rtept[\s>]/, 1)[0]), segments: [line] });
  }
  return { tracks, routes };
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
/** One trip as a normal GPX file, so a backup can be read by other apps too. */
export function writeGpx(name: string, p: RawPoints, planned: boolean): string {
  const [line, part, point] = planned ? ['rte', '', 'rtept'] : ['trk', 'trkseg', 'trkpt'];
  const out = [`<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Heatway" xmlns="http://www.topografix.com/GPX/1/1">\n<${line}><name>${escape(name)}</name>`];
  let i = 0;
  for (const count of p.segments) {
    if (part) out.push(`<${part}>`);
    for (const end = i + count; i < end; i++) {
      const at = `<${point} lat="${(p.lat[i] / 1e7).toFixed(7)}" lon="${(p.lon[i] / 1e7).toFixed(7)}"`;
      out.push(Number.isNaN(p.time[i]) ? `${at}/>` : `${at}><time>${new Date(p.time[i]).toISOString()}</time></${point}>`);
    }
    if (part) out.push(`</${part}>`);
  }
  out.push(`</${line}>\n</gpx>\n`);
  return out.join('\n');
}
