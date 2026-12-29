import { gpxSources } from './files';
import { attachOriginal, Duplicate, editTrip, newId, restoreTrip, saveTrip, type Activity, type Original, type TripInfo } from './library';
import { pool, settings } from './map';
import { nameByPlaces } from './places';
import type { BackupTrip } from './backup';
import type { Trip } from './trip';
import type { Drawable, Parsed } from './worker';

export interface Planned { file: string; trip: Trip; original: Original }
export interface Result { added: TripInfo[]; duplicates: string[]; planned: Planned[]; failed: string[]; /** Trips already here whose edits came from a backup. */ updated: string[] }
const short = (path: string) => path.split('/').pop()!;

/** `library` is what is already here, to compare a backup with. */
export async function importFiles(files: File[], library: TripInfo[], activity: Activity, progress: (done: number, of: number) => void, draw: (lines: Drawable[]) => Promise<unknown>): Promise<Result> {
  const result: Result = { added: [], duplicates: [], planned: [], failed: [], updated: [] };
  const sources = await gpxSources(files, (name, why) => result.failed.push(`${short(name)}: ${why}`));
  const of = sources.length;
  let done = 0, batch: Drawable[] = [];
  const flush = async () => { const b = batch; batch = []; if (b.length) await draw(b); };
  // A few at a time, so a big library is never all in memory
  const next = async (): Promise<void> => {
    const s = sources.shift();
    if (!s) return;
    try {
      const { trips, planned, packed } = await pool.run<Parsed>({ type: 'parse', name: s.name, bytes: await s.read() });
      const original: Original = { id: newId(), name: short(s.name), packed };
      if (s.saved) await putBack(result, s.saved, [...trips, ...planned][0], library, l => batch.push(l));
      else if (!trips.length && !planned.length) result.failed.push(`${short(s.name)}: no track points`);
      if (!s.saved) for (const trip of planned) result.planned.push({ file: original.name, trip, original });
      if (!s.saved) for (const trip of trips) await keep(result, trip, original, library, activity, l => batch.push(l));
      if (batch.length >= 25) await flush();
    } catch (e) { result.failed.push(`${short(s.name)}: ${(e as Error).message}`); }
    progress(++done, of);
    return next();
  };
  await Promise.all(Array.from({ length: pool.workers.length }, next));
  await flush();
  return result;
}

async function putBack(result: Result, { file: _, ...info }: BackupTrip, trip: Trip | undefined, library: TripInfo[], drawLater: (trip: Drawable) => void) {
  if (trip?.points !== info.points) throw new Error('damaged in the zip');
  const here = library.find(t => t.id === info.id || t.fingerprint === info.fingerprint);
  if (!here) {
    await restoreTrip(info, trip);
    result.added.push(info);
    drawLater({ id: info.id, hidden: info.hidden, lines: trip.lines });
  } else if (info.updatedAt > here.updatedAt && (info.name !== here.name || info.activity !== here.activity || info.hidden !== here.hidden)) {
    // The later edit wins
    await editTrip(here, { name: info.name, handNamed: info.handNamed, activity: info.activity, hidden: info.hidden }, info.updatedAt);
    await pool.all({ type: 'hide', trip: here.id, hidden: here.hidden });
    result.updated.push(here.name);
  } else result.duplicates.push(here.name);
}

async function keep(result: Result, trip: Trip, original: Original, library: TripInfo[], activity: Activity, drawLater: (trip: Drawable) => void) {
  try {
    const { id, hidden } = result.added[result.added.push(await saveTrip(trip, original, activity, nameByPlaces(trip.lines), settings.placeNames)) - 1];
    drawLater({ id, hidden, lines: trip.lines });
  } catch (e) {
    if (!(e instanceof Duplicate)) { result.failed.push(`${original.name}: ${(e as Error).message}`); return; }
    result.duplicates.push(original.name);
    const here = library.find(t => t.fingerprint === trip.fingerprint);
    if (here) await attachOriginal(here, original);
  }
}

/** The "Import anyway" choice for planned routes. */
export async function importPlanned(planned: Planned[], library: TripInfo[], activity: Activity, draw: (lines: Drawable[]) => Promise<unknown>): Promise<Result> {
  const result: Result = { added: [], duplicates: [], planned: [], failed: [], updated: [] }, batch: Drawable[] = [];
  for (const p of planned) await keep(result, p.trip, p.original, library, activity, l => batch.push(l));
  if (batch.length) await draw(batch);
  return result;
}
