/**
 * Seasonal outlook drivers (wave AG4): multi-month climate outlook
 * provider port following the weather-driver doctrine. The default driver
 * is the live Open-Meteo seasonal API (keyless, ECMWF SEAS5-based);
 * AGRONOMY_SEASONAL_DRIVER=stub selects the deterministic labelled
 * fixture. The factory fails closed on an explicitly blank base URL;
 * provider outages propagate (→ 503) — the stub is NEVER silently
 * substituted.
 *
 * HONESTY CONTRACT: seasonal outlooks at 1-6 month range have LOW skill
 * in the tropics. Every response carries skill:'low' and advice text
 * saying so — these are planning hints, not forecasts.
 */
import {
  httpJson,
  ProviderConfigError,
  ProviderHttpError,
  ProviderRequestError
} from '../../integrations/drivers/http.js';

export const SEASONAL_DEFAULT_BASE_URL = 'https://seasonal-api.open-meteo.com';
export const SEASONAL_TIMEOUT_MS = 8_000;
/** Retries after the first attempt (3 attempts total) on 5xx/network. */
export const SEASONAL_RETRIES = 2;
export const SEASONAL_RETRY_BACKOFF_MS = 1_000;
export const SEASONAL_CIRCUIT_THRESHOLD = 3;
export const SEASONAL_CIRCUIT_COOLDOWN_MS = 30_000;

export interface SeasonalMonth {
  month: string;
  tempMeanC: number;
  precipitationMm: number;
}

export interface SeasonalOutlook {
  latitude: number;
  longitude: number;
  months: SeasonalMonth[];
  /** Always 'low' — tropical seasonal skill is genuinely limited. */
  skill: 'low';
  basis: 'live' | 'stub';
  source: string;
  fetchedAt: string;
}

export interface SeasonalDriverStatus {
  configured: boolean;
  healthy: boolean;
  detail: string;
}

export interface SeasonalDriver {
  readonly name: 'stub' | 'open-meteo-seasonal';
  outlook(latitude: number, longitude: number, months?: number): Promise<SeasonalOutlook>;
  status(): Promise<SeasonalDriverStatus>;
}

function coordinateHash(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function seeded(text: string, salt: number, min: number, span: number): number {
  return min + ((coordinateHash(`${text}:${salt}`) % 1000) / 1000) * span;
}

/** Deterministic labelled fixture — SIMULATED, basis 'stub' on every row. */
export class StubSeasonalDriver implements SeasonalDriver {
  readonly name = 'stub' as const;

  async outlook(latitude: number, longitude: number, months = 6): Promise<SeasonalOutlook> {
    const key = `${latitude.toFixed(4)}:${longitude.toFixed(4)}`;
    const start = new Date();
    start.setUTCDate(1);
    const out: SeasonalMonth[] = [];
    for (let m = 0; m < Math.min(Math.max(months, 1), 6); m += 1) {
      const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + m, 1));
      out.push({
        month: d.toISOString().slice(0, 7),
        tempMeanC: Math.round(seeded(key, m * 3 + 1, 24, 7) * 10) / 10,
        // Humid-tropical annual cycle hint, still SIMULATED.
        precipitationMm: Math.round(seeded(key, m * 3 + 2, 20, 220))
      });
    }
    return {
      latitude,
      longitude,
      months: out,
      skill: 'low',
      basis: 'stub',
      source: 'simulated-fixture',
      fetchedAt: new Date().toISOString()
    };
  }

  async status(): Promise<SeasonalDriverStatus> {
    return {
      configured: true,
      healthy: true,
      detail:
        'Deterministic simulated fixture (AGRONOMY_SEASONAL_DRIVER=stub); default is live Open-Meteo seasonal.'
    };
  }
}

interface SeasonalApiResponse {
  monthly?: {
    time?: string[];
    temperature_2m_mean?: number[];
    precipitation_sum?: number[];
  };
}

export class OpenMeteoSeasonalDriver implements SeasonalDriver {
  readonly name = 'open-meteo-seasonal' as const;
  private failures = 0;
  private circuitOpenedAt = 0;

  constructor(private readonly baseUrl: string) {}

  private assertCircuit(): void {
    if (
      this.failures >= SEASONAL_CIRCUIT_THRESHOLD &&
      Date.now() - this.circuitOpenedAt < SEASONAL_CIRCUIT_COOLDOWN_MS
    ) {
      throw new ProviderRequestError('open-meteo-seasonal', 'network', new Error('circuit open'));
    }
  }

  private recordFailure(): void {
    this.failures += 1;
    if (this.failures >= SEASONAL_CIRCUIT_THRESHOLD) {
      this.circuitOpenedAt = Date.now();
    }
  }

  async outlook(latitude: number, longitude: number, months = 6): Promise<SeasonalOutlook> {
    this.assertCircuit();
    const url =
      `${this.baseUrl}/v1/seasonal?latitude=${latitude}&longitude=${longitude}` +
      '&monthly=temperature_2m_mean,precipitation_sum&models=ecmwf_seas5';
    let lastError: unknown;
    for (let attempt = 0; attempt <= SEASONAL_RETRIES; attempt += 1) {
      try {
        const body = await httpJson<SeasonalApiResponse>('open-meteo-seasonal', url, {
          timeoutMs: SEASONAL_TIMEOUT_MS
        });
        this.failures = 0;
        return this.normalize(body, latitude, longitude, months);
      } catch (error) {
        lastError = error;
        if (error instanceof ProviderHttpError && error.status < 500) break;
        if (attempt < SEASONAL_RETRIES) {
          await new Promise((resolve) =>
            setTimeout(resolve, SEASONAL_RETRY_BACKOFF_MS * 2 ** attempt)
          );
        }
      }
    }
    this.recordFailure();
    throw lastError;
  }

  private normalize(
    body: SeasonalApiResponse,
    latitude: number,
    longitude: number,
    months: number
  ): SeasonalOutlook {
    const m = body.monthly;
    if (!m?.time?.length) {
      throw new ProviderHttpError('open-meteo-seasonal', 200, 'seasonal payload missing monthly series');
    }
    const out: SeasonalMonth[] = m.time.slice(0, months).map((t, i) => ({
      month: t.slice(0, 7),
      tempMeanC: Math.round((m.temperature_2m_mean?.[i] ?? 0) * 10) / 10,
      precipitationMm: Math.round((m.precipitation_sum?.[i] ?? 0) * 10) / 10
    }));
    return {
      latitude,
      longitude,
      months: out,
      skill: 'low',
      basis: 'live',
      source: 'open-meteo-seasonal (ECMWF SEAS5)',
      fetchedAt: new Date().toISOString()
    };
  }

  async status(): Promise<SeasonalDriverStatus> {
    try {
      await httpJson(
        'open-meteo-seasonal',
        `${this.baseUrl}/v1/seasonal?latitude=6.5244&longitude=3.3792&monthly=temperature_2m_mean`,
        { timeoutMs: 2_500 }
      );
      return { configured: true, healthy: true, detail: `live via ${this.baseUrl}` };
    } catch (error) {
      return {
        configured: true,
        healthy: false,
        detail: `open-meteo seasonal unreachable: ${error instanceof Error ? error.message : String(error)}`
      };
    }
  }
}

/**
 * Driver factory. Live Open-Meteo seasonal is the default (keyless);
 * 'stub' is the explicit opt-in. Fail closed on blank base URL or unknown
 * flag.
 */
export function createSeasonalDriver(env: NodeJS.ProcessEnv = process.env): SeasonalDriver {
  const flag = env.AGRONOMY_SEASONAL_DRIVER ?? 'open-meteo-seasonal';
  if (flag === 'stub') return new StubSeasonalDriver();
  if (flag === 'open-meteo-seasonal') {
    const raw = env.AGRONOMY_SEASONAL_BASE_URL;
    if (raw !== undefined && raw.trim() === '') {
      throw new ProviderConfigError('open-meteo-seasonal', ['AGRONOMY_SEASONAL_BASE_URL']);
    }
    return new OpenMeteoSeasonalDriver(raw?.trim() || SEASONAL_DEFAULT_BASE_URL);
  }
  throw new ProviderConfigError('open-meteo-seasonal', ['AGRONOMY_SEASONAL_DRIVER (stub|open-meteo-seasonal)']);
}
