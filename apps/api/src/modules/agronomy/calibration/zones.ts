/**
 * Nigerian agro-ecological zones (wave AG2 calibration layer). Pure
 * functions classifying a latitude into the standard six-zone scheme used
 * by Nigerian extension services, plus the wet-season windows that drive
 * planting, irrigation and pest-advisory timing.
 *
 * PROVENANCE HONESTY: zone boundaries follow the standard latitude-band
 * classification taught by Nigerian agricultural extension (ABU Zaria /
 * IAR, IITA Ibadan usage). They are a literature-standard approximation,
 * NOT a soil-survey-grade boundary dataset — a farm near a band edge may
 * belong to the neighbouring zone. Every consumer must surface the
 * provenance record alongside the classification.
 */

export type AgroZone =
  | 'sahel'
  | 'sudan'
  | 'northern_guinea'
  | 'southern_guinea'
  | 'derived_savanna'
  | 'rainforest';

export interface ZoneInfo {
  zone: AgroZone;
  label: string;
  /** Example states/areas for farmer-facing orientation. */
  examples: string;
  /** Approximate annual rainfall band (mm) from extension literature. */
  rainfallBandMm: [number, number];
}

/**
 * Latitude bands (degrees North). Nigeria spans ~4.2–13.9°N; latitudes
 * outside that range still classify to the nearest edge zone so callers
 * get a deterministic answer for boundary coordinates.
 */
export const ZONE_BANDS: readonly { zone: AgroZone; minLat: number }[] = [
  { zone: 'rainforest', minLat: 0 },
  { zone: 'derived_savanna', minLat: 5.5 },
  { zone: 'southern_guinea', minLat: 7.5 },
  { zone: 'northern_guinea', minLat: 9 },
  { zone: 'sudan', minLat: 10.5 },
  { zone: 'sahel', minLat: 12 }
] as const;

export const ZONE_INFO: Record<AgroZone, ZoneInfo> = {
  sahel: {
    zone: 'sahel',
    label: 'Sahel savanna',
    examples: 'northern Borno, Yobe, Sokoto (extreme north)',
    rainfallBandMm: [250, 500]
  },
  sudan: {
    zone: 'sudan',
    label: 'Sudan savanna',
    examples: 'Kano, Katsina, Jigawa, Sokoto',
    rainfallBandMm: [500, 750]
  },
  northern_guinea: {
    zone: 'northern_guinea',
    label: 'Northern Guinea savanna',
    examples: 'Kaduna, Zaria, Bauchi, southern Kano',
    rainfallBandMm: [750, 1000]
  },
  southern_guinea: {
    zone: 'southern_guinea',
    label: 'Southern Guinea savanna',
    examples: 'Abuja, Ilorin, Makurdi, Jos',
    rainfallBandMm: [1000, 1250]
  },
  derived_savanna: {
    zone: 'derived_savanna',
    label: 'Derived savanna',
    examples: 'Enugu, Oyo (north), Edo (north)',
    rainfallBandMm: [1250, 1500]
  },
  rainforest: {
    zone: 'rainforest',
    label: 'Rainforest belt',
    examples: 'Lagos, Port Harcourt, Calabar, Benin City',
    rainfallBandMm: [1500, 3000]
  }
};

/** Classify a latitude into its agro-ecological zone (deterministic). */
export function zoneForLatitude(latitudeDeg: number): AgroZone {
  let result: AgroZone = 'rainforest';
  for (const band of ZONE_BANDS) {
    if (latitudeDeg >= band.minLat) result = band.zone;
  }
  return result;
}

export interface SeasonWindows {
  /** True for a single wet season (north), false for bimodal (south). */
  monoModal: boolean;
  /** Inclusive calendar months of the (main) wet season. */
  wetStartMonth: number;
  wetEndMonth: number;
  /** Short second season in bimodal zones; undefined in the north. */
  secondWetStartMonth?: number;
  secondWetEndMonth?: number;
}

/**
 * Wet-season windows per zone (extension-standard guidance): the north is
 * mono-modal with onset sliding later as latitude rises; the south is
 * bimodal with the August break splitting two seasons.
 */
export const SEASON_WINDOWS: Record<AgroZone, SeasonWindows> = {
  sahel: { monoModal: true, wetStartMonth: 6, wetEndMonth: 9 },
  sudan: { monoModal: true, wetStartMonth: 6, wetEndMonth: 9 },
  northern_guinea: { monoModal: true, wetStartMonth: 5, wetEndMonth: 10 },
  southern_guinea: { monoModal: true, wetStartMonth: 4, wetEndMonth: 10 },
  derived_savanna: {
    monoModal: false,
    wetStartMonth: 3,
    wetEndMonth: 7,
    secondWetStartMonth: 9,
    secondWetEndMonth: 11
  },
  rainforest: {
    monoModal: false,
    wetStartMonth: 3,
    wetEndMonth: 7,
    secondWetStartMonth: 9,
    secondWetEndMonth: 11
  }
};

export function seasonWindowsFor(zone: AgroZone): SeasonWindows {
  return SEASON_WINDOWS[zone];
}

/** Zone classification provenance — surfaced in every zone-aware response. */
export const ZONE_PROVENANCE = {
  basis: 'published_literature' as const,
  citation:
    'Standard Nigerian agro-ecological zone latitude bands as used by national extension services (IAR/ABU Zaria, IITA Ibadan classification)',
  reviewStatus: 'pending_agronomist_review' as const
};
