import type { TripInfo } from './library';

/** What goes on a map for others: always the whole map. Only hidden trips are left out, as they are not on the map. */
export const sharedTrips = (trips: TripInfo[]) => trips.filter(t => !t.hidden);
