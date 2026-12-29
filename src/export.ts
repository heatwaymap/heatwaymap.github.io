import { loadOriginal, loadPoints, type TripInfo } from './library';
import type { Pool } from './pool';
import { zipBlob, type Packed } from './zip';

/** Gives files with the same name a number, whatever their capitals, as some systems do not tell those apart. */
export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map(name => {
    const [, base, end] = /^(.*?)(\.gpx)?$/is.exec(name)!;
    let out = name;
    for (let n = 2; used.has(out.toLowerCase()); n++) out = `${base} (${n})${end ?? ''}`;
    used.add(out.toLowerCase());
    return out;
  });
}

/**
 * A zip of the imported GPX files, byte for byte, and nothing else: no names, edits, hidden marks or scrambled areas.
 * Trips saved before files were kept are written from their recorded points; `rebuilt` counts them.
 */
export async function makeExport(trips: TripInfo[], pool: Pool, progress: (done: number, of: number) => void): Promise<{ zip: Blob; files: number; rebuilt: number }> {
  const seen = new Set<string>(), wanted = trips.filter(t => !t.original || (!seen.has(t.original) && seen.add(t.original)));
  const files: { name: string; packed: Packed }[] = [];
  let next = 0, done = 0, rebuilt = 0;
  // A few at a time, so the full recordings are never all in memory
  await Promise.all(pool.workers.map(async () => {
    while (next < wanted.length) {
      const i = next++, t = wanted[i], original = t.original ? await loadOriginal(t.original) : undefined;
      if (original) files[i] = original;
      else {
        const points = await loadPoints(t.id);
        if (!points) throw new Error(`the points of ${t.name} are missing`);
        files[i] = { name: t.sourceFile, packed: await pool.run<Packed>({ type: 'pack', name: t.fileName, planned: t.planned, points }) };
        rebuilt++;
      }
      progress(++done, wanted.length);
    }
  }));
  const names = uniqueNames(files.map(f => f.name));
  return { zip: zipBlob(files.map(({ packed }, i) => ({ name: names[i], packed }))), files: files.length, rebuilt };
}
