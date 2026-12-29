import { ACTIVITIES, type TripInfo } from './library';
import { isPatch, type Patch } from './scramble';

/** Until December 2026 an export was a backup: a zip of GPX files, plus this list with what GPX cannot hold: IDs, activities, hidden trips, edit times. Those still import. */
export const BACKUP_LIST = 'heatway.json';
export type BackupTrip = TripInfo & { file: string };
export class BadBackup extends Error {}

/** The scrambled areas, so another device hides the same ones. Older backups have none. */
export function readPatches(bytes: Uint8Array): Patch[] {
  const { scrambled } = JSON.parse(new TextDecoder().decode(bytes));
  return Array.isArray(scrambled) ? scrambled.filter(isPatch).map(({ x, y, seed }) => ({ x, y, seed })) : [];
}
/** Checks every value, as the file could come from anywhere. */
export function readList(bytes: Uint8Array): BackupTrip[] {
  let data: any;
  try { data = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new BadBackup('the export is damaged'); }
  if (data?.version > 1) throw new BadBackup('made by a newer version of Heatway');
  if (data?.app !== 'Heatway' || !Array.isArray(data.trips)) throw new BadBackup('not a Heatway export');
  const text = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length < 1000;
  const number = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  return data.trips.map((t: any) => {
    const ok = t && [t.id, t.fingerprint, t.name, t.file, t.sourceFile].every(text) && [t.distanceKm, t.points, t.addedAt, t.updatedAt].every(number) &&
      [t.start, t.end].every(v => v === null || number(v)) && Array.isArray(t.bounds) && t.bounds.length === 4 && t.bounds.every(number) && Object.hasOwn(ACTIVITIES, t.activity);
    if (!ok) throw new BadBackup('the export is damaged');
    const { id, fingerprint, name, activity, start, end, distanceKm, points, bounds, sourceFile, addedAt, updatedAt, file } = t;
    const fileName = text(t.fileName) ? t.fileName : name, placeName = text(t.placeName) ? t.placeName : null;
    return { id, fingerprint, name, fileName, placeName, handNamed: !!t.handNamed, activity, planned: !!t.planned, hidden: !!t.hidden, start, end, distanceKm, points, bounds, sourceFile, addedAt, updatedAt, file };
  });
}
