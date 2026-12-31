/**
 * OCSM-compatible JSON-LD serializer (wave AG1): projects AgricPlatform
 * farm records (FarmPlot, CropPlanting) into a linked-data document whose
 * vocabulary aligns structurally with the OpenAgri Common Semantic Model
 * (farm/parcel/activity terms). This is a CLEAN-ROOM mapping — the OCSM
 * repo is EUPL-1.2, so no upstream code or context document is vendored;
 * the context is served under our own namespace and documents the
 * alignment. Consumers that need strict OCSM can re-map term-for-term
 * because names mirror the OCSM concepts 1:1.
 */
import type { CropPlanting, FarmPlot } from '@agric-platform/shared';

/** Self-hosted context — alignment notes live in the agronomy module docs. */
export const OCSM_COMPAT_CONTEXT = 'https://ns.agricplatform.ng/ocsm-compat/v1';

const API_BASE = '/api/v1/agronomy/ocsm';

export interface JsonLdDocument {
  '@context': string;
  '@graph': Record<string, unknown>[];
}

/** Plot → OCSM-aligned Parcel node. */
export function plotToParcelNode(plot: FarmPlot): Record<string, unknown> {
  const node: Record<string, unknown> = {
    '@id': `${API_BASE}/plots/${plot.id}`,
    '@type': 'Parcel',
    identifier: plot.id,
    name: plot.name,
    area: { '@type': 'QuantitativeValue', value: plot.sizeHectares, unit: 'ha' },
    location: {
      '@type': 'Point',
      latitude: plot.centroidLat,
      longitude: plot.centroidLong,
      ...(plot.accuracyMeters !== undefined ? { accuracyMeters: plot.accuracyMeters } : {})
    },
    addressRegion: plot.state,
    addressLocality: plot.lga,
    dateCreated: plot.createdAt,
    dateModified: plot.updatedAt
  };
  if (plot.boundaryGeojson) {
    node.hasGeometry = { '@type': 'Geometry', asGeoJSON: plot.boundaryGeojson };
  }
  if (plot.soilType) {
    node.soilType = plot.soilType;
  }
  return node;
}

/** Planting → OCSM-aligned Crop + activity node. */
export function plantingToActivityNodes(planting: CropPlanting): Record<string, unknown>[] {
  return [
    {
      '@id': `${API_BASE}/plantings/${planting.id}`,
      '@type': 'Crop',
      name: planting.crop,
      ...(planting.variety ? { variety: planting.variety } : {}),
      onParcel: { '@id': `${API_BASE}/plots/${planting.plotId}` },
      growthStage: planting.status,
      plantingDate: planting.plantedAt,
      ...(planting.expectedHarvestAt ? { expectedHarvestDate: planting.expectedHarvestAt } : {})
    },
    {
      '@id': `${API_BASE}/activities/planting-${planting.id}`,
      '@type': 'Operation',
      operationType: 'Planting',
      hasStartDatetime: planting.plantedAt,
      isOperatedOn: { '@id': `${API_BASE}/plots/${planting.plotId}` },
      usesAgriculturalProduct: { '@id': `${API_BASE}/plantings/${planting.id}` }
    }
  ];
}

/** Full linked-data document for a plot and its plantings. */
export function toOcsmDocument(plot: FarmPlot, plantings: CropPlanting[]): JsonLdDocument {
  return {
    '@context': OCSM_COMPAT_CONTEXT,
    '@graph': [plotToParcelNode(plot), ...plantings.flatMap(plantingToActivityNodes)]
  };
}
