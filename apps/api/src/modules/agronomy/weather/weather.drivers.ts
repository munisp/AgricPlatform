/**
 * Agronomy weather drivers (waves AG1+AG2): forecast provider port
 * following the flood-risk driver doctrine. The default driver is the
 * live Open-Meteo forecast API (keyless, free for non-commercial use —
 * operators must review licence terms for commercial deployment); wave
 * AG2 promoted live data to the default so deployments serve real
 * forecasts with zero configuration. Setting AGRONOMY_WEATHER_DRIVER=stub
 * explicitly selects the deterministic, clearly-labelled simulated
 * fixture (used by unit tests and offline dev). The factory fails closed
 * with ProviderConfigError when the base URL is explicitly blanked; on
 * provider outages the error propagates to a 503 — the stub is NEVER
 * silently substituted when live data was configured.
 *
 * Retry semantics mirror flood-risk.drivers.ts: bounded retries with
 * exponential backoff on 5xx/network/timeout (never on 4xx), a call-time
 * circuit breaker, and telemetry-safe URLs via the shared httpJson helper
 * (query strings never enter span attributes).
 */
import {
  httpJson,
  ProviderConfigError,
  ProviderHttpError,
  ProviderRequestError
} from '../../integrations/drivers/http.js';
import type { HourPoint } from './thi.js';

export const OPENMETEO_DEFAULT_BASE_URL = 'https://api.open-meteo.com';
export const OPENMETEO_TIMEOUT_MS = 8_000;
/** Retries after the first attempt (3 attempts total) on 5xx/network. */
export const OPENMETEO_RETRIES = 2;
export const OPENMETEO_RETRY_BACKOFF_MS = 1_000;
export const OPENMETEO_CIRCUIT_THRESHOLD = 3;
export const OPENMETEO_CIRCUIT_COOLDOWN_MS = 30_000;

export interface DailyForecast {
  date: string;
  tempMaxC: number;
  tempMinC: number;
  rhMeanPercent: number;
  precipitationMm: number;
  windMaxKmh: number;
  gustMaxKmh: number;
  /** Incoming shortwave radiation (MJ/m²/day) for ETo. */
  shortwaveMjM2Day: number;
  /**
   * Provider-computed FAO-56 Penman-Monteith ETo (mm/day), when the driver
   * supplies it. Wave AG3 (OpenAgri runtime-conformance fix): the live
   * Open-Meteo driver serves its et0_fao_evapotranspiration — the same
   * variable OpenAgri IrrigationManagement serves — and the water-need
   * path prefers it over the locally-computed PM. Undefined on the stub
   * driver, which keeps the local PM as its (labelled) fallback.
   */
  etoMm?: number;
}

export interface WeatherForecast {
  latitude: number;
  longitude: number;
  elevationM: number;
  timezone: string;
  hours: HourPoint[];
  days: DailyForecast[];
  /** Honest provenance — never presented as live when stub. */
  basis: 'live' | 'stub';
  source: string;
  fetchedAt: string;
}

export interface WeatherDriverStatus {
  configured: boolean;
  healthy: boolean;
  detail: string;
}

export interface WeatherDriver {
  readonly name: 'stub' | 'open-meteo';
  forecast(latitude: number, longitude: number, days?: number): Promise<WeatherForecast>;
  status(): Promise<WeatherDriverStatus>;
}

/** Deterministic 32-bit FNV-1a hash (same helper doctrine as flood-risk). */
function coordinateHash(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function seeded(text: string, salt: number, min: number, span: number): number {
  return min + (coordinateHash(`${text}:${salt}`) % 1000) / 1000 * span;
}

/**
 * Deterministic labelled fixture: same coordinates + day always yield the
 * same series. Values mimic a humid-tropical belt pattern (warm days, mild
 * nights, afternoon convection) but are SIMULATED — every response carries
 * basis 'stub' and source 'simulated-fixture'.
 */
export class StubWeatherDriver implements WeatherDriver {
  readonly name = 'stub' as const;

  async forecast(latitude: number, longitude: number, days = 5): Promise<WeatherForecast> {
    const key = `${latitude.toFixed(4)}:${longitude.toFixed(4)}`;
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const hours: HourPoint[] = [];
    const daily: DailyForecast[] = [];
    for (let d = 0; d < days; d += 1) {
      const date = new Date(today.getTime() + d * 86_400_000).toISOString().slice(0, 10);
      const tMax = seeded(key, d * 7 + 1, 29, 5);
      const tMin = seeded(key, d * 7 + 2, 21, 3);
      const rhMean = seeded(key, d * 7 + 3, 62, 25);
      const rain = seeded(key, d * 7 + 4, 0, 1) > 0.62 ? seeded(key, d * 7 + 5, 0.5, 9) : 0;
      const windMax = seeded(key, d * 7 + 6, 6, 10);
      daily.push({
        date,
        tempMaxC: tMax,
        tempMinC: tMin,
        rhMeanPercent: rhMean,
        precipitationMm: rain,
        windMaxKmh: windMax,
        gustMaxKmh: windMax * seeded(key, d * 7 + 7, 1.3, 0.5),
        shortwaveMjM2Day: rain > 0 ? seeded(key, d * 13 + 1, 12, 5) : seeded(key, d * 13 + 1, 19, 5)
      });
      for (let h = 0; h < 24; h += 1) {
        const frac = Math.sin(((h - 6) / 24) * Math.PI * 2);
        const temp = tMin + (tMax - tMin) * Math.max(0, frac) ** 0.8;
        const isRainHour = rain > 0 && h >= 15 && h <= 17;
        hours.push({
          time: `${date}T${String(h).padStart(2, '0')}:00`,
          tempC: temp,
          rhPercent: Math.min(100, rhMean + (tMax - temp) * 2.5),
          precipitationMm: isRainHour ? rain / 3 : 0,
          windKmh: windMax * (h >= 9 && h <= 17 ? 0.9 : 0.45),
          gustKmh: windMax * (h >= 9 && h <= 17 ? 1.4 : 0.8)
        });
      }
    }
    return {
      latitude,
      longitude,
      elevationM: 250,
      timezone: 'Africa/Lagos',
      hours,
      days: daily,
      basis: 'stub',
      source: 'simulated-fixture',
      fetchedAt: new Date().toISOString()
    };
  }

  async status(): Promise<WeatherDriverStatus> {
    return {
      configured: true,
      healthy: true,
      detail: 'Deterministic simulated fixture (AGRONOMY_WEATHER_DRIVER=stub); set open-meteo for live forecasts.'
    };
  }
}

interface OpenMeteoResponse {
  latitude: number;
  longitude: number;
  elevation?: number;
  timezone?: string;
  hourly?: {
    time: string[];
    temperature_2m?: number[];
    relative_humidity_2m?: number[];
    precipitation?: number[];
    wind_speed_10m?: number[];
    wind_gusts_10m?: number[];
  };
  daily?: {
    time: string[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    relative_humidity_2m_mean?: number[];
    precipitation_sum?: number[];
    wind_speed_10m_max?: number[];
    wind_gusts_10m_max?: number[];
    shortwave_radiation_sum?: number[];
    et0_fao_evapotranspiration?: number[];
  };
}

export class OpenMeteoWeatherDriver implements WeatherDriver {
  readonly name = 'open-meteo' as const;
  private failures = 0;
  private circuitOpenedAt = 0;

  constructor(private readonly baseUrl: string) {}

  private assertCircuit(): void {
    if (
      this.failures >= OPENMETEO_CIRCUIT_THRESHOLD &&
      Date.now() - this.circuitOpenedAt < OPENMETEO_CIRCUIT_COOLDOWN_MS
    ) {
      throw new ProviderRequestError('open-meteo', 'network', new Error('circuit open'));
    }
  }

  private recordFailure(): void {
    this.failures += 1;
    if (this.failures >= OPENMETEO_CIRCUIT_THRESHOLD) {
      this.circuitOpenedAt = Date.now();
    }
  }

  async forecast(latitude: number, longitude: number, days = 5): Promise<WeatherForecast> {
    this.assertCircuit();
    const url =
      `${this.baseUrl}/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
      '&hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_gusts_10m' +
      '&daily=temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean,precipitation_sum,' +
      'wind_speed_10m_max,wind_gusts_10m_max,shortwave_radiation_sum,et0_fao_evapotranspiration' +
      `&forecast_days=${Math.min(Math.max(days, 1), 7)}&timezone=Africa%2FLagos&wind_speed_unit=kmh`;
    let lastError: unknown;
    for (let attempt = 0; attempt <= OPENMETEO_RETRIES; attempt += 1) {
      try {
        const body = await httpJson<OpenMeteoResponse>('open-meteo', url, {
          timeoutMs: OPENMETEO_TIMEOUT_MS
        });
        this.failures = 0;
        return this.normalize(body, latitude, longitude);
      } catch (error) {
        lastError = error;
        // Contract violations (4xx) are not retried — the request is wrong.
        if (error instanceof ProviderHttpError && error.status < 500) break;
        if (attempt < OPENMETEO_RETRIES) {
          await new Promise((resolve) =>
            setTimeout(resolve, OPENMETEO_RETRY_BACKOFF_MS * 2 ** attempt)
          );
        }
      }
    }
    this.recordFailure();
    throw lastError;
  }

  private normalize(
    body: OpenMeteoResponse,
    latitude: number,
    longitude: number
  ): WeatherForecast {
    const h = body.hourly;
    const d = body.daily;
    if (!h?.time?.length || !d?.time?.length) {
      throw new ProviderHttpError('open-meteo', 200, 'forecast payload missing hourly/daily series');
    }
    const hours: HourPoint[] = h.time.map((time, i) => ({
      time,
      tempC: h.temperature_2m?.[i] ?? 0,
      rhPercent: h.relative_humidity_2m?.[i] ?? 0,
      precipitationMm: h.precipitation?.[i] ?? 0,
      windKmh: h.wind_speed_10m?.[i] ?? 0,
      gustKmh: h.wind_gusts_10m?.[i] ?? 0
    }));
    const days: DailyForecast[] = d.time.map((date, i) => ({
      date,
      tempMaxC: d.temperature_2m_max?.[i] ?? 0,
      tempMinC: d.temperature_2m_min?.[i] ?? 0,
      rhMeanPercent: d.relative_humidity_2m_mean?.[i] ?? 0,
      precipitationMm: d.precipitation_sum?.[i] ?? 0,
      windMaxKmh: d.wind_speed_10m_max?.[i] ?? 0,
      gustMaxKmh: d.wind_gusts_10m_max?.[i] ?? 0,
      shortwaveMjM2Day: d.shortwave_radiation_sum?.[i] ?? 0,
      ...(d.et0_fao_evapotranspiration?.[i] !== undefined
        ? { etoMm: d.et0_fao_evapotranspiration[i] }
        : {})
    }));
    return {
      latitude: body.latitude ?? latitude,
      longitude: body.longitude ?? longitude,
      elevationM: body.elevation ?? 0,
      timezone: body.timezone ?? 'Africa/Lagos',
      hours,
      days,
      basis: 'live',
      source: 'open-meteo',
      fetchedAt: new Date().toISOString()
    };
  }

  async status(): Promise<WeatherDriverStatus> {
    try {
      await httpJson(
        'open-meteo',
        `${this.baseUrl}/v1/forecast?latitude=6.5244&longitude=3.3792&forecast_days=1&daily=temperature_2m_max`,
        { timeoutMs: 2_500 }
      );
      return { configured: true, healthy: true, detail: `live via ${this.baseUrl}` };
    } catch (error) {
      return {
        configured: true,
        healthy: false,
        detail: `open-meteo unreachable: ${error instanceof Error ? error.message : String(error)}`
      };
    }
  }
}

/**
 * Driver factory. AGRONOMY_WEATHER_DRIVER=open-meteo selects live forecasts;
 * AGRONOMY_OPENMETEO_BASE_URL overrides the endpoint (self-hosted mirror).
 * An explicitly blank base URL fails closed — a live driver with nowhere to
 * call is an operator error, not a reason to serve the fixture.
 */
export function createWeatherDriver(env: NodeJS.ProcessEnv = process.env): WeatherDriver {
  // Wave AG2: live Open-Meteo is the default; 'stub' is the explicit
  // opt-in for tests/offline dev. Fail closed on unknown values.
  const flag = env.AGRONOMY_WEATHER_DRIVER ?? 'open-meteo';
  if (flag === 'stub') return new StubWeatherDriver();
  if (flag === 'open-meteo') {
    const raw = env.AGRONOMY_OPENMETEO_BASE_URL;
    if (raw !== undefined && raw.trim() === '') {
      throw new ProviderConfigError('open-meteo', ['AGRONOMY_OPENMETEO_BASE_URL']);
    }
    return new OpenMeteoWeatherDriver(raw?.trim() || OPENMETEO_DEFAULT_BASE_URL);
  }
  throw new ProviderConfigError('open-meteo', ['AGRONOMY_WEATHER_DRIVER (stub|open-meteo)']);
}
