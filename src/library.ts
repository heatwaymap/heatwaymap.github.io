import type { Bounds } from './map';
import { isPatch, mergePatches, placesOf, type Patch, type Places } from './scramble';
import type { RawPoints, Trip } from './trip';

export const ACTIVITIES = { motorcycle: 'Motorcycle', cycling: 'Cycling', hiking: 'Hiking', driving: 'Driving', other: 'Other' } as const;
export type Activity = keyof typeof ACTIVITIES;

/** What the list needs. IDs never change and every edit moves updatedAt, so trips could be synced one day. */
export interface TripInfo {
  id: string; fingerprint: string; name: string;
  /** The name the file gave, the one made from the start and end towns, and whether the user typed `name`. */
  fileName: string; placeName: string | null; handNamed: boolean; activity: Activity; planned: boolean; hidden: boolean;
  start: number | null; end: number | null; distanceKm: number; points: number; bounds: Bounds;
  sourceFile: string; addedAt: number; updatedAt: number;
  /** Where it begins, ends and stops. Trips saved before scrambling existed get it when a scrambled map is first needed. */
  places?: Places;
}
export class Duplicate extends Error {}

const wait = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

let db: IDBDatabase | null = null;
const memory = new Set<string>(); // fingerprints, when nothing can be saved
/** False when the browser refuses storage; trips then last until the page closes. */
export async function openLibrary(): Promise<boolean> {
  try {
    const request = indexedDB.open('heatway', 2);
    request.onupgradeneeded = e => {
      request.result.createObjectStore('deleted', { keyPath: 'id' }); // new in version 2
      if (e.oldVersion >= 1) return;
      // Three stores, so listing and drawing never load the full recordings
      request.result.createObjectStore('trips', { keyPath: 'id' }).createIndex('fingerprint', 'fingerprint', { unique: true });
      request.result.createObjectStore('lines');
      request.result.createObjectStore('points');
    };
    db = await wait(request);
    db.onversionchange = () => db?.close(); // let a newer version of the app in another tab upgrade
    return true;
  } catch { return false; }
}

export async function loadTrips(): Promise<TripInfo[]> {
  return db ? wait(db.transaction('trips').objectStore('trips').getAll()) : [];
}
export async function loadLines(ids: string[]): Promise<Int32Array[][]> {
  const store = db!.transaction('lines').objectStore('lines');
  return Promise.all(ids.map(id => wait<Int32Array[]>(store.get(id))));
}
export const loadPoints = (id: string): Promise<RawPoints> => wait(db!.transaction('points').objectStore('points').get(id));

const newId = () => crypto.randomUUID?.() ?? [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
const time = (v: number) => (Number.isNaN(v) ? null : v);

/** Saves all of a trip or none of it. Throws Duplicate for an exact copy. */
export async function saveTrip(trip: Trip, sourceFile: string, activity: Activity, placeName: string | null, usePlace: boolean): Promise<TripInfo> {
  const now = Date.now();
  const info: TripInfo = {
    id: newId(), fingerprint: trip.fingerprint, name: (usePlace && placeName) || trip.name, fileName: trip.name, placeName, handNamed: false, activity, planned: trip.planned, hidden: false,
    start: time(trip.start), end: time(trip.end), distanceKm: trip.distanceKm, points: trip.points, bounds: trip.bounds,
    sourceFile, addedAt: now, updatedAt: now, places: placesOf(trip.lines, trip.raw),
  };
  await store(info, trip);
  return info;
}
/** Puts back a trip from a backup as it was, with its ID and edit times. */
export async function restoreTrip(info: TripInfo, trip: Trip) {
  info.places = placesOf(trip.lines, trip.raw);
  await store(info, trip);
  if (db) await finish(db.transaction('deleted', 'readwrite'), tx => { tx.objectStore('deleted').delete(info.id); });
}
async function store(info: TripInfo, trip: Trip) {
  if (!db) {
    if (memory.has(info.fingerprint)) throw new Duplicate();
    memory.add(info.fingerprint);
    return;
  }
  await new Promise<void>((ok, no) => {
    const tx = db!.transaction(['trips', 'lines', 'points'], 'readwrite');
    let failure: Error | null = null;
    const add = tx.objectStore('trips').add(info);
    add.onerror = () => { if (add.error?.name === 'ConstraintError') failure = new Duplicate(); };
    tx.objectStore('lines').add(trip.lines, info.id);
    tx.objectStore('points').add(trip.raw, info.id);
    tx.oncomplete = () => ok();
    tx.onabort = () => no(failure ?? new Error(tx.error?.name === 'QuotaExceededError' ? 'no storage space left' : 'could not be saved'));
  });
}

export const autoName = (t: TripInfo, usePlace: boolean) => (usePlace && t.placeName) || t.fileName;
/** Saves names the app made itself. Not an edit, so the edit times stay. */
export async function saveNames(trips: TripInfo[]) {
  if (db && trips.length) await finish(db.transaction('trips', 'readwrite'), tx => { for (const t of trips) tx.objectStore('trips').put(t); });
}
export type TripEdit = Partial<Pick<TripInfo, 'name' | 'handNamed' | 'activity' | 'hidden'>>;
/** Changes a trip at once, so quick edits in a row all count, then saves it. Undone if it cannot be saved. */
export async function editTrip(trip: TripInfo, edit: TripEdit, updatedAt = Date.now()) {
  const before = { ...trip };
  Object.assign(trip, edit, { updatedAt });
  try { if (db) await finish(db.transaction('trips', 'readwrite'), tx => { tx.objectStore('trips').put(trip); }); }
  catch (e) { Object.assign(trip, before); throw e; }
}
/** Deletes trips for good. Only their IDs are kept, so a later sync can delete them elsewhere too. */
export async function deleteTrips(trips: TripInfo[]) {
  if (!db) { for (const t of trips) memory.delete(t.fingerprint); return; }
  await finish(db.transaction(['trips', 'lines', 'points', 'deleted'], 'readwrite'), tx => {
    for (const { id } of trips) {
      for (const store of ['trips', 'lines', 'points']) tx.objectStore(store).delete(id);
      tx.objectStore('deleted').put({ id, deletedAt: Date.now() });
    }
  });
}
const finish = (tx: IDBTransaction, work: (tx: IDBTransaction) => void) => new Promise<void>((ok, no) => {
  tx.oncomplete = () => ok();
  tx.onabort = () => no(new Error(tx.error?.name === 'QuotaExceededError' ? 'no storage space left' : 'could not be saved'));
  work(tx);
});

// The circles of the scrambled map. Kept for good, also when their trips are deleted, so every shared map hides the same areas
let patches: Patch[] | null = null;
export function keptPatches(): Patch[] {
  try { const saved = JSON.parse(localStorage.getItem('heatway.patches') ?? 'null'); if (Array.isArray(saved)) return saved.filter(isPatch); } catch { /* the ones in memory */ }
  return patches ?? [];
}
export function keepPatches(all: Patch[]) { patches = all; try { localStorage.setItem('heatway.patches', JSON.stringify(all)); } catch { /* lasts until the page closes */ } }
export const adoptPatches = (other: Patch[]) => { if (other.length) keepPatches(mergePatches(keptPatches(), other)); };

/** Removes everything this app has saved. */
export async function deleteEverything() {
  if (db) await finish(db.transaction(['trips', 'lines', 'points', 'deleted'], 'readwrite'), tx => { for (const s of ['trips', 'lines', 'points', 'deleted']) tx.objectStore(s).clear(); });
  for (const key of Object.keys(localStorage)) if (key.startsWith('heatway.')) localStorage.removeItem(key);
}

/** Asks the browser not to clear the trips when space runs low. */
export async function storageState(ask = false) {
  const s = navigator.storage;
  const kept = await (ask ? s?.persist?.() : s?.persisted?.())?.catch(() => false) ?? false;
  return { kept, used: (await s?.estimate?.().catch(() => null))?.usage ?? null };
}
/** Newest first, undated last. */
export const newestFirst = (a: TripInfo, b: TripInfo) =>
  (b.start ?? -Infinity) - (a.start ?? -Infinity) || b.addedAt - a.addedAt || a.name.localeCompare(b.name) || 0;
