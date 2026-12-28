import { expect, it } from 'vitest';
import { distance, unitsFor } from '../src/units';

it('picks miles in the UK and the US, and kilometres elsewhere', () => {
  for (const [language, zone, units] of [
    ['en-GB', 'Europe/London', 'mi'], ['en-US', 'Europe/London', 'mi'], ['pl', 'Europe/London', 'mi'],
    ['en-US', 'America/New_York', 'mi'], ['en-US', 'Pacific/Honolulu', 'mi'], ['en-US', 'Europe/Berlin', 'km'], ['en-GB', 'Europe/Paris', 'km'],
    ['en-CA', 'America/Toronto', 'km'], ['de-DE', 'Europe/Berlin', 'km'], ['en-IE', 'Europe/Dublin', 'km'],
    ['en-US', 'UTC', 'mi'], ['en-GB', '', 'mi'], ['fr', 'UTC', 'km'], ['', '', 'km'],
  ] as const) expect([language, zone, unitsFor(language, zone)]).toEqual([language, zone, units]);
});
it('writes distances in either unit', () => {
  expect(distance(1.609344, 'mi')).toBe('1.0 mi'); expect(distance(1.609344, 'km')).toBe('1.6 km');
  expect(distance(160.9344, 'mi')).toBe('100 mi'); expect(distance(12345, 'km')).toBe('12,345 km');
});
