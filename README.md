# Heatway

All your GPX trips on one heatmap, in your browser: https://heatwaymap.github.io/

The Heatway spec, built: the heatmap, the saved trip library, exploring (tap a road, open, edit, hide and delete trips), names by place, export and import, the installable app, and scrambled pictures for others. Trips are kept in the browser's own storage (IndexedDB) and never leave the device.

- `npm install`, then `npm run dev` to work on it
- `npm run build` writes `dist/index.html`, one file that opens with a double-click
- Every push to `main` runs the unit tests, builds and publishes to GitHub Pages (`.github/workflows/publish.yml`). Installing, offline use and sharing only work that way, not from a double-clicked file
- `node test/web.mjs` checks offline use and sharing on a local server
- `npm test` checks reading and cleaning; `node test/browser.mjs [library.zip]` checks heat counting, import, the trip list, tapping, editing, deleting, scrambling and reloads in Chrome (build first)

| File | Holds |
| --- | --- |
| `src/gpx.ts` | Reading GPX |
| `src/trip.ts` | Gaps, GPS spikes, distance |
| `src/heat.ts` | Counting trips per pixel, line width, colour steps, trips at a tapped place |
| `src/snap.ts`, `src/roads.ts` | Snapping trips to the base map's roads |
| `src/worker.ts`, `src/pool.ts` | Background workers |
| `src/library.ts` | Saving and loading trips: details, lines to draw, and full recordings and the imported files, in four stores |
| `src/importer.ts` | Importing files, and what the summary reports |
| `src/export.ts`, `src/zip.ts` | Export: the imported GPX files, byte for byte, in one zip with nothing added |
| `src/backup.ts` | Reading older exports, which also held `heatway.json` with names, edits and scrambled areas |
| `src/places.ts`, `src/places.bin` | Naming trips after towns, from a list built into the app (`tools/places.mjs` makes it; GeoNames, CC BY 4.0) |
| `public/` | Manifest, icons and service worker: offline use and Android sharing |
| `src/scramble.ts`, `src/streets.ts`, `src/share.ts` | Hiding the places someone visits often, the streets shown there instead, and the trips a map for others leaves out |
| `src/units.ts` | Kilometres or miles, picked from the browser's time zone and language until someone chooses |
| `src/map.ts` | The map, its heat layer, the last view and look settings |
| `src/main.ts` | Screens: trip list, trip panel, import summary, settings, legend |

## Scrambling

"Share a map" and the privacy view never draw the real trips. Every place where trips start, end or stop for 15 minutes on 3 or more different days gets an area with a random, uneven outline (about 1,000 to 2,000 m from its centre), with the place anywhere in its inner 80%. Everything recorded inside is dropped. The map draws the main roads there instead, and a random part of the side streets that thins out towards the outline, or nothing without road data. All of it hangs together, with a way in from every place where a visible trip stops at the area. It follows from the road map and what is visible outside, never from what was recorded inside.

- An area is chosen once and kept (`heatway.patches` in the browser's local storage, never in exports, so another device picks its own). New ones for each share would average out to the real place.
- The scrambled map has its own layer and is drawn from cut trips only, so nothing real can show while tiles load. It stops at zoom 14 and has no tapping.
- Other starts and ends show as they are. In a small library that can include the home, so the share screen says when nothing is scrambled.
- It makes a home hard to find, not impossible: someone with the map still learns the area. `test/scramble.test.ts` plays that person.

Every trip has a permanent ID and an `updatedAt` time, and deleting one leaves its ID and the time in the `deleted` store, so sync could be added later.

## Private data

This repository is public. Never commit real GPX files, backups, or pictures and test data made from them; `.gitignore` blocks the usual ones. The tests make up their own trips.

## Licence

See [LICENSE](LICENSE). The town list and map data have their own terms, below.

## Credits

Map: [OpenFreeMap](https://openfreemap.org), © [OpenMapTiles](https://www.openmaptiles.org/), data from [OpenStreetMap](https://www.openstreetmap.org/copyright). Drawn with [MapLibre GL JS](https://maplibre.org) (BSD-3-Clause). Towns: [GeoNames](https://www.geonames.org) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), through [all-the-cities](https://www.npmjs.com/package/all-the-cities).
