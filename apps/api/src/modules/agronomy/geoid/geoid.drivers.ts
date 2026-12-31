/**
 * GeoID drivers (wave AG1): client port for the AgStack asset-registry —
 * field-boundary polygons registered against the registry receive a
 * deterministic 256-bit GeoID, giving each parcel a globally resolvable
 * identity (the EUDR due-diligence integration point flagged in the
 * OpenAgri adoption review: EU deforestation rules require plot geolocation
 * for export crops such as cocoa).
 *
 * The default `stub` driver derives a deterministic LOCAL identifier from
 * the normalised boundary (sha-256) — clearly labelled basis 'stub' and
 * source 'local-deterministic', so it can never be mistaken for a
 * registry-issued GeoID. Setting GEOID_DRIVER=agstack switches to the live
 * registry (GEOID_API_BASE_URL + GEOID_ACCESS_TOKEN via requireEnv — fail
 * closed with ProviderConfigError when absent). The registry code is
 * unlicensed upstream, so this integration is API-only; no upstream code is
 * vendored.
 */
import { createHash } from 'node:crypto';
import {
  httpJson,
  ProviderConfigError,
  ProviderHttpError,
  requireEnv
} from '../../integrations/drivers/http.js';

export const GEOID_TIMEOUT_MS = 8_000;

export interface GeoIdRegistration {
  geoid: string;
  /** 'live' = registry-issued; 'stub' = locally derived deterministic hash. */
  basis: 'live' | 'stub';
  source: string;
  registeredAt: string;
}

export interface GeoIdDriverStatus {
  configured: boolean;
  healthy: boolean;
  detail: string;
}

export interface GeoIdDriver {
  readonly name: 'stub' | 'agstack';
  register(boundaryWkt: string): Promise<GeoIdRegistration>;
  status(): Promise<GeoIdDriverStatus>;
}

/** Normalise whitespace/case so equivalent WKT yields the same identifier. */
export function normalizeWkt(wkt: string): string {
  return wkt.trim().replace(/\s+/g, ' ').toUpperCase();
}

/** Basic WKT POLYGON/MULTIPOLYGON shape validation before forwarding or hashing. */
export function assertPolygonWkt(wkt: string): void {
  if (!/^(MULTI)?POLYGON\s*\(\s*\(/.test(normalizeWkt(wkt))) {
    throw new Error('boundary must be WKT POLYGON ((...)) or MULTIPOLYGON (((...)))');
  }
}

/**
 * Deterministic local identifier: sha-256 of the normalised WKT, hex —
 * mirrors the registry's deterministic-ID semantics (same boundary → same
 * ID) WITHOUT claiming registry issuance.
 */
export class StubGeoIdDriver implements GeoIdDriver {
  readonly name = 'stub' as const;

  async register(boundaryWkt: string): Promise<GeoIdRegistration> {
    assertPolygonWkt(boundaryWkt);
    const geoid = createHash('sha256').update(normalizeWkt(boundaryWkt)).digest('hex');
    return {
      geoid,
      basis: 'stub',
      source: 'local-deterministic',
      registeredAt: new Date().toISOString()
    };
  }

  async status(): Promise<GeoIdDriverStatus> {
    return {
      configured: true,
      healthy: true,
      detail:
        'Local deterministic identifier (GEOID_DRIVER=stub); set agstack + GEOID_API_BASE_URL + GEOID_ACCESS_TOKEN for registry-issued GeoIDs.'
    };
  }
}

interface RegisterResponse {
  geo_id?: string;
  geoid?: string;
  geoId?: string;
  id?: string;
}

export class AgstackGeoIdDriver implements GeoIdDriver {
  readonly name = 'agstack' as const;

  constructor(
    private readonly baseUrl: string,
    private readonly accessToken: string
  ) {}

  async register(boundaryWkt: string): Promise<GeoIdRegistration> {
    assertPolygonWkt(boundaryWkt);
    const body = await httpJson<RegisterResponse>(
      'asset-registry',
      `${this.baseUrl}/api/v1/register-field-boundary`,
      {
        method: 'POST',
        timeoutMs: GEOID_TIMEOUT_MS,
        headers: {
          authorization: `Bearer ${this.accessToken}`
        },
        body: { field_boundary: normalizeWkt(boundaryWkt) }
      }
    );
    const geoid = body.geo_id ?? body.geoid ?? body.geoId ?? body.id;
    if (!geoid) {
      throw new ProviderHttpError('asset-registry', 200, 'response missing GeoID field');
    }
    return {
      geoid,
      basis: 'live',
      source: 'agstack-asset-registry',
      registeredAt: new Date().toISOString()
    };
  }

  async status(): Promise<GeoIdDriverStatus> {
    try {
      await httpJson('asset-registry', `${this.baseUrl}/api/v1/health`, { timeoutMs: 2_500 });
      return { configured: true, healthy: true, detail: `live via ${this.baseUrl}` };
    } catch (error) {
      return {
        configured: true,
        healthy: false,
        detail: `asset-registry unreachable: ${error instanceof Error ? error.message : String(error)}`
      };
    }
  }
}

/**
 * Driver factory — fail closed when GEOID_DRIVER=agstack lacks its endpoint
 * or credential (requireEnv raises ProviderConfigError → 503 at call time).
 */
export function createGeoIdDriver(env: NodeJS.ProcessEnv = process.env): GeoIdDriver {
  const flag = env.GEOID_DRIVER ?? 'stub';
  if (flag === 'stub') return new StubGeoIdDriver();
  if (flag === 'agstack') {
    return new AgstackGeoIdDriver(
      requireEnv('asset-registry', env, ['GEOID_API_BASE_URL']),
      requireEnv('asset-registry', env, ['GEOID_ACCESS_TOKEN'])
    );
  }
  throw new ProviderConfigError('asset-registry', ['GEOID_DRIVER (stub|agstack)']);
}

/** Convert a GeoJSON Polygon/MultiPolygon to WKT (rings only, lon lat order). */
export function geojsonToWkt(geometry: unknown): string {
  const g = geometry as { type?: string; coordinates?: unknown } | null;
  if (!g || typeof g !== 'object' || !Array.isArray(g.coordinates)) {
    throw new Error('boundary GeoJSON must be a Polygon or MultiPolygon');
  }
  const ring = (r: unknown): string =>
    `(${(r as number[][]).map((pt) => `${pt[0]} ${pt[1]}`).join(', ')})`;
  const polygon = (p: unknown): string => `(${(p as number[][][]).map(ring).join(', ')})`;
  if (g.type === 'Polygon') return `POLYGON ${polygon(g.coordinates)}`;
  if (g.type === 'MultiPolygon') {
    return `MULTIPOLYGON (${(g.coordinates as number[][][][]).map((p) => polygon(p)).join(', ')})`;
  }
  throw new Error(`unsupported geometry type '${g.type}' (Polygon|MultiPolygon)`);
}
