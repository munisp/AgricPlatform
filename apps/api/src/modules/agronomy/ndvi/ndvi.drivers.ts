/**
 * NDVI drivers (wave AG4): satellite vegetation-index provider port.
 * Unlike weather/soil there is NO keyless live NDVI source — real
 * Sentinel-2 processing requires provider credentials (Copernicus Data
 * Space / Sentinel Hub or a commercial API). The STUB driver is therefore
 * the default: a deterministic, clearly-labelled simulated series. A live
 * provider is configured explicitly via AGRONOMY_NDVI_BASE_URL +
 * AGRONOMY_NDVI_API_KEY; when live is configured but unreachable the
 * error propagates (→ 503) — the stub is NEVER silently substituted.
 */
import {
  httpJson,
  ProviderConfigError,
  ProviderHttpError,
  ProviderRequestError
} from '../../integrations/drivers/http.js';
import type { NdviPoint } from './ndvi.js';
import { SentinelHubNdviDriver, SENTINEL_HUB_DEFAULT_BASE_URL } from './ndvi.sentinelhub.js';

export const NDVI_TIMEOUT_MS = 8_000;
/** Retries after the first attempt (3 attempts total) on 5xx/network. */
export const NDVI_RETRIES = 2;
export const NDVI_RETRY_BACKOFF_MS = 1_000;
export const NDVI_CIRCUIT_THRESHOLD = 3;
export const NDVI_CIRCUIT_COOLDOWN_MS = 30_000;

export interface NdviSeries {
  latitude: number;
  longitude: number;
  points: NdviPoint[];
  /** Honest provenance — never presented as live when stub. */
  basis: 'live' | 'stub';
  source: string;
  fetchedAt: string;
}

export interface NdviDriverStatus {
  configured: boolean;
  healthy: boolean;
  detail: string;
}

export interface NdviDriver {
  readonly name: 'stub' | 'live';
  series(latitude: number, longitude: number, days?: number): Promise<NdviSeries>;
  status(): Promise<NdviDriverStatus>;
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

/**
 * Deterministic labelled fixture: a 5-day-cadence series (Sentinel-2
 * revisit) with a gentle seasonal arc. SIMULATED — basis 'stub' and
 * source 'simulated-fixture' on every response.
 */
export class StubNdviDriver implements NdviDriver {
  readonly name = 'stub' as const;

  async series(latitude: number, longitude: number, days = 60): Promise<NdviSeries> {
    const key = `${latitude.toFixed(4)}:${longitude.toFixed(4)}`;
    const points: NdviPoint[] = [];
    const count = Math.max(2, Math.floor(days / 5));
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    for (let i = count - 1; i >= 0; i -= 1) {
      const date = new Date(today.getTime() - i * 5 * 86_400_000).toISOString().slice(0, 10);
      const arc = Math.sin(((count - i) / count) * Math.PI) * 0.25;
      points.push({ date, ndvi: Math.round((0.35 + arc + seeded(key, i, -0.05, 0.1)) * 1000) / 1000 });
    }
    return {
      latitude,
      longitude,
      points,
      basis: 'stub',
      source: 'simulated-fixture',
      fetchedAt: new Date().toISOString()
    };
  }

  async status(): Promise<NdviDriverStatus> {
    return {
      configured: true,
      healthy: true,
      detail:
        'Deterministic simulated fixture (default — no keyless live NDVI source exists); set AGRONOMY_NDVI_BASE_URL+AGRONOMY_NDVI_API_KEY for a live provider.'
    };
  }
}

interface LiveNdviResponse {
  points?: { date?: string; ndvi?: number }[];
}

/** Live provider behind an explicit base URL + API key (operator-supplied). */
export class LiveNdviDriver implements NdviDriver {
  readonly name = 'live' as const;
  private failures = 0;
  private circuitOpenedAt = 0;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string
  ) {}

  private assertCircuit(): void {
    if (
      this.failures >= NDVI_CIRCUIT_THRESHOLD &&
      Date.now() - this.circuitOpenedAt < NDVI_CIRCUIT_COOLDOWN_MS
    ) {
      throw new ProviderRequestError('ndvi', 'network', new Error('circuit open'));
    }
  }

  private recordFailure(): void {
    this.failures += 1;
    if (this.failures >= NDVI_CIRCUIT_THRESHOLD) {
      this.circuitOpenedAt = Date.now();
    }
  }

  async series(latitude: number, longitude: number, days = 60): Promise<NdviSeries> {
    this.assertCircuit();
    const url = `${this.baseUrl}/ndvi/series?lat=${latitude}&long=${longitude}&days=${days}`;
    let lastError: unknown;
    for (let attempt = 0; attempt <= NDVI_RETRIES; attempt += 1) {
      try {
        const body = await httpJson<LiveNdviResponse>('ndvi', url, {
          timeoutMs: NDVI_TIMEOUT_MS,
          headers: { authorization: `Bearer ${this.apiKey}` }
        });
        this.failures = 0;
        const points = (body.points ?? [])
          .filter((p) => p.date && p.ndvi !== undefined)
          .map((p) => ({ date: p.date as string, ndvi: p.ndvi as number }));
        if (points.length === 0) {
          throw new ProviderHttpError('ndvi', 200, 'ndvi payload contained no usable points');
        }
        return {
          latitude,
          longitude,
          points,
          basis: 'live',
          source: this.baseUrl,
          fetchedAt: new Date().toISOString()
        };
      } catch (error) {
        lastError = error;
        if (error instanceof ProviderHttpError && error.status < 500) break;
        if (attempt < NDVI_RETRIES) {
          await new Promise((resolve) => setTimeout(resolve, NDVI_RETRY_BACKOFF_MS * 2 ** attempt));
        }
      }
    }
    this.recordFailure();
    throw lastError;
  }

  async status(): Promise<NdviDriverStatus> {
    return {
      configured: true,
      healthy: this.failures < NDVI_CIRCUIT_THRESHOLD,
      detail: `live via ${this.baseUrl}`
    };
  }
}

/**
 * Driver factory. STUB is the default (no keyless live NDVI source
 * exists); 'live' requires AGRONOMY_NDVI_BASE_URL + AGRONOMY_NDVI_API_KEY
 * and fails closed when either is missing or blank.
 */
export function createNdviDriver(env: NodeJS.ProcessEnv = process.env): NdviDriver {
  const flag = env.AGRONOMY_NDVI_DRIVER ?? 'stub';
  if (flag === 'stub') return new StubNdviDriver();
  if (flag === 'live') {
    const baseUrl = env.AGRONOMY_NDVI_BASE_URL?.trim();
    const apiKey = env.AGRONOMY_NDVI_API_KEY?.trim();
    if (!baseUrl || !apiKey) {
      throw new ProviderConfigError('ndvi', ['AGRONOMY_NDVI_BASE_URL', 'AGRONOMY_NDVI_API_KEY']);
    }
    return new LiveNdviDriver(baseUrl, apiKey);
  }
  // Wave AG7: concrete Sentinel Hub adapter — no shim needed, just the
  // operator's OAuth client credentials from the Copernicus dashboard.
  if (flag === 'sentinel-hub') {
    const clientId = env.SENTINEL_HUB_CLIENT_ID?.trim();
    const clientSecret = env.SENTINEL_HUB_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      throw new ProviderConfigError('ndvi', [
        'SENTINEL_HUB_CLIENT_ID',
        'SENTINEL_HUB_CLIENT_SECRET'
      ]);
    }
    return new SentinelHubNdviDriver(
      clientId,
      clientSecret,
      env.SENTINEL_HUB_BASE_URL?.trim() || SENTINEL_HUB_DEFAULT_BASE_URL
    );
  }
  throw new ProviderConfigError('ndvi', ['AGRONOMY_NDVI_DRIVER (stub|live|sentinel-hub)']);
}
