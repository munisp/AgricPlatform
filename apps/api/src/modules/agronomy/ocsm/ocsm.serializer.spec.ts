import { describe, expect, it } from 'vitest';
import type { CropPlanting, FarmPlot } from '@agric-platform/shared';
import {
  OCSM_COMPAT_CONTEXT,
  plantingToActivityNodes,
  plotToParcelNode,
  toOcsmDocument
} from './ocsm.serializer.js';

const plot: FarmPlot = {
  id: 'plot-1',
  ownerUserId: 'user-1',
  name: 'Ikorodu North',
  state: 'Lagos',
  lga: 'Ikorodu',
  centroidLat: 6.62,
  centroidLong: 3.51,
  boundaryGeojson: {
    type: 'Polygon',
    coordinates: [
      [
        [3.5, 6.6],
        [3.52, 6.6],
        [3.52, 6.63],
        [3.5, 6.63],
        [3.5, 6.6]
      ]
    ]
  },
  sizeHectares: 2.5,
  soilType: 'loamy',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
  version: 1
} as FarmPlot;

const planting: CropPlanting = {
  id: 'planting-1',
  plotId: 'plot-1',
  crop: 'maize',
  variety: 'OBA Super 2',
  season: 'wet-2026',
  plantedAt: '2026-04-01',
  expectedHarvestAt: '2026-07-15',
  status: 'growing',
  createdAt: '2026-04-01T00:00:00Z',
  updatedAt: '2026-04-01T00:00:00Z',
  version: 1
} as CropPlanting;

describe('OCSM-compatible JSON-LD serializer', () => {
  it('projects a plot to a Parcel node with geometry and area', () => {
    const node = plotToParcelNode(plot);
    expect(node['@type']).toBe('Parcel');
    expect(node.identifier).toBe('plot-1');
    expect(node.area).toMatchObject({ value: 2.5, unit: 'ha' });
    expect(node.location).toMatchObject({ latitude: 6.62, longitude: 3.51 });
    expect(node.hasGeometry).toMatchObject({ '@type': 'Geometry' });
    expect(node.addressRegion).toBe('Lagos');
  });

  it('projects plantings to Crop + Operation activity nodes', () => {
    const nodes = plantingToActivityNodes(planting);
    expect(nodes).toHaveLength(2);
    expect(nodes[0]).toMatchObject({ '@type': 'Crop', name: 'maize', variety: 'OBA Super 2' });
    expect(nodes[1]).toMatchObject({ '@type': 'Operation', operationType: 'Planting' });
    // Activity links back to the parcel (linked-data integrity).
    expect((nodes[1].isOperatedOn as { '@id': string })['@id']).toContain('/plots/plot-1');
  });

  it('assembles a @context + @graph document', () => {
    const doc = toOcsmDocument(plot, [planting]);
    expect(doc['@context']).toBe(OCSM_COMPAT_CONTEXT);
    expect(doc['@graph']).toHaveLength(3);
    // Every node carries a stable @id.
    for (const node of doc['@graph']) {
      expect(node['@id']).toBeTruthy();
    }
  });
});
