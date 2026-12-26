import { describe, expect, it } from 'vitest';
import { RoadNet, snapLine, type Road } from '../src/snap';
const road = (pts: number[], oneway: 0 | 1 | -1 = 0, penalty = 0): Road => ({ pts: Float64Array.from(pts), oneway, penalty });
const drive = (x0: number, y0: number, x1: number, y1: number, step = 20, wobble = 4) => { const n = Math.round(Math.hypot(x1 - x0, y1 - y0) / step), o: number[] = []; for (let i = 0; i <= n; i++) o.push(x0 + ((x1 - x0) * i) / n + wobble * Math.sin(i * 2.3), y0 + ((y1 - y0) * i) / n + wobble * Math.cos(i * 1.7)); return o; };
const ys = (l: number[]) => l.filter((_, i) => i % 2), xs = (l: number[]) => l.filter((_, i) => i % 2 === 0);

describe('snapping', () => {
  it('puts a wobbly trip on the road', () => expect(ys(snapLine(new RoadNet([road([-100, 0, 700, 0])]), drive(0, 6, 600, 6))).every(y => Math.abs(y) < 1e-6)).toBe(true));
  it('leaves off-road riding exactly as recorded', () => { const l = drive(0, 60, 600, 60, 6); expect(snapLine(new RoadNet([road([-100, 0, 700, 0])]), l)).toEqual(l); });
  it('follows a bend between two distant points', () => {
    const l = snapLine(new RoadNet([road([-100, 0, 100, 0, 100, 200])]), [0, 2, 60, 2, 102, 40, 98, 150]);
    const i = l.findIndex((v, k) => k % 2 === 0 && v === 100 && l[k + 1] === 0); expect(i).toBeGreaterThan(0);
  });
  it('turns at a junction where the roads meet mid-line', () => {
    const l = snapLine(new RoadNet([road([-200, 0, 0, 0, 200, 0]), road([0, 0, 0, 300])]), [...drive(-150, 3, -20, 3), ...drive(3, 30, 3, 250)]);
    for (let i = 0; i < l.length; i += 2) expect(Math.min(Math.abs(l[i]), Math.abs(l[i + 1]))).toBeLessThan(1e-6);
  });
  it('uses the right side of a dual carriageway', () => {
    const net = new RoadNet([road([-100, 0, 700, 0], 1), road([700, 12, -100, 12], 1)]);
    expect(new Set(ys(snapLine(net, drive(0, 7, 600, 7, 20, 2))))).toEqual(new Set([0]));
    expect(new Set(ys(snapLine(net, drive(600, 5, 0, 5, 20, 2))))).toEqual(new Set([12]));
  });
  it('does not hop to a side road when passing it', () => {
    const l = snapLine(new RoadNet([road([-100, 0, 300, 0, 700, 0]), road([300, 0, 310, 200])]), drive(0, 5, 600, 5, 13));
    expect(Math.max(...ys(l))).toBe(0); expect(Math.max(...xs(l))).toBeGreaterThan(595);
  });
  it('prefers the road over the cycle path beside it', () => expect(new Set(ys(snapLine(new RoadNet([road([-100, 0, 700, 0]), road([-100, 9, 700, 9], 0, 2)]), drive(0, 6, 600, 6, 20, 2))))).toEqual(new Set([0])));
  it('goes round a one-way roundabout in the direction ridden', () => {
    const ring: number[] = []; for (let i = 0; i <= 24; i++) ring.push(Math.round(200 * Math.cos((i / 24) * 2 * Math.PI)) / 10, Math.round(200 * Math.sin((i / 24) * 2 * Math.PI)) / 10);
    const l = snapLine(new RoadNet([road(ring, 1), road([-300, 0, -20, 0]), road([20, 0, 300, 0])]), [-200, 1, -100, 1, -30, 0, -13, -14, 2, -21, 15, -12, 30, 1, 100, 0, 200, 0]);
    expect(Math.min(...ys(l))).toBeLessThan(-19); expect(Math.max(...ys(l))).toBeLessThan(2);
  });
});
