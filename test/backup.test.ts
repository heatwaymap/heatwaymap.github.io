import { deflateSync, unzipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../src/map', () => ({}));
import { readList } from '../src/backup';
import { uniqueNames } from '../src/export';
import { parseGpx, writeGpx } from '../src/gpx';
import { makeTrip } from '../src/trip';
import { crc32, zipBlob } from '../src/zip';

describe('D2: backup', () => {
  it('writes GPX that reads back point for point', () => {
    const trip = makeTrip({ name: 'A & <B> "ž"', segments: [{ lon: [1.23456789, -0.1], lat: [50, 50.0001], time: [1.7e12 + 123, NaN] }, { lon: [2], lat: [3], time: [1.7e12 + 5000] }] }, 'x');
    const back = parseGpx(writeGpx(trip.name, trip.raw, false)).tracks[0];
    expect(back.name).toBe(trip.name);
    expect(makeTrip(back, 'x').raw).toEqual(trip.raw);
  });
  it('writes planned routes as routes', () => expect(parseGpx(writeGpx('P', { lon: Int32Array.of(1, 2), lat: Int32Array.of(1, 2), time: Float64Array.of(NaN, NaN), segments: [2] }, true)).routes).toHaveLength(1));
  it('makes a zip that other tools read', async () => {
    const text = new TextEncoder().encode('hello '.repeat(100));
    const blob = zipBlob([{ name: 'a/ž.txt', packed: { bytes: deflateSync(text), size: text.length, crc: crc32(text) } }, { name: 'b.txt', packed: { bytes: deflateSync(text), size: text.length, crc: crc32(text) } }]);
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(files)).toEqual(['a/ž.txt', 'b.txt']); expect(files['b.txt']).toEqual(text);
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
  it('refuses damaged and newer backups', () => {
    const list = (v: unknown) => () => readList(new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v)));
    expect(list('{')).toThrow('damaged'); expect(list({ app: 'x', trips: [] })).toThrow('not a Heatway'); expect(list({ version: 2 })).toThrow('newer');
    expect(list({ app: 'Heatway', version: 1, trips: [{ id: 'x' }] })).toThrow('damaged');
  });
  it('numbers files that share a name', () => expect(uniqueNames(['a.gpx', 'A.GPX', 'a (2).gpx', 'a.gpx', 'b'])).toEqual(['a.gpx', 'A (2).GPX', 'a (2) (2).gpx', 'a (3).gpx', 'b']));
});
