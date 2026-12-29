import './style.css';
import { makeExport } from './export';
import { droppedFiles, namedByContent } from './files';
import { STEPS } from './heat';
import { importFiles, importPlanned, type Result } from './importer';
import { ACTIVITIES, autoName, deleteEverything, deleteTrips, editTrip, keepPatches, keptPatches, loadLines, loadPoints, loadTrips, newestFirst, openLibrary, saveNames, storageState, type Activity, type TripEdit, type TripInfo } from './library';
import { DEFAULTS, focus, heat, hideSpot, lastView, onTap, PALETTES, picture, pool, redraw, saveSettings, settings, show, showSafe, type Bounds } from './map';
import { nameByPlaces } from './places';
import { sharedTrips } from './share';
import { addPatches, type Places } from './scramble';
import { detectUnits, distance, type Units } from './units';
import type { Drawable } from './worker';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
interface Props { className?: string; type?: string; checked?: boolean; maxLength?: number; ariaLabel?: string; name?: string; value?: string; title?: string; onclick?: () => void; onchange?: () => void }
const el = (tag: string, props: Props = {}, ...children: (Node | string)[]) => {
  const e = Object.assign(document.createElement(tag), props as object);
  e.append(...children);
  return e;
};
const number = (n: number) => Math.round(n).toLocaleString('en-GB');
const plural = (n: number, one: string, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;
const units = () => settings.units || detectUnits();
/** A distance that follows the switch in Settings. */
const far = (km: number) => { const e = el('span', {}, distance(km, units())); e.dataset.km = String(km); return e; };
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

let trips: TripInfo[] = [];
let saving = true;

// ---- Tabs: three on a phone; on a computer the map always shows, beside Trips or Settings
const wide = matchMedia('(min-width: 800px)');
function go(tab: string) {
  document.body.dataset.tab = tab;
  for (const b of document.querySelectorAll<HTMLButtonElement>('nav button')) b.setAttribute('aria-current', String(b.dataset.go === tab));
  if (tab === 'settings') void showStorage();
}
for (const b of document.querySelectorAll<HTMLButtonElement>('nav button')) b.onclick = () => go(b.dataset.go!);
const fitTab = () => { const tab = document.body.dataset.tab!; if (wide.matches && tab === 'map') go('trips'); };
wide.onchange = fitTab;
async function showOnMap(bounds: Bounds[]) { if (!wide.matches) go('map'); await show(bounds); }

// ---- Trip rows, shared by the list and the tapped road
const details = (t: TripInfo, date: Intl.DateTimeFormat) =>
  [t.start === null ? 'Undated' : date.format(t.start), ...(t.planned ? ['Planned'] : []), ...(t.hidden ? ['Hidden'] : [])].join(' · ');
const label = (t: TripInfo, date: Intl.DateTimeFormat) => [el('div', {}, el('b', {}, t.name), el('span', {}, details(t, date))), far(t.distanceKm)];

// ---- Panel over the map: a tapped road (M3) or one trip (T2-T4)
const panel = $('panel');
const fullDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const moment = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const duration = (ms: number) => { const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
function closePanel() { panel.hidden = true; hideSpot(); void focus(null); if (sharing) { sharing = null; void showView(); } }
function fill(heading: string, back: (() => void) | null, ...body: Node[]) {
  panel.replaceChildren(el('header', {}, ...(back ? [el('button', { onclick: back }, 'Back')] : []), el('h2', {}, heading), el('button', { onclick: closePanel }, 'Close')), ...body);
  panel.classList.toggle('share', !!sharing); panel.hidden = false; panel.scrollTop = 0;
}
// ---- The scrambled map: the privacy view, and what a shared map would show
interface Choice { heat?: boolean }
let sharing: Choice | null = null;
let latestView = 0, scrambled = 0; // how many places are hidden on the map in view
/** Works out the places and areas that are still missing, then shows the map that fits: scrambled or real. */
async function showView() {
  const mine = ++latestView, choice = sharing ?? (settings.privacy ? {} : null);
  $('privacyNote').hidden = !settings.privacy || !trips.length;
  if (!choice) { delete document.body.dataset.safe; await showSafe(null); return; }
  document.body.dataset.safe = choice.heat ? 'heat' : 'flat';
  if (settings.privacy && !sharing) await showSafe(null); // nothing real stays on screen meanwhile
  const missing = trips.filter(t => !t.places);
  for (let i = 0; i < missing.length; i += 20) {
    const some = missing.slice(i, i + 20);
    await Promise.all(some.map(async t => {
      const [[lines], points] = await Promise.all([loadLines([t.id]), loadPoints(t.id)]);
      t.places = await pool.run<Places>({ type: 'places', lines, points });
    }));
    await saveNames(some); // keeps the places without counting as an edit
  }
  if (mine !== latestView) return;
  const patches = addPatches(keptPatches(), trips.map(t => ({ day: t.start && Math.floor(t.start / 86400000), places: t.places! })));
  keepPatches(patches);
  scrambled = await showSafe({ patches, trips: sharedTrips(trips).map(t => t.id), heat: !!choice.heat });
}
async function repaint() { await redraw(); if (sharing || settings.privacy) await showView(); }

/** Asks before heat goes on a map for others. It is off again for every new map. */
function askHeat(): Promise<boolean> {
  const box = $<HTMLDialogElement>('heatWarning'), tick = $<HTMLInputElement>('heatUnderstood'), yes = $<HTMLButtonElement>('heatYes');
  tick.checked = false; yes.disabled = true;
  tick.onchange = () => { yes.disabled = !tick.checked; };
  box.showModal();
  return new Promise(done => {
    box.onclose = () => done(box.returnValue === 'yes');
    $('heatNo').onclick = () => box.close('no');
    yes.onclick = () => box.close('yes');
    box.returnValue = 'no';
  });
}
async function openShare() {
  const choice: Choice = {};
  const count = el('p', {}), info = el('p', {});
  count.setAttribute('role', 'status'); info.setAttribute('role', 'status');
  const heatBox = el('input', { type: 'checkbox', onchange: async () => {
    if (heatBox.checked) { heatBox.checked = false; heatBox.checked = await askHeat(); }
    choice.heat = heatBox.checked; void update();
  } }) as HTMLInputElement;
  const save = el('button', { className: 'primary', onclick: () => void savePicture() }, 'Save picture') as HTMLButtonElement;
  let turn = 0;
  const update = async () => {
    const mine = ++turn, n = sharedTrips(trips).length;
    save.disabled = true; count.textContent = 'Scrambling…'; info.textContent = '';
    try {
      await showView();
      if (mine !== turn) return;
      count.textContent = `${plural(n, 'trip')} on this map. ${scrambled ? `${plural(scrambled, 'place')} you visit often ${scrambled === 1 ? 'is' : 'are'} scrambled.` : 'No place is scrambled: you have not been anywhere on 3 different days. Every start and end shows, also your home.'}`; save.disabled = !n;
    } catch (e) { if (mine === turn) count.textContent = `The map could not be scrambled: ${(e as Error).message}.`; }
  };
  const savePicture = async () => {
    const mine = turn;
    save.disabled = true; info.textContent = 'Making the picture…';
    try {
      const file = await picture();
      if (mine !== turn || sharing !== choice) return;
      const a = el('a') as HTMLAnchorElement;
      a.href = URL.createObjectURL(file); a.download = 'heatway-map.png'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      info.textContent = 'Saved. Look at it once more before you send it: a picture cannot be taken back.';
    } catch (e) { info.textContent = `The picture was not made: ${(e as Error).message}.`; }
    finally { if (mine === turn) save.disabled = false; } // otherwise a new choice is still being scrambled
  };
  if (!wide.matches) go('map');
  sharing = choice;
  fill('Share a map', null,
    el('p', {}, 'The map now shows what others will see. The area around places you visit often is scrambled. Other starts and ends show as they are. The picture shows the map as you see it.'),
    el('label', { className: 'tick' }, heatBox, 'Show how often you used each road'),
    count, el('div', { className: 'actions' }, save), info);
  await update();
}

function openRoad(ids: string[]) {
  const here = trips.filter(t => ids.includes(t.id) && !t.hidden);
  if (!here.length) return closePanel();
  void focus(null);
  fill(`${plural(here.length, 'trip')} passed here`, null, el('ul', { className: 'rows' }, ...here.map(t => el('li', {}, el('button', { onclick: () => void openDetail(t.id, ids) }, ...label(t, fullDay))))));
}
async function openDetail(id: string, road?: string[]) {
  const t = trips.find(x => x.id === id);
  if (!t) return;
  if (sharing) closePanel();
  if (!road) hideSpot();
  const name = el('input', { type: 'text', value: t.name, maxLength: 200, onchange: () => { const v = name.value.trim(); const auto = autoName(t, settings.placeNames); void edit(id, v ? { name: v, handNamed: v !== auto } : { name: auto, handNamed: false }); if (!v) name.value = auto; } }) as HTMLInputElement;
  const activity = el('select', { onchange: () => void edit(id, { activity: activity.value as Activity }) }, ...Object.entries(ACTIVITIES).map(([value, text]) => el('option', { value }, text))) as HTMLSelectElement;
  activity.value = t.activity;
  const shown = el('input', { type: 'checkbox', checked: !t.hidden, onchange: () => void edit(id, { hidden: !shown.checked }) }) as HTMLInputElement;
  const facts: [string, string | Node][] = [['Start', t.start === null ? 'Undated' : moment.format(t.start)], ['Distance', far(t.distanceKm)],
    ['Duration', t.start === null || t.end === null ? 'Unknown' : duration(t.end - t.start)], ['Source file', t.sourceFile], ...(t.fileName !== t.name && t.fileName !== t.sourceFile.replace(/\.gpx$/i, '') ? [['Name in file', t.fileName] as [string, string]] : [])];
  const remove = el('div', { className: 'remove' });
  const ask = () => remove.replaceChildren(...confirmDelete([t], () => remove.replaceChildren(el('button', { onclick: ask }, 'Delete trip'))));
  remove.append(el('button', { onclick: ask }, 'Delete trip'));
  fill('Trip', road ? () => openRoad(road) : null,
    el('label', {}, 'Name', name), el('label', {}, 'Trip type', activity),
    el('dl', {}, ...facts.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
    el('label', { className: 'tick' }, shown, 'Show in the heatmap'), remove);
  void focus(id);
  await showOnMap([t.bounds]);
}
async function edit(id: string, change: TripEdit) {
  const trip = trips.find(t => t.id === id);
  if (!trip) return;
  try {
    await editTrip(trip, change);
    if (change.hidden !== undefined) { await pool.all({ type: 'hide', trip: id, hidden: change.hidden }); await repaint(); }
    showTrips();
  } catch (e) { showTrips(); $('status').textContent = `The change was not saved: ${(e as Error).message}.`; }
}
/** Asks first, as deleting cannot be undone (T4). */
function confirmDelete(chosen: TripInfo[], cancel: () => void): Node[] {
  const go = async () => {
    const ids = chosen.map(t => t.id);
    try {
      await deleteTrips(chosen);
      trips = trips.filter(t => !ids.includes(t.id));
      selected = null;
      closePanel();
      await pool.all({ type: 'remove', trips: ids });
      heat.empty = !trips.length;
      await repaint();
      showTrips();
    } catch (e) { cancel(); showTrips(); $('status').textContent = `Nothing was deleted: ${(e as Error).message}.`; }
  };
  return [el('p', {}, chosen.length === 1 ? 'Delete this trip for good?' : `Delete these ${number(chosen.length)} trips for good?`),
    el('div', { className: 'actions' }, el('button', { className: 'danger', onclick: () => void go() }, 'Delete'), el('button', { onclick: cancel }, 'Cancel'))];
}
void onTap(ids => { if (ids) openRoad(ids); else closePanel(); });

// ---- Choosing several trips to delete
let selected: Set<string> | null = null;
function showTools() {
  const box = $('tools');
  if (!selected) return box.replaceChildren(el('div', { className: 'actions' }, el('button', { onclick: () => { selected = new Set(); showTrips(); } }, 'Select trips')));
  const chosen = trips.filter(t => selected!.has(t.id)), done = () => { selected = null; showTrips(); };
  const remove = el('button', { className: 'danger', onclick: () => box.replaceChildren(...confirmDelete(chosen, showTools)) }, `Delete ${number(chosen.length)}`) as HTMLButtonElement;
  remove.disabled = !chosen.length;
  const all = chosen.length === trips.length;
  box.replaceChildren(el('div', { className: 'actions' }, remove, el('button', { onclick: () => { selected = new Set(all ? [] : trips.map(t => t.id)); showTrips(); } }, all ? 'Select none' : 'Select all'), el('button', { onclick: done }, 'Cancel')));
}
function row(t: TripInfo) {
  if (!selected) return el('li', { className: t.hidden ? 'off' : '' }, el('button', { onclick: () => void openDetail(t.id) }, ...label(t, day)));
  const box = el('input', { type: 'checkbox', checked: selected.has(t.id), onchange: () => { if (box.checked) selected!.add(t.id); else selected!.delete(t.id); showTools(); } }) as HTMLInputElement;
  return el('li', {}, el('label', { className: 'pick' }, box, ...label(t, day)));
}

// ---- Trip list (T1)
function showTrips() {
  trips.sort(newestFirst);
  const groups = new Map<string, TripInfo[]>();
  for (const t of trips) {
    const key = t.start === null ? 'Undated' : String(new Date(t.start).getFullYear());
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  $('list').replaceChildren(...[...groups].map(([heading, rows]) => el('div', { className: 'group' },
    el('h2', {}, heading, el('small', {}, `${plural(rows.length, 'trip')} · `, far(rows.reduce((s, t) => s + t.distanceKm, 0)))),
    el('ul', { className: 'rows' }, ...rows.map(row)))));
  showTools();
  $('tripCount').replaceChildren(`${plural(trips.length, 'trip')} · `, far(trips.reduce((s, t) => s + t.distanceKm, 0)));
  $('status').textContent = trips.length ? '' : 'You can also drop them anywhere on this page.';
  $('others').hidden = $('tripBox').hidden = !trips.length;
  $('legend').hidden = !trips.length;
  fitExport();
  $('empty').hidden = !!trips.length;
}

// ---- Import
const draw = (trips: Drawable[]) => pool.all({ type: 'add', trips });
const activity = () => $<HTMLSelectElement>('activity').value as Activity;
for (const [value, label] of Object.entries(ACTIVITIES)) $('activity').append(el('option', { value }, label));
try { $<HTMLSelectElement>('activity').value = localStorage.getItem('heatway.activity') ?? 'motorcycle'; } catch { /* keeps the first */ }
$('activity').onchange = () => { try { localStorage.setItem('heatway.activity', activity()); } catch { /* a convenience only */ } };

let busy = true; // until the library has loaded
const fitExport = () => { $<HTMLButtonElement>('export').disabled = busy || !trips.length || !saving; };
const setBusy = (on: boolean) => { busy = on; fitExport(); for (const id of ['import', 'importEmpty']) $<HTMLButtonElement>(id).disabled = on; $('progress').hidden = !on; };
async function run(work: (progress: (done: number, of: number) => void) => Promise<Result>) {
  if (busy) return;
  if (!wide.matches) go('trips');
  selected = null; closePanel();
  setBusy(true);
  const bar = $<HTMLProgressElement>('progress');
  bar.removeAttribute('value'); $('summary').hidden = true; $('empty').hidden = true;
  $('status').textContent = 'Opening files…';
  try {
    const first = !trips.length;
    const result = await work((done, of) => { bar.value = done / of; $('status').textContent = `Reading ${done} of ${plural(of, 'file')}…`; });
    trips.push(...result.added);
    if (result.updated.length && !result.added.length) await repaint();
    if (result.added.length) {
      heat.empty = false;
      await repaint();
      if (first) await show(trips.map(t => t.bounds));
      if (first && saving) void storageState(true);
    }
    showTrips();
    showSummary(result, first);
  } catch (e) {
    showTrips();
    $('status').textContent = `The import stopped: ${(e as Error).message}.`;
  } finally { setBusy(false); }
}
const start = (files: File[]) => { if (files.length) void run(progress => importFiles(files, trips, activity(), progress, draw)); };

function showSummary(r: Result, first: boolean) {
  const box = $('summary');
  const close = () => { box.hidden = true; };
  const names = (count: string, items: string[], ...more: Node[]) => items.length ? [el('details', {}, el('summary', {}, count), el('ul', {}, ...items.map(i => el('li', {}, i)))), ...more] : [];
  const see = el('button', { className: 'primary', onclick: () => { close(); closePanel(); void showOnMap((first ? trips : r.added).map(t => t.bounds)); } }, 'See them on the map');
  box.replaceChildren(
    el('h2', {}, `${plural(r.added.length, 'trip')} added`),
    ...names(`${plural(r.updated.length, 'trip')} updated from an export`, r.updated),
    ...names(`${plural(r.duplicates.length, 'exact copy', 'exact copies')} skipped`, r.duplicates),
    ...names(`${plural(r.planned.length, 'planned route')} skipped`, r.planned.map(p => p.trip.name === p.file.replace(/\.gpx$/i, '') ? p.file : `${p.trip.name} (${p.file})`),
      el('button', { onclick: () => void run(() => importPlanned(r.planned, trips, activity(), draw)) }, 'Import anyway')),
    ...names(`${plural(r.failed.length, 'file')} failed`, r.failed),
    el('div', { className: 'actions' }, ...(r.added.length ? [see] : []), el('button', { onclick: close }, 'Close')));
  box.hidden = false;
}

$('share').onclick = () => void openShare();
$('import').onclick = $('importEmpty').onclick = () => $('file').click();
$<HTMLInputElement>('file').onchange = e => { const i = e.target as HTMLInputElement; start([...i.files!]); i.value = ''; };
let depth = 0;
const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', e => { if (hasFiles(e)) { e.preventDefault(); depth++; $('drop').hidden = busy; } });
addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('drop').hidden = true; } });
addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', async e => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; $('drop').hidden = true; start(await droppedFiles(e.dataTransfer!)); });

// ---- Settings and legend
async function showStorage() {
  const { kept, used } = await storageState();
  const last = lastExport(), added = trips.filter(t => t.addedAt > last).length;
  const size = used === null ? '' : `Heatway uses ${used < 1e6 ? 'less than 1' : number(used / 1e6)} MB. `;
  $('storage').textContent = !saving ? 'This browser does not let Heatway save trips, so they last until you close the page. A private window can cause this.'
    : size + (kept ? 'The browser will not clear your trips on its own.' : 'The browser may clear your trips if the device runs very low on space, so export them now and then.')
    + (!trips.length ? '' : !last ? ' You have not exported them on this device yet.' : ` Last export: ${moment.format(last)}. ${added ? `${plural(added, 'trip')} added since.` : 'No trips added since.'}`);
}
// ---- Export (D2): the imported GPX files in one zip, unchanged and with nothing added
const lastExport = () => { try { return Number(localStorage.getItem('heatway.backup')) || 0; } catch { return 0; } };
async function exportTrips() {
  if (busy) return;
  setBusy(true);
  const bar = $<HTMLProgressElement>('progress');
  bar.removeAttribute('value');
  try {
    const started = Date.now();
    const { zip, files, rebuilt } = await makeExport(trips, pool, (done, of) => { bar.value = done / of; $('status').textContent = `Packing ${done} of ${plural(of, 'file')}…`; });
    const a = el('a') as HTMLAnchorElement;
    a.href = URL.createObjectURL(zip);
    a.download = `heatway-trips-${new Date().toLocaleDateString('sv')}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    try { localStorage.setItem('heatway.backup', String(started)); } catch { /* only for the date in Settings */ }
    $('status').textContent = !rebuilt ? `Exported ${plural(files, 'GPX file')} in one zip, exactly as you imported ${files === 1 ? 'it' : 'them'}. Names and other edits are not included.`
      : `Exported ${plural(files, 'GPX file')} in one zip. ${rebuilt === 1 ? 'One was' : `${number(rebuilt)} were`} rebuilt from saved points, because Heatway did not keep imported files before. Import your GPX files once more and later exports will be exact copies.`;
  } catch (e) { $('status').textContent = `Nothing was exported: ${(e as Error).message}.`; }
  finally { setBusy(false); }
}
$('export').onclick = () => void exportTrips();
function showWipe() {
  $('wipe').replaceChildren(el('button', { onclick: () => $('wipe').replaceChildren(el('p', {}, 'Delete every trip and setting from this device for good?'),
    el('div', { className: 'actions' }, el('button', { className: 'danger', onclick: () => void wipe() }, 'Delete everything'), el('button', { onclick: showWipe }, 'Cancel'))) }, 'Delete all data'));
}
async function wipe() {
  if (busy) return;
  try { await deleteEverything(); location.reload(); } catch (e) { showWipe(); $('storage').textContent = `Nothing was deleted: ${(e as Error).message}.`; }
}
showWipe();

const ramp = (colours: string[]) => el('span', { className: 'ramp' }, ...colours.map(c => { const i = el('i'); i.style.background = c; return i; }));
for (const name of Object.keys(PALETTES))
  $('palettes').append(el('label', {}, el('input', { type: 'radio', name: 'palette', value: name, onchange: () => { settings.palette = name; changed(); } }), name, ramp(PALETTES[name])));
function showSettings() {
  $<HTMLInputElement>('snap').checked = settings.snap;
  $<HTMLInputElement>('placeNames').checked = settings.placeNames;
  $<HTMLInputElement>('privacy').checked = settings.privacy;
  for (const i of document.querySelectorAll<HTMLInputElement>('input[name=units]')) i.checked = i.value === units();
  for (const i of document.querySelectorAll<HTMLInputElement>('input[name=palette]')) i.checked = i.value === settings.palette;
  $<HTMLInputElement>('line').value = String(settings.linePx); $('lineOut').textContent = `${settings.linePx} px`;
  $<HTMLInputElement>('ground').value = String(settings.groundM); $('groundOut').textContent = `${settings.groundM} m`;
  $('legend').replaceChildren(el('b', {}, 'Trips per place'), el('div', {}, ...STEPS.map((from, i) => {
    const next = STEPS[i + 1], swatch = el('i');
    swatch.style.background = PALETTES[settings.palette][i];
    return el('span', {}, swatch, next === undefined ? `${from}+` : next - 1 > from ? `${from}–${next - 1}` : `${from}`);
  })), el('small', {}, 'Tap a road to see its trips'));
}
async function setPrivacy(on: boolean) {
  settings.privacy = on; saveSettings(); showSettings();
  $('privacyInfo').textContent = on ? 'Scrambling…' : '';
  try { await showView(); $('privacyInfo').textContent = ''; } catch (e) { $('privacyInfo').textContent = `The map could not be scrambled, so your trips are not shown: ${(e as Error).message}.`; }
}
$<HTMLInputElement>('privacy').onchange = e => void setPrivacy((e.target as HTMLInputElement).checked);
$('privacyOff').onclick = () => void setPrivacy(false);
const changed = () => { showSettings(); saveSettings(); void repaint(); };
for (const [id, key] of [['line', 'linePx'], ['ground', 'groundM']] as const) {
  $<HTMLInputElement>(id).oninput = e => { settings[key] = Number((e.target as HTMLInputElement).value); showSettings(); };
  $(id).onchange = changed;
}
$<HTMLInputElement>('snap').onchange = e => { settings.snap = (e.target as HTMLInputElement).checked; changed(); };
for (const i of document.querySelectorAll<HTMLInputElement>('input[name=units]')) i.onchange = () => {
  settings.units = i.value as Units; saveSettings();
  for (const e of document.querySelectorAll<HTMLElement>('[data-km]')) e.textContent = distance(Number(e.dataset.km), units());
};
$<HTMLInputElement>('placeNames').onchange = async e => {
  settings.placeNames = (e.target as HTMLInputElement).checked;
  saveSettings();
  await renameAll();
};
/** Brings the names the app made in line with the setting. */
async function renameAll() {
  const changed = trips.filter(t => !t.handNamed && t.name !== autoName(t, settings.placeNames));
  for (const t of changed) t.name = autoName(t, settings.placeNames);
  await saveNames(changed);
  showTrips();
}
$('reset').onclick = () => { Object.assign(settings, DEFAULTS, { placeNames: settings.placeNames, privacy: settings.privacy, units: settings.units }); changed(); };

// ---- Start
showSettings(); go('map'); fitTab(); setBusy(true);
$('status').textContent = 'Loading your trips…';
(async () => {
  try {
    saving = await openLibrary();
    trips = await loadTrips();
    showTrips();
    if (trips.length) {
      $('status').textContent = `Drawing ${plural(trips.length, 'trip')}…`;
      for (let i = 0; i < trips.length; i += 50) {
        const some = trips.slice(i, i + 50), lines = await loadLines(some.map(t => t.id));
        await draw(some.map((t, k) => ({ id: t.id, hidden: t.hidden, lines: lines[k] })));
        // Trips saved before place names existed. One renamed by hand differs from its file's name and was edited.
        const old = some.filter(t => t.fileName === undefined);
        old.forEach(t => Object.assign(t, { fileName: t.name, placeName: nameByPlaces(lines[some.indexOf(t)]), handNamed: t.updatedAt > t.addedAt && t.name !== t.sourceFile.replace(/\.gpx$/i, '') }));
        for (const t of old) if (!t.handNamed) t.name = autoName(t, settings.placeNames);
        await saveNames(old);
      }
      heat.empty = false;
      await repaint();
      if (!lastView) await show(trips.map(t => t.bounds));
    }
    showTrips();
    if (!saving) $('status').textContent = 'This browser does not let Heatway save trips, so they last until you close the page.';
  } catch (e) { $('status').textContent = `Your trips could not be loaded: ${(e as Error).message}. Reload the page to try again.`; }
  finally { setBusy(false); document.body.dataset.ready = 'true'; }
  await takeShared().catch(() => {});
})();

// ---- Installed app: only when served from the web, not when opened as a file
if (location.protocol.startsWith('http')) {
  document.head.append(Object.assign(document.createElement('link'), { rel: 'manifest', href: './manifest.webmanifest' }), Object.assign(document.createElement('link'), { rel: 'icon', href: './icon-192.png' }));
  void navigator.serviceWorker?.register('./sw.js').catch(() => {});
}
/** Imports files another app shared, which the service worker has put aside (I2). */
async function takeShared() {
  if (!new URLSearchParams(location.search).has('shared')) return;
  history.replaceState(null, '', './');
  const cache = await caches.open('heatway-shared'), files: File[] = [];
  for (const key of await cache.keys()) {
    const r = (await cache.match(key))!;
    files.push(await namedByContent(new File([await r.blob()], decodeURIComponent(r.headers.get('x-name') ?? ''))));
    await cache.delete(key);
  }
  start(files);
}
