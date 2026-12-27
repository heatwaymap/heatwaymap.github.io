import type { TripInfo } from './library';

const WEEK = 7 * 86400000;
/** A trip this new can show that its owner is away. One without a date counts from when it was added. */
export const isRecent = (t: TripInfo, now = Date.now()) => (t.end ?? t.start ?? t.addedAt) > now - WEEK;

/** What goes on a map for others: always the whole map, except hidden and recent trips. There is nothing to choose. */
export const sharedTrips = (trips: TripInfo[], now = Date.now()) => trips.filter(t => !t.hidden && !isRecent(t, now));
