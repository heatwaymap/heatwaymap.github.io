import { describe, expect, it } from 'vitest';
import { parseGpx } from '../src/gpx';
import { dropSpikes, makeTrip } from '../src/trip';
import { simplify, lineWidth } from '../src/heat';

const pt = (lon: number, lat: number, s?: number) => `<trkpt lon="${lon}" lat="${lat}">${s === undefined ? '' : `<time>${new Date(1.7e12 + s * 1000).toISOString()}</time>`}</trkpt>`;
const gpx = (body: string) => `<?xml version="1.0"?><gpx version="1.1"><metadata><time>2026-10-16T20:57:14+02:00</time></metadata>${body}</gpx>`;
const seg = (...p: string[]) => `<trkseg>${p.join('')}</trkseg>`;
const trip = (body: string) => makeTrip(parseGpx(gpx(body)).tracks[0], 'file');

describe('reading GPX', () => {
  it('I3: 2 tracks of 3 segments each give 2 trips', () => {
    const t = `<trk><name>A &amp; B</name>${seg(pt(0, 50), pt(0, 50.001)).repeat(3)}</trk>`;
    const { tracks } = parseGpx(gpx(t + t));
    expect(tracks.map(x => x.segments.length)).toEqual([3, 3]);
    expect(tracks[0].name).toBe('A & B');
  });
  it('I4: a planned route gives no trip', () => {
    const r = parseGpx(gpx('<rte><rtept lat="1" lon="1"/></rte>'));
    expect(r.tracks).toEqual([]); expect(r.routes).toHaveLength(1); // kept aside for "Import anyway"
  });
  it('I5: tracks without times and self-closing points are accepted', () => {
    const t = trip(`<trk>${seg('<trkpt lat="50" lon="0"/>', "<trkpt lat='50.001' lon='0'/>")}</trk>`);
    expect(t.points).toBe(2); expect(t.start).toBeNaN(); expect(t.name).toBe('file');
  });
  it('uses the point time, not the export time', () => expect(trip(`<trk>${seg(pt(0, 50, 5))}</trk>`).start).toBe(1.7e12 + 5000));
  it('reads prefixed tags', () => expect(parseGpx('<g:gpx xmlns:g="x"><g:trk><g:trkseg><g:trkpt lat="1" lon="2"/></g:trkseg></g:trk></g:gpx>').tracks).toHaveLength(1));
  it('I7: broken files are reported', () => {
    expect(() => parseGpx('hello')).toThrow('not a GPX file');
    expect(() => parseGpx('<gpx><trk>')).toThrow('incomplete');
  });
});
describe('cleaning', () => {
  it('I4: a planned route imported anyway is joined up', () => expect(makeTrip(parseGpx(gpx('<rte><name>Plan</name><rtept lat="50" lon="0"/><rtept lat="50.1" lon="0"/></rte>')).routes[0], 'f', true)).toMatchObject({ name: 'Plan', gaps: 0, planned: true }));
  it('keeps the recording as it came', () => { const t = trip(`<trk>${seg(pt(1.2345678, 50, 0))}${seg(pt(0, 50, 1), pt(0, 50.0001, 2))}</trk>`); expect(t.raw.segments).toEqual([1, 2]); expect(t.raw.lon[0]).toBe(12345678); expect(t.end - t.start).toBe(2000); });
  it('rule 6: a gap over 2 km is not joined', () => {
    expect(trip(`<trk>${seg(pt(0, 50), pt(0, 50.01), pt(0, 50.04), pt(0, 50.05))}</trk>`).lines).toHaveLength(2);
    expect(trip(`<trk>${seg(pt(0, 50), pt(0, 50.017))}</trk>`).lines).toHaveLength(1);
  });
  const lon = (n: number) => Array(n).fill(0), t = (n: number) => Array.from({ length: n }, (_, i) => i * 1000);
  it('rule 7: a spike is dropped', () => expect(dropSpikes(lon(5), [50, 50.0002, 50.2, 50.0004, 50.0006], t(5))).toEqual([0, 1, 3, 4]));
  it('rule 7: 250 km/h is kept', () => expect(dropSpikes(lon(4), [0, 1, 2, 3].map(i => 50 + i * 0.000624), t(4))).toHaveLength(4));
  it('a bad first fix does not lose the trip', () => {
    const lat = [10, ...Array.from({ length: 20 }, (_, i) => 50 + i * 0.0001)];
    expect(dropSpikes(lon(21), lat, t(21))).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
  it('no times, no spike removal', () => expect(dropSpikes(lon(2), [50, 60], [NaN, NaN])).toHaveLength(2));
  it('I6: copies share a fingerprint, other days do not', () => {
    const a = `<trk>${seg(pt(0, 50, 0), pt(0, 50.001, 9))}</trk>`;
    expect(trip(a).fingerprint).toBe(trip(a).fingerprint);
    expect(trip(a).fingerprint).not.toBe(trip(`<trk>${seg(pt(0, 50, 86400), pt(0, 50.001, 86409))}</trk>`).fingerprint);
  });
});
describe('geometry', () => {
  it('simplify keeps corners and drops straight points', () => expect([...simplify(Int32Array.from([0, 0, 5, 0, 10, 0, 10, 10]), 1)]).toEqual([0, 0, 10, 0, 10, 10]));
  it('rule 4: 4 px, or 15 m when wider', () => {
    const s = { linePx: 4, groundM: 15, colours: [] };
    expect(lineWidth(10, 340, s)).toBe(4);
    expect(lineWidth(17, 2 ** 16, s)).toBeCloseTo(15 / 0.597, 0);
  });
});
