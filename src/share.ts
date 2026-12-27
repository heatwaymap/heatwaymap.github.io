import type { TripInfo } from './library';

/** What goes on a map for others. Dates are YYYY-MM-DD, as a date field gives them. */
export interface Choice { ids?: string[]; from?: string; to?: string; recent?: boolean; heat?: boolean }

const WEEK = 7 * 86400000;
/** A trip this new can show that its owner is away. One without a date counts from when it was added. */
export const isRecent = (t: TripInfo, now = Date.now()) => (t.end ?? t.start ?? t.addedAt) > now - WEEK;

/** Hidden trips never go along, and recent ones only when asked for. */
export function chooseTrips(trips: TripInfo[], c: Choice, now = Date.now()): TripInfo[] {
  const from = c.from ? new Date(`${c.from}T00:00`).getTime() : -Infinity, to = c.to ? new Date(`${c.to}T23:59:59.999`).getTime() : Infinity;
  return trips.filter(t => !t.hidden && (c.recent || !isRecent(t, now)) && (!c.ids || c.ids.includes(t.id)) &&
    (t.start === null ? !c.from && !c.to : t.start >= from && t.start <= to));
}
