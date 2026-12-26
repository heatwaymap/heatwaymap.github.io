import { describe, expect, it } from 'vitest';
import { nameByPlaces, townAt } from '../src/places';
import { toX, toY } from '../src/trip';

const line = (...p: [number, number][]) => [Int32Array.from(p.flatMap(([lon, lat]) => [toX(lon), toY(lat)]))];
const york: [number, number] = [-1.082, 53.958], leeds: [number, number] = [-1.549, 53.797];
describe('names by place', () => {
  it('finds towns anywhere', () => {
    expect(townAt(...york)).toBe('York'); expect(townAt(2.35, 48.86)).toBe('Paris'); expect(townAt(174.78, -41.29)).toBe('Wellington');
    expect(townAt(-30, 45)).toBeNull(); // mid-Atlantic
  });
  it('names one-way trips and round trips', () => {
    expect(nameByPlaces(line(york, leeds))).toBe('York to Leeds');
    expect(nameByPlaces(line(york, leeds, york))).toBe('York round trip via Leeds');
    expect(nameByPlaces(line(york, york))).toBe('York round trip');
    expect(nameByPlaces(line([-30, 45], [-31, 45]))).toBeNull();
  });
});
