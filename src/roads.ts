import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import type { Road } from './snap';

const ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'track', 'path', 'raceway', 'busway']);
/** Paths and driveways often run beside the road that was really used, so they must fit clearly better. */
const PENALTY: Record<string, number> = { path: 2, service: 0.7, track: 0.7, busway: 2 };

/** What a scrambled area shows: streets, not every driveway and footpath. */
export const MAIN_ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']), SIDE_STREETS = new Set(['minor']), OTHER_ROADS = new Set(['service', 'track', 'path', 'raceway', 'busway']);

/** Reads the roads of one vector tile. `scale` is metres per tile width; (0, 0) is the tile's corner. */
export function readRoads(bytes: Uint8Array, scale: number, wanted = ROADS): Road[] {
  const layer = new VectorTile(new PbfReader(bytes)).layers.transportation, out: Road[] = [];
  if (!layer) return out;
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i), cls = String(f.properties.class).replace(/_construction$/, '');
    if (f.type !== 2 || !wanted.has(cls)) continue;
    const oneway = Number(f.properties.oneway ?? 0), k = scale / layer.extent;
    for (const line of f.loadGeometry()) {
      const pts = new Float64Array(line.length * 2);
      line.forEach((p, j) => { pts[j * 2] = p.x * k; pts[j * 2 + 1] = p.y * k; });
      out.push({ pts, oneway: oneway > 0 ? 1 : oneway < 0 ? -1 : 0, penalty: PENALTY[cls] ?? 0 });
    }
  }
  return out;
}
