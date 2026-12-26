# Heatway

All your GPX trips on one heatmap, in your browser: https://heatwaymap.github.io/

The Heatway spec, built: the heatmap, the saved trip library, exploring (tap a road, open, edit, hide and delete trips), names by place, backup, and the installable app. Trips are kept in the browser's own storage (IndexedDB) and never leave the device.

- `npm install`, then `npm run dev` to work on it
- `npm run build` writes `dist/index.html`, one file that opens with a double-click
- Every push to `main` runs the unit tests, builds and publishes to GitHub Pages (`.github/workflows/publish.yml`). Installing, offline use and sharing only work that way, not from a double-clicked file
- `node test/web.mjs` checks offline use and sharing on a local server
- `npm test` checks reading and cleaning; `node test/browser.mjs [library.zip]` checks heat counting, import, the trip list, tapping, editing, deleting and reloads in Chrome (build first)

| File | Holds |
| --- | --- |
| `src/gpx.ts` | Reading GPX |
| `src/trip.ts` | Gaps, GPS spikes, distance |
| `src/heat.ts` | Counting trips per pixel, line width, colour steps, trips at a tapped place |
| `src/snap.ts`, `src/roads.ts` | Snapping trips to the base map's roads |
| `src/worker.ts`, `src/pool.ts` | Background workers |
| `src/library.ts` | Saving and loading trips: details, lines to draw, and full recordings, in three stores |
| `src/importer.ts` | Importing files, and what the summary reports |
| `src/backup.ts`, `src/zip.ts` | Backup: a zip of GPX files plus `heatway.json` with IDs, edits and settings per trip |
| `src/places.ts`, `src/places.bin` | Naming trips after towns, from a list built into the app (`tools/places.mjs` makes it; GeoNames, CC BY 4.0) |
| `public/` | Manifest, icons and service worker: offline use and Android sharing |
| `src/map.ts` | The map, its heat layer, the last view and look settings |
| `src/main.ts` | Screens: trip list, trip panel, import summary, settings, legend |

Every trip has a permanent ID and an `updatedAt` time, and deleting one leaves its ID and the time in the `deleted` store, so sync could be added later.

## Private data

This repository is public. Never commit real GPX files, backups, or pictures and test data made from them; `.gitignore` blocks the usual ones. The tests make up their own trips.

## Licence

See [LICENSE](LICENSE). The town list and map data have their own terms, below.

## Credits

Map: [OpenFreeMap](https://openfreemap.org), © [OpenMapTiles](https://www.openmaptiles.org/), data from [OpenStreetMap](https://www.openstreetmap.org/copyright). Drawn with [MapLibre GL JS](https://maplibre.org) (BSD-3-Clause). Towns: [GeoNames](https://www.geonames.org) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), through [all-the-cities](https://www.npmjs.com/package/all-the-cities).
