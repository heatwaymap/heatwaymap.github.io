import { unzip } from 'fflate';
import { BACKUP_LIST, BadBackup, readList, readPatches, type BackupTrip } from './backup';
import { adoptPatches } from './library';
/** `saved` holds the details of a trip that comes from a Heatway backup. */
export interface Source { name: string; read: () => Promise<Uint8Array>; saved?: BackupTrip }

const bytes = async (f: File) => new Uint8Array(await f.arrayBuffer());
const isGpx = (n: string) => /\.gpx$/i.test(n) && !/(^|\/)(__MACOSX|\._)/.test(n);

/** Lists a zip, and unpacks its files one at a time, so a big one is never all in memory. */
async function openZip(data: Uint8Array) {
  const names: string[] = [];
  await new Promise<void>((ok, no) => unzip(data, { filter: e => { names.push(e.name); return false; } }, err => (err ? no(err) : ok())));
  const read = (name: string) => new Promise<Uint8Array>((ok, no) =>
    unzip(data, { filter: e => e.name === name }, (err, r) => (err ? no(new Error('damaged in the zip')) : ok(r[name]))));
  return { names, read };
}

/** Expands zips and keeps only GPX files. */
export async function gpxSources(files: File[], failed: (name: string, why: string) => void): Promise<Source[]> {
  const out: Source[] = [];
  for (const f of files) {
    if (isGpx(f.name)) out.push({ name: f.name, read: () => bytes(f) });
    else if (/\.zip$/i.test(f.name)) {
      try {
        const zip = await openZip(await bytes(f));
        if (zip.names.includes(BACKUP_LIST)) {
          const list = await zip.read(BACKUP_LIST);
          for (const saved of readList(list)) {
            if (zip.names.includes(saved.file)) out.push({ name: saved.file, read: () => zip.read(saved.file), saved });
            else failed(saved.name, 'missing from the backup');
          }
          adoptPatches(readPatches(list));
          continue;
        }
        const names = zip.names.filter(isGpx);
        if (!names.length) failed(f.name, 'no GPX files inside');
        for (const name of names) out.push({ name, read: () => zip.read(name) });
      } catch (e) { failed(f.name, e instanceof BadBackup ? e.message : 'the zip could not be opened'); }
    } else failed(f.name, 'not a GPX or zip file');
  }
  return out;
}

/** Files from a drop, looking inside dropped folders. */
export async function droppedFiles(dt: DataTransfer): Promise<File[]> {
  const entries = [...dt.items].map(i => i.webkitGetAsEntry?.()).filter(e => !!e);
  if (!entries.length) return [...dt.files];
  const out: File[] = [];
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (e.isFile) out.push(await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no)));
    else {
      const reader = (e as FileSystemDirectoryEntry).createReader();
      for (;;) { // each call returns at most 100 entries
        const batch = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
        if (!batch.length) break;
        for (const child of batch) await walk(child);
      }
    }
  };
  for (const e of entries) await walk(e);
  return out;
}

/** Files shared from another app can arrive without a proper name, so go by what is inside. */
export async function namedByContent(f: File): Promise<File> {
  if (/\.(gpx|zip)$/i.test(f.name)) return f;
  const zip = (await f.slice(0, 2).text()) === 'PK';
  return new File([f], `${f.name || 'Shared file'}.${zip ? 'zip' : 'gpx'}`);
}
