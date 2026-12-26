import { describe, expect, it } from 'vitest';
import { tripsAt } from '../src/heat';

const across = (y: number) => [[0, y, 1000, y]];
describe('M3: trips at a tapped place', () => {
  const road = [['a', across(0)], ['b', across(3)], ['c', across(-3)]] as [string, number[][]][];
  it('lists every trip on the road, also for a tap beside it', () => {
    expect(tripsAt(road, 500, 0, 20, 10)!.ids.sort()).toEqual(['a', 'b', 'c']);
    expect(tripsAt(road, 500, 18, 20, 10)!.ids.sort()).toEqual(['a', 'b', 'c']);
  });
  it('leaves out the next road', () => expect(tripsAt([...road, ['d', across(16)]], 500, 16, 20, 10)!.ids).toEqual(['d']));
  it('gives nothing away from every line', () => expect(tripsAt(road, 500, 60, 20, 10)).toBeNull());
  it('counts laps once and finds a lone point', () => {
    expect(tripsAt([['laps', [[0, 0, 100, 0, 0, 0, 100, 0]]]], 50, 0, 5, 4)!.ids).toEqual(['laps']);
    expect(tripsAt([['dot', [[5, 5]]]], 6, 5, 5, 4)!.ids).toEqual(['dot']);
  });
});
