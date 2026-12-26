// Builds src/places.bin, the list of towns that trips are named after.
// Usage: npm pack all-the-cities, unpack it, then: node tools/places.mjs package/cities.pbf
// Data: GeoNames (CC BY 4.0), towns of 1,000 people or more, through the all-the-cities package (MIT).
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { PbfReader } from 'pbf';

const pbf = new PbfReader(readFileSync(process.argv[2]));
let lat = 0, lon = 0;
const towns = [];
while (pbf.pos < pbf.length) towns.push(pbf.readMessage((tag, t, p) => {
  if (tag === 2) t.name = p.readString();
  else if (tag === 7) t.code = p.readString();
  else if (tag === 9) t.people = p.readVarint();
  else if (tag === 10) { lon += p.readSVarint(); t.lon = lon / 1e5; }
  else if (tag === 11) { lat += p.readSVarint(); t.lat = lat / 1e5; }
}, { name: '', code: '', people: 0, lon: 0, lat: 0 }));

// Leave out parts of a city, and places that are gone
const kept = towns.filter(t => t.name && !['PPLX', 'PPLH', 'PPLQ', 'PPLW', 'PPLCH'].includes(t.code)).map(t => ({ ...t, lat: Math.round(t.lat * 1000), lon: Math.round(t.lon * 1000) })).sort((a, b) => a.lat - b.lat || a.lon - b.lon);
const n = kept.length, names = Buffer.from(kept.map(t => t.name.replace(/\n/g, ' ')).join('\n'));
// Count, latitude steps (16 bit), longitudes (32 bit, 0.001 degrees), size of each town (doublings of 1,000 people times 8), names
const out = Buffer.alloc(4 + n * 7 + names.length);
out.writeUInt32LE(n, 0);
let last = -90000;
kept.forEach((t, i) => { out.writeUInt16LE(t.lat - last, 4 + i * 2); last = t.lat; out.writeInt32LE(t.lon, 4 + n * 2 + i * 4); out[4 + n * 6 + i] = Math.min(255, Math.max(0, Math.round(Math.log2(Math.max(1000, t.people) / 1000) * 8))); });
names.copy(out, 4 + n * 7);
const packed = deflateSync(out, { level: 9 });
writeFileSync(new URL('../src/places.bin', import.meta.url), packed);
console.log(`${n} towns, ${Math.round(packed.length / 1024)} KB`);
const codes = {}; for (const t of towns) codes[t.code] = (codes[t.code] ?? 0) + 1; console.log(codes);
