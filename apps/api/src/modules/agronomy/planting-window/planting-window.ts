/**
 * Wave AG12 innovation F3 — planting-window advisor engine.
 *
 * Pure orchestration over the AG2 calibration pack: wraps the existing
 * computeZonedPlantingWindow onset model with a farmer-facing season
 * lifecycle (upcoming → open → closing → closed), the zone's wet-season
 * calendar, and honest notes when the rainfall feed is the built-in stub.
 * No new agronomic parameters are invented here — every threshold comes
 * from planting-rules-v1 / the Nigeria pack, and the provenance records
 * are surfaced so the UI can label them pending agronomist review.
 */
import {
  daysBetween,
  findCropRule,
  type DailyRainPoint
} from '../../advisory/planting-window.js';
import {
  computeZonedPlantingWindow,
  PLANTING_ZONE_PROVENANCE,
  zonedCropRule
} from '../calibration/nigeria.js';
import {
  seasonWindowsFor,
  ZONE_PROVENANCE,
  type AgroZone,
  type SeasonWindows
} from '../calibration/zones.js';

export type PlantingWindowStatus = 'upcoming' | 'open' | 'closing' | 'closed' | 'unavailable';

/** A window this close to its end is flagged as closing. */
export const CLOSING_SOON_DAYS = 7;

export interface PlantingWindowAdvice {
  crop: string;
  zone: AgroZone;
  status: PlantingWindowStatus;
  /** Why the window is unavailable/closed, when it is. */
  reason?: 'unknown_crop' | 'no_viable_season_in_zone';
  /** The season the advice applies to. */
  season?: {
    label: 'main' | 'second';
    startDate: string;
    endDate: string;
  };
  /** Zone wet-season calendar (always served, literature basis). */
  zoneCalendar: SeasonWindows;
  /** Days until the season opens (status 'upcoming'). */
  daysUntilOpen?: number;
  /** Days left in the season (status 'open'/'closing'). */
  daysRemaining?: number;
  /** Next season start when the current one is closed. */
  nextSeasonStartDate?: string;
  /** Rainfall-onset verdict from the live forecast horizon. */
  onset: {
    detected: boolean;
    date?: string;
    threeDayRainMm?: number;
    /** Onset-derived recommended sowing window. */
    windowStart?: string;
    windowEnd?: string;
    daysUntilOnset?: number;
    confidence?: 'high' | 'medium';
  };
  notes: string[];
  provenance: {
    onset: typeof PLANTING_ZONE_PROVENANCE;
    calendar: typeof ZONE_PROVENANCE;
  };
}

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** First day of startMonth .. last day of endMonth for a year (UTC). */
function seasonBounds(year: number, startMonth: number, endMonth: number): { startDate: string; endDate: string } {
  return {
    startDate: isoDay(new Date(Date.UTC(year, startMonth - 1, 1))),
    endDate: isoDay(new Date(Date.UTC(year, endMonth, 0)))
  };
}

export function assessPlantingWindow(input: {
  crop: string;
  zone: AgroZone;
  /** Forecast horizon as daily rain points (first element = reference day). */
  daily: readonly DailyRainPoint[];
  referenceDate: string;
  forecastBasis: 'live' | 'stub';
}): PlantingWindowAdvice {
  const notes: string[] = [];
  const provenance = { onset: PLANTING_ZONE_PROVENANCE, calendar: ZONE_PROVENANCE };
  const zoneCalendar = seasonWindowsFor(input.zone);

  const rule = findCropRule(input.crop);
  if (!rule) {
    return {
      crop: input.crop,
      zone: input.zone,
      status: 'unavailable',
      reason: 'unknown_crop',
      zoneCalendar,
      onset: { detected: false },
      notes: [`No planting rule for '${input.crop}' in the Nigeria pack — advice unavailable.`],
      provenance
    };
  }
  const zoned = zonedCropRule(rule, input.zone);
  if (!zoned) {
    return {
      crop: rule.crop,
      zone: input.zone,
      status: 'unavailable',
      reason: 'no_viable_season_in_zone',
      zoneCalendar,
      onset: { detected: false },
      notes: [
        `${rule.crop} has no viable wet-season window in the ${input.zone} zone — the crop season does not intersect the zone's rains.`
      ],
      provenance
    };
  }

  // Pick the season the reference date belongs to: the main window, the
  // bimodal second window, or (when both have passed) next year's main.
  const refYear = Number.parseInt(input.referenceDate.slice(0, 4), 10);
  const main = seasonBounds(refYear, zoned.seasonStartMonth, zoned.seasonEndMonth);
  const hasSecond =
    !zoneCalendar.monoModal &&
    zoneCalendar.secondWetStartMonth !== undefined &&
    zoneCalendar.secondWetEndMonth !== undefined;
  const second = hasSecond
    ? seasonBounds(refYear, zoneCalendar.secondWetStartMonth as number, zoneCalendar.secondWetEndMonth as number)
    : undefined;

  let season: { label: 'main' | 'second'; startDate: string; endDate: string };
  let status: PlantingWindowStatus;
  let daysUntilOpen: number | undefined;
  let daysRemaining: number | undefined;
  let nextSeasonStartDate: string | undefined;

  if (input.referenceDate <= main.endDate) {
    season = { label: 'main', ...main };
  } else if (second && input.referenceDate <= second.endDate) {
    season = { label: 'second', ...second };
    notes.push(
      'Short second season (bimodal zone) — onset detection is calibrated to the main season; confirm field rainfall before sowing.'
    );
  } else {
    const next = seasonBounds(refYear + 1, zoned.seasonStartMonth, zoned.seasonEndMonth);
    season = { label: 'main', ...next };
    nextSeasonStartDate = next.startDate;
  }

  if (nextSeasonStartDate) {
    // Both this year's seasons have passed — the window is closed until
    // next year's main season.
    status = 'closed';
    daysUntilOpen = daysBetween(input.referenceDate, season.startDate);
  } else if (input.referenceDate < season.startDate) {
    status = 'upcoming';
    daysUntilOpen = daysBetween(input.referenceDate, season.startDate);
  } else {
    daysRemaining = daysBetween(input.referenceDate, season.endDate);
    status = daysRemaining <= CLOSING_SOON_DAYS ? 'closing' : 'open';
    if (status === 'closing') {
      notes.push(
        `Only ${daysRemaining} day(s) left in the sowing window — late planting cuts yield; consider a short-duration variety.`
      );
    }
  }

  // Onset verdict from the calibrated engine over the forecast horizon.
  const engine = computeZonedPlantingWindow({
    crop: rule.crop,
    zone: input.zone,
    daily: input.daily,
    referenceDate: input.referenceDate
  });
  const onset: PlantingWindowAdvice['onset'] = { detected: false };
  if (engine.kind === 'window') {
    onset.detected = true;
    onset.date = engine.onsetDate;
    onset.threeDayRainMm = engine.onsetRainMm;
    onset.windowStart = engine.windowStart;
    onset.windowEnd = engine.windowEnd;
    onset.daysUntilOnset = engine.daysUntilOnset;
    onset.confidence = engine.confidence;
  } else if (engine.kind === 'wait' && engine.reason === 'no_onset_in_horizon') {
    notes.push(
      input.forecastBasis === 'stub'
        ? 'Forecast is the built-in stub — rainfall onset is UNVERIFIED; the season calendar above is literature guidance, not a field signal.'
        : 'No rainfall onset in the forecast horizon yet — re-check in a few days before sowing.'
    );
  }

  return {
    crop: rule.crop,
    zone: input.zone,
    status,
    season,
    zoneCalendar,
    daysUntilOpen,
    daysRemaining,
    nextSeasonStartDate,
    onset,
    notes,
    provenance
  };
}
