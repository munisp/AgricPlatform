/**
 * Sentinel Hub NDVI driver (wave AG7): live Sentinel-2 L2A vegetation-index
 * series via the Statistical API — the concrete provider adapter behind the
 * NdviDriver port, so an operator no longer needs a contract-shaped shim.
 *
 * Wire-up: AGRONOMY_NDVI_DRIVER=sentinel-hub + SENTINEL_HUB_CLIENT_ID +
 * SENTINEL_HUB_CLIENT_SECRET (OAuth client from the Sentinel Hub / Copernicus
 * Data Space dashboard — a business credential, never committed). Auth is a
 * client-credentials grant against the token endpoint; the token is cached
 * until 60s before expiry. SENTINEL_HUB_BASE_URL overrides the deployment
 * (default EU-Central services.sentinel-hub.com).
 *
 * Honesty rules: basis is 'live' and source 'sentinel-hub' only when the
 * provider actually answered; 4xx fails without retries, 5xx/network retry
 * with backoff then open the circuit; when every interval is cloud/no-data
 * the driver throws (→ 503) rather than fabricate a series. The stub driver
 * is NEVER silently substituted.
 */
import {
  httpJson,
  ProviderHttpError,
  ProviderRequestError
} from '../../integrations/drivers/http.js';
import {
  NDVI_CIRCUIT_COOLDOWN_MS,
  NDVI_CIRCUIT_THRESHOLD,
  NDVI_RETRIES,
  NDVI_RETRY_BACKOFF_MS,
  NDVI_TIMEOUT_MS,
  type NdviDriver,
  type NdviDriverStatus,
  type NdviSeries
} from './ndvi.drivers.js';
import type { NdviPoint } from './ndvi.js';

export const SENTINEL_HUB_DEFAULT_BASE_URL = 'https://services.sentinel-hub.com';
/** ~100 m square around the point at the equator (Sentinel-2 pixels are 10 m). */
export const SENTINEL_HUB_BBOX_HALF_DEG = 0.0009;
/** Sentinel-2 revisit cadence used as the aggregation interval. */
export const SENTINEL_HUB_INTERVAL_DAYS = 5;
/** Refresh a cached token this many ms before its stated expiry. */
const TOKEN_EXPIRY_SKEW_MS = 60_000;

/**
 * Statistical API evalscript: per-pixel NDVI from B04/B08 with the dataMask
 * output the Statistics endpoint requires (no-data pixels excluded from the
 * mean; cloudy pixels are reported via noDataCount and skipped on mapping).
 */
const NDVI_EVALSCRIPT = `//VERSION=3
function setup() {
  return {
    input: [{ bands: ["B04", "B08", "dataMask"] }],
    output: [
      { id: "ndvi", bands: 1, sampleType: "FLOAT32" },
      { id: "dataMask", bands: 1 }
    ]
  };
}
function evaluatePixel(sample) {
  var denom = sample.B08 + sample.B04;
  var ndvi = denom > 0 ? (sample.B08 - sample.B04) / denom : 0;
  return { ndvi: [ndvi], dataMask: [sample.dataMask] };
}`;

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
}

interface StatsResponse {
  data?: {
    interval?: { from?: string; to?: string };
    outputs?: {
      ndvi?: {
        bands?: {
          B0?: { stats?: { mean?: number; sampleCount?: number; noDataCount?: number } };
        };
      };
    };
  }[];
}

/**
 * Live NDVI via Sentinel Hub Statistical API. Implements the NdviDriver port
 * with name 'live' — indistinguishable from the generic live driver to the
 * service layer, which is the point of the port.
 */
export class SentinelHubNdviDriver implements NdviDriver {
  readonly name = 'live' as const;
  private failures = 0;
  private circuitOpenedAt = 0;
  private cachedToken: { token: string; expiresAt: number } | null = null;

  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly baseUrl: string = SENTINEL_HUB_DEFAULT_BASE_URL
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

  /** Client-credentials token, cached until just before expiry. */
  private async token(): Promise<string> {
    if (this.cachedToken && Date.now() < this.cachedToken.expiresAt) {
      return this.cachedToken.token;
    }
    const body = await httpJson<TokenResponse>(
      'ndvi',
      `${this.baseUrl}/auth/realms/main/protocol/openid-connect/token`,
      {
        method: 'POST',
        form: {
          grant_type: 'client_credentials',
          client_id: this.clientId,
          client_secret: this.clientSecret
        },
        timeoutMs: NDVI_TIMEOUT_MS
      }
    );
    if (!body.access_token) {
      throw new ProviderHttpError('ndvi', 200, 'token endpoint returned no access_token');
    }
    const ttlMs = Math.max(0, (body.expires_in ?? 3600) * 1000 - TOKEN_EXPIRY_SKEW_MS);
    this.cachedToken = { token: body.access_token, expiresAt: Date.now() + ttlMs };
    return body.access_token;
  }

  async series(latitude: number, longitude: number, days = 60): Promise<NdviSeries> {
    this.assertCircuit();
    const to = new Date();
    const from = new Date(to.getTime() - days * 86_400_000);
    const requestBody = {
      input: {
        bounds: {
          bbox: [
            longitude - SENTINEL_HUB_BBOX_HALF_DEG,
            latitude - SENTINEL_HUB_BBOX_HALF_DEG,
            longitude + SENTINEL_HUB_BBOX_HALF_DEG,
            latitude + SENTINEL_HUB_BBOX_HALF_DEG
          ],
          properties: { crs: 'http://www.opengis.net/def/crs/OGC/1.3/CRS84' }
        },
        data: [
          {
            type: 'sentinel-2-l2a',
            dataFilter: {
              timeRange: { from: from.toISOString(), to: to.toISOString() }
            }
          }
        ]
      },
      aggregation: {
        timeRange: { from: from.toISOString(), to: to.toISOString() },
        aggregationInterval: { of: `P${SENTINEL_HUB_INTERVAL_DAYS}D` },
        resx: 10,
        resy: 10,
        evalscript: NDVI_EVALSCRIPT
      }
    };
    let lastError: unknown;
    for (let attempt = 0; attempt <= NDVI_RETRIES; attempt += 1) {
      try {
        const token = await this.token();
        const body = await httpJson<StatsResponse>(
          'ndvi',
          `${this.baseUrl}/api/v1/statistics`,
          {
            method: 'POST',
            body: requestBody,
            headers: { authorization: `Bearer ${token}` },
            timeoutMs: NDVI_TIMEOUT_MS
          }
        );
        this.failures = 0;
        const points = mapIntervals(body);
        if (points.length === 0) {
          throw new ProviderHttpError(
            'ndvi',
            200,
            'sentinel-hub returned no usable acquisitions (all intervals cloud/no-data)'
          );
        }
        return {
          latitude,
          longitude,
          points,
          basis: 'live',
          source: 'sentinel-hub',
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
      detail: `live via sentinel-hub (${this.baseUrl})`
    };
  }
}

/**
 * Map Statistical API intervals to the port's NdviPoint shape. Intervals
 * whose every pixel is no-data (cloud, orbit gap) are skipped; non-finite
 * means are dropped. Points are dated by interval start (UTC day).
 */
export function mapIntervals(body: StatsResponse): NdviPoint[] {
  const points: NdviPoint[] = [];
  for (const entry of body.data ?? []) {
    const stats = entry.outputs?.ndvi?.bands?.B0?.stats;
    const from = entry.interval?.from;
    if (!stats || !from) continue;
    const { mean, sampleCount = 0, noDataCount = 0 } = stats;
    if (sampleCount === 0 || noDataCount >= sampleCount) continue;
    if (typeof mean !== 'number' || !Number.isFinite(mean)) continue;
    points.push({ date: from.slice(0, 10), ndvi: Math.round(mean * 1000) / 1000 });
  }
  return points;
}
