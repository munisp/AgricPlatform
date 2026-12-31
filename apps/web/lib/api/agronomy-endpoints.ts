/**
 * Agronomy endpoint fetchers (waves AG1+AG2): OpenAgri-parity agronomy
 * layer — weather/THI/spray/UAV, FAO-56 water need, GDD pest risk,
 * agro-ecological zones, GeoID registration. Every response carries an
 * honest basis (live|stub) and a calibration block.
 *
 * Kept in its own module: endpoints.ts is a 4,800-line generated-scale
 * file, and agronomy is a self-contained surface.
 */
import { apiFetch } from './client';

export type AgronomyBasis = 'live' | 'stub';

export interface AgronomyDailyForecast {
  date: string;
  tempMaxC: number;
  tempMinC: number;
  rhMeanPercent: number;
  precipitationMm: number;
  windMaxKmh: number;
  gustMaxKmh: number;
  shortwaveMjM2Day: number;
}

export interface AgronomyForecast {
  latitude: number;
  longitude: number;
  elevationM: number;
  timezone: string;
  basis: AgronomyBasis;
  source: string;
  fetchedAt: string;
  days: AgronomyDailyForecast[];
  hours: { time: string; tempC: number; rhPercent: number; windKmh: number; precipitationMm: number }[];
}

export interface ThiAlert {
  date: string;
  thi: number;
  severity: 'none' | 'minor' | 'moderate' | 'severe' | 'critical';
  advice: string;
}

export interface ThiAlertsResponse {
  basis: AgronomyBasis;
  source: string;
  locale: string;
  translationReview?: string;
  thresholds: { minor: number; moderate: number; severe: number; critical: number };
  alerts: ThiAlert[];
}

export interface SprayWindowDay {
  date: string;
  verdict: 'good' | 'marginal' | 'poor';
  advice: string;
}

export interface UavDay {
  date: string;
  verdict: 'fly' | 'marginal' | 'no-fly';
  advice: string;
}

export interface AgronomyDriverStatus {
  driver: string;
  configured: boolean;
  healthy: boolean;
  detail?: string;
}

export interface CalibrationBlock {
  status: 'uncalibrated_defaults' | 'literature_informed' | 'field_calibrated';
  packVersion: string;
  provenance: { basis: string; citation: string; reviewStatus: string; notes?: string };
}

export interface WaterNeedResult {
  crop: string;
  zone: string;
  daysSincePlanting: number;
  kc: number;
  basis: AgronomyBasis;
  source: string;
  days: {
    date: string;
    etoMm: number;
    kc: number;
    etcMm: number;
    rainMm: number;
    netIrrigationMm: number;
    netIrrigationLitresPerHectare: number;
  }[];
  totals: { etcMm: number; netIrrigationMm: number; netIrrigationLitres: number };
  /** ETo provenance (wave AG3): provider et0 vs local PM fallback. */
  etoSource?: 'open-meteo' | 'fao56-pm' | 'mixed';
  advice: string;
  calibration: CalibrationBlock;
}

export interface PestCatalogueEntry {
  id: string;
  name: string;
  baseTempC: number;
  crops: string[];
  stages: { stage: string; cumulativeDd: number }[];
  calibration: CalibrationBlock;
}

export interface PestRiskResult {
  pestId: string;
  pestName: string;
  baseTempC: number;
  window: { from?: string; to?: string };
  accumulatedDd: number;
  currentStage: string;
  nextStage?: { stage: string; cumulativeDd: number; ddRemaining: number; etaDays?: number };
  severity: 'low' | 'moderate' | 'high';
  severityAdvice: string;
  riskNote: string;
  basis: AgronomyBasis;
  source: string;
  locale: string;
  calibration: CalibrationBlock;
}

export interface AgronomyZoneReport {
  zone: string;
  info: { zone: string; label: string; examples: string; rainfallBandMm: [number, number] };
  seasonWindows: {
    monoModal: boolean;
    wetStartMonth: number;
    wetEndMonth: number;
    secondWetStartMonth?: number;
    secondWetEndMonth?: number;
  };
  calibration: CalibrationBlock;
}

export interface GeoIdRegistration {
  geoid: string;
  basis: AgronomyBasis;
  source: string;
  registeredAt: string;
  plotId?: string;
}

export function fetchAgronomyForecast(params: {
  lat: number;
  long: number;
  days?: number;
}): Promise<{ data: AgronomyForecast }> {
  return apiFetch('/agronomy/weather/forecast', { query: { ...params } });
}

export function fetchThiAlerts(params: {
  lat: number;
  long: number;
  locale?: string;
}): Promise<{ data: ThiAlertsResponse }> {
  return apiFetch('/agronomy/weather/thi-alerts', { query: { ...params } });
}

export function fetchSprayWindows(params: {
  lat: number;
  long: number;
  locale?: string;
}): Promise<{ data: { basis: AgronomyBasis; source: string; locale: string; days: SprayWindowDay[] } }> {
  return apiFetch('/agronomy/weather/spray-windows', { query: { ...params } });
}

export function fetchUavConditions(params: {
  lat: number;
  long: number;
  locale?: string;
}): Promise<{ data: { basis: AgronomyBasis; source: string; locale: string; days: UavDay[] } }> {
  return apiFetch('/agronomy/weather/uav-conditions', { query: { ...params } });
}

export function fetchAgronomyWeatherStatus(): Promise<{ data: AgronomyDriverStatus }> {
  return apiFetch('/agronomy/weather/status');
}

export function fetchWaterNeed(params: {
  lat: number;
  long: number;
  crop: string;
  plantedAt: string;
  areaHectares?: number;
  locale?: string;
}): Promise<{ data: WaterNeedResult }> {
  return apiFetch('/agronomy/irrigation/water-need', { query: { ...params } });
}

export function fetchPestCatalogue(): Promise<{ data: PestCatalogueEntry[] }> {
  return apiFetch('/agronomy/pest/catalogue');
}

export function fetchPestRisk(params: {
  lat: number;
  long: number;
  pest: string;
  locale?: string;
}): Promise<{ data: PestRiskResult }> {
  return apiFetch('/agronomy/pest/risk', { query: { ...params } });
}

export function fetchAgronomyZone(lat: number): Promise<{ data: AgronomyZoneReport }> {
  return apiFetch('/agronomy/zones', { query: { lat } });
}

export function fetchGeoIdStatus(): Promise<{ data: AgronomyDriverStatus }> {
  return apiFetch('/agronomy/geoid/status');
}

export function registerAgronomyGeoId(input: {
  plotId?: string;
  wkt?: string;
}): Promise<{ data: GeoIdRegistration }> {
  return apiFetch('/agronomy/geoid/register', { method: 'POST', body: input });
}

/* --- end agronomy (waves AG1+AG2) --- */
