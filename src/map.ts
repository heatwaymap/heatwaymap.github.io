import * as maplibregl from 'maplibre-gl';
import mapWorkerCode from 'maplibre-gl/dist/maplibre-gl-worker.mjs?raw';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MAX_TILE_ZOOM, TILE, type HeatStyle } from './heat';
import { Pool } from './pool';
import type { Hit, RoadTile } from './worker';
import { toLat, toLon, toX, toY, WORLD } from './trip';

const BASE_MAP = 'https://tiles.openfreemap.org/styles/positron';
export const PALETTES: Record<string, string[]> = {
  Amber: ['#ffab66', '#fb8440', '#ec5a2f', '#cb3434', '#96204a', '#570f45'],
  Green: ['#7fd08a', '#4fb46a', '#2a9653', '#147742', '#0a5833', '#043a22'],
  Ocean: ['#74c7ec', '#43a7dd', '#2184c6', '#1463a5', '#0f447c', '#0a274d'],
};
/** Stands out from each palette. */
const FOCUS: Record<string, string> = { Amber: '#1558d6', Green: '#c2255c', Ocean: '#d9480f' };
export const DEFAULTS = { palette: 'Amber', linePx: 4, groundM: 15, snap: true, placeNames: true };
const read = (key: string) => { try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; } };
const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* a convenience only */ } };
export const settings = { ...DEFAULTS, ...read('heatway.look') };
if (!PALETTES[settings.palette]) settings.palette = DEFAULTS.palette;
export const saveSettings = () => write('heatway.look', settings);
export const pool = new Pool();
/** Set once there are trips to draw. */
export const heat = { empty: true };
const style = (): HeatStyle => ({ linePx: settings.linePx, groundM: settings.groundM, colours: PALETTES[settings.palette] });

// ---- Road data: the base map's own tiles, downloaded once and shared by the map and the snapping
const SNAP_FROM_ZOOM = 13; // below this, 15 m is less than the width of a line
let roadUrl = '', roadZoom = 14;
const roadTiles = new Map<string, Promise<Uint8Array>>();
function roadTile(z: number, x: number, y: number): Promise<Uint8Array> {
  const key = `${z}/${x}/${y}`;
  let tile = roadTiles.get(key);
  if (!tile) {
    if (!roadUrl) return Promise.reject(new Error('no road data'));
    tile = fetch(roadUrl.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`)).then(async r => {
      if (r.status === 204 || r.status === 404) return new Uint8Array();
      if (!r.ok) throw new Error(`road tile ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    });
    roadTiles.set(key, tile);
    tile.catch(() => roadTiles.delete(key));
    if (roadTiles.size > 300) roadTiles.delete(roadTiles.keys().next().value!);
  }
  return tile;
}
maplibregl.addProtocol('basemap', async request => {
  const [z, x, y] = request.url.split('/').slice(-3).map(Number);
  return { data: (await roadTile(z, x, y)).slice().buffer }; // a copy: the map hands its buffer to a worker
});

// ---- Map
maplibregl.setWorkerUrl(URL.createObjectURL(new Blob([mapWorkerCode], { type: 'text/javascript' })));
const scale = devicePixelRatio > 1 ? 2 : 1;
/** The roads to snap to in a tile, or nothing when snapping is off, zoomed out or has no road data. */
async function roadsFor(z: number, x: number, y: number): Promise<RoadTile | undefined> {
  if (!settings.snap || heat.empty || z < SNAP_FROM_ZOOM) return;
  const up = Math.max(0, z - roadZoom), [rz, rx, ry] = [z - up, x >> up, y >> up];
  const bytes = await roadTile(rz, rx, ry).catch(() => null);
  if (bytes?.length) return { z: rz, x: rx, y: ry, bytes };
}
let focused: string | null = null;
for (const kind of ['heat', 'focus']) maplibregl.addProtocol(kind, async (request, abort) => {
  const [z, x, y] = request.url.split('/').slice(-3).map(Number);
  const look = kind === 'heat' ? style() : { ...style(), colours: [FOCUS[settings.palette]] };
  const only = kind === 'heat' ? undefined : focused ?? 'none';
  const image = await pool.run<ImageBitmap | null>({ type: 'tile', z, x, y, scale, style: look, roads: await roadsFor(z, x, y), only }, abort.signal);
  return { data: image ?? await createImageBitmap(new ImageData(1, 1)) };
});

let version = 0;
const tiles = (kind = 'heat') => [`${kind}://${version}/{z}/{x}/{y}`];
async function loadBaseMap(): Promise<any> {
  try {
    const r = await fetch(BASE_MAP);
    if (!r.ok) throw new Error(String(r.status));
    const base = await r.json();
    const source = Object.values<any>(base.sources).find(v => v.type === 'vector' && v.url);
    if (source) {
      const info = await (await fetch(source.url)).json();
      roadUrl = info.tiles[0]; roadZoom = info.maxzoom;
      delete source.url;
      Object.assign(source, { tiles: ['basemap://{z}/{x}/{y}'], minzoom: info.minzoom, maxzoom: info.maxzoom, bounds: info.bounds, attribution: info.attribution });
    }
    return base;
  } catch {
    document.getElementById('noBaseMap')!.hidden = false;
    return { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#f2f2f0' } }] };
  }
}
type View = { center: [number, number]; zoom: number };
const saved = read('heatway.view') as View | null;
/** The view from last time, if there is one (M4). */
export const lastView: View | null = saved && Array.isArray(saved.center) && saved.center.every(Number.isFinite) && Number.isFinite(saved.zoom) ? saved : null;
const HEAT_OPACITY = 0.85;
export const mapReady = loadBaseMap().then(base => {
  base.sources.heat = { type: 'raster', tiles: tiles(), tileSize: TILE, maxzoom: MAX_TILE_ZOOM };
  base.sources.focus = { ...base.sources.heat, tiles: tiles('focus') };
  const layer = { id: 'heat', type: 'raster', source: 'heat', paint: { 'raster-fade-duration': 0, 'raster-opacity': HEAT_OPACITY } };
  const focus = { id: 'focus', type: 'raster', source: 'focus', layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 0 } };
  const firstLabel = base.layers.findIndex((l: any) => l.type === 'symbol');
  base.layers.splice(firstLabel < 0 ? base.layers.length : firstLabel, 0, layer, focus); // below place names
  const map = new maplibregl.Map({ container: 'map', style: base, ...(lastView ?? { center: [8, 48] as [number, number], zoom: 3.5 }), maxZoom: 19, dragRotate: false, pitchWithRotate: false, touchPitch: false });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
  // On a phone the credits fold into an (i) button after a few seconds or on the first touch. OpenStreetMap allows this
  if (matchMedia('(max-width: 799px), (pointer: coarse) and (max-height: 500px)').matches) {
    const fold = () => { const c = map.getContainer().querySelector('.maplibregl-ctrl-attrib'); c?.classList.remove('maplibregl-compact-show'); c?.removeAttribute('open'); };
    map.once('load', () => setTimeout(fold, 5000));
  }
  map.on('moveend', () => { if (!heat.empty) { const c = map.getCenter(); write('heatway.view', { center: [c.lng, c.lat], zoom: map.getZoom() }); } });
  Object.assign(window, { heatwayMap: map }); // for tests
  return map;
});
export async function redraw() {
  version++;
  const map = await loaded();
  for (const kind of ['heat', 'focus']) (map.getSource(kind) as maplibregl.RasterTileSource).setTiles(tiles(kind));
}
async function loaded() {
  const map = await mapReady;
  if (!map.getSource('heat')) await map.once('load');
  return map;
}
/** Highlights one trip and fades the rest of the heat, or goes back to plain heat (T2). */
export async function focus(id: string | null) {
  if (id === focused) return;
  focused = id;
  const map = await loaded();
  if (id !== focused) return; // another trip was opened meanwhile
  map.setPaintProperty('heat', 'raster-opacity', id ? 0.3 : HEAT_OPACITY);
  map.setLayoutProperty('focus', 'visibility', id ? 'visible' : 'none');
  if (id) { version++; (map.getSource('focus') as maplibregl.RasterTileSource).setTiles(tiles('focus')); }
}

/** Calls back with the trips at each tapped place, or null for a tap away from every line (M3). */
export async function onTap(tapped: (ids: string[] | null) => void) {
  const map = await mapReady;
  let latest = 0;
  map.on('click', async e => {
    if (heat.empty) return;
    const mine = ++latest, zoom = map.getZoom(), z = Math.max(0, Math.min(MAX_TILE_ZOOM, Math.round(zoom)));
    const { lng, lat } = e.lngLat.wrap(), x = toX(lng), y = toY(lat), span = WORLD / 2 ** z;
    const reach = (matchMedia('(pointer: coarse)').matches ? 14 : 7) * WORLD / (TILE * 2 ** zoom);
    const hit = await pool.run<Hit | null>({ type: 'hit', x, y, z, reach, style: style(), roads: await roadsFor(z, Math.floor(x / span), Math.floor(y / span)) });
    if (mine !== latest) return;
    if (hit) spot.setLngLat([toLon(hit.x), toLat(hit.y)]).addTo(map);
    tapped(hit?.ids ?? null);
  });
}
const spot = new maplibregl.Marker({ element: Object.assign(document.createElement('div'), { id: 'spot' }) });
export const hideSpot = () => spot.remove();

export type Bounds = [number, number, number, number];
export async function show(bounds: Bounds[]) {
  const map = await mapReady;
  const all = bounds.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
  map.resize();
  // Keep clear of the trip panel: at the bottom on a phone, on the left on a computer
  const { clientWidth: w, clientHeight: h } = map.getContainer(), panel = document.getElementById('panel')!;
  const side = panel.offsetWidth > 0 && panel.offsetWidth < w - 40;
  map.fitBounds(all, { padding: { top: 60, bottom: panel.offsetWidth && !side ? Math.min(h - 160, panel.offsetHeight + 30) : w < 800 ? 70 : 140, left: side ? panel.offsetWidth + 50 : 40, right: 50 }, maxZoom: 15, duration: 0 });
}
