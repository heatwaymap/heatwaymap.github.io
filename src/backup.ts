import { deflateSync } from 'fflate';
import { ACTIVITIES, keptPatches, loadPoints, type TripInfo } from './library';
import type { Pool } from './pool';
import { isPatch, type Patch } from './scramble';
import { crc32, zipBlob, type Packed } from './zip';

/** A backup is a zip of GPX files, plus this list with what GPX cannot hold: IDs, activities, hidden trips, edit times. */
export const BACKUP_LIST = 'heatway.json';
export type BackupTrip = TripInfo & { file: string };
export class BadBackup extends Error {}

const day = (ms: number | null) => (ms === null ? 'Undated' : new Date(ms).toISOString().slice(0, 10));

export async function makeBackup(trips: TripInfo[], pool: Pool, progress: (done: number, of: number) => void): Promise<Blob> {
  const list: BackupTrip[] = trips.map(({ places: _, ...t }) => ({ ...t, file: `trips/${day(t.start)} ${t.name.replace(/[^\p{L}\p{N} ._()-]+/gu, '-').slice(0, 80)} ${t.id.slice(0, 8)}.gpx` }));
  const files: { name: string; packed: Packed }[] = [];
  let next = 0, done = 0;
  // A few at a time, so the full recordings are never all in memory
  await Promise.all(pool.workers.map(async () => {
    while (next < list.length) {
      const i = next++, t = list[i], points = await loadPoints(t.id);
      if (!points) throw new Error(`the points of ${t.name} are missing`);
      files[i] = { name: t.file, packed: await pool.run<Packed>({ type: 'pack', name: t.name, planned: t.planned, points }) };
      progress(++done, list.length);
    }
  }));
  const text = new TextEncoder().encode(JSON.stringify({ app: 'Heatway', version: 1, savedAt: new Date().toISOString(), scrambled: keptPatches(), trips: list }, null, 1));
  return zipBlob([{ name: BACKUP_LIST, packed: { bytes: deflateSync(text), size: text.length, crc: crc32(text) } }, ...files]);
}

/** The scrambled areas, so another device hides the same ones. Older backups have none. */
export function readPatches(bytes: Uint8Array): Patch[] {
  const { scrambled } = JSON.parse(new TextDecoder().decode(bytes));
  return Array.isArray(scrambled) ? scrambled.filter(isPatch).map(({ x, y, seed }) => ({ x, y, seed })) : [];
}
/** Checks every value, as the file could come from anywhere. */
export function readList(bytes: Uint8Array): BackupTrip[] {
  let data: any;
  try { data = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new BadBackup('the backup is damaged'); }
  if (data?.version > 1) throw new BadBackup('made by a newer version of Heatway');
  if (data?.app !== 'Heatway' || !Array.isArray(data.trips)) throw new BadBackup('not a Heatway backup');
  const text = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length < 1000;
  const number = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  return data.trips.map((t: any) => {
    const ok = t && [t.id, t.fingerprint, t.name, t.file, t.sourceFile].every(text) && [t.distanceKm, t.points, t.addedAt, t.updatedAt].every(number) &&
      [t.start, t.end].every(v => v === null || number(v)) && Array.isArray(t.bounds) && t.bounds.length === 4 && t.bounds.every(number) && Object.hasOwn(ACTIVITIES, t.activity);
    if (!ok) throw new BadBackup('the backup is damaged');
    const { id, fingerprint, name, activity, start, end, distanceKm, points, bounds, sourceFile, addedAt, updatedAt, file } = t;
    const fileName = text(t.fileName) ? t.fileName : name, placeName = text(t.placeName) ? t.placeName : null;
    return { id, fingerprint, name, fileName, placeName, handNamed: !!t.handNamed, activity, planned: !!t.planned, hidden: !!t.hidden, start, end, distanceKm, points, bounds, sourceFile, addedAt, updatedAt, file };
  });
}
