/**
 * Soil property drivers (wave AG4): soil survey provider port following
 * the weather-driver doctrine. The default driver is the live ISRIC
 * SoilGrids REST API (keyless, CC-BY — attribution is served in every
 * response); AGRONOMY_SOIL_DRIVER=stub selects the deterministic,
 * clearly-labelled simulated fixture for tests and offline dev. The
 * factory fails closed with ProviderConfigError when the base URL is
 * explicitly blanked; provider outages surface as errors (→ 503 in the
 * service layer) — the stub is NEVER silently substituted.
 */
import {
  httpJson,
  ProviderConfigError,
  ProviderHttpError,
  ProviderRequestError
} from '../../integrations/drivers/http.js';
import { availableWaterCapacityMmPerM, textureClass, type TextureClass } from './soil.js';

export const SOILGRIDS_DEFAULT_BASE_URL = 'https://rest.isric.org';
export const SOIL_TIMEOUT_MS = 8_000;
/** Retries after the first attempt (3 attempts total) on 5xx/network. */
export const SOIL_RETRIES = 2;
export const SOIL_RETRY_BACKOFF_MS = 1_000;
export const SOIL_CIRCUIT_THRESHOLD = 3;
export const SOIL_CIRCUIT_COOLDOWN_MS = 30_000;

export interface SoilProfile {
  latitude: number;
  longitude: number;
  /** Percent composition at the topsoil layer. */
  clayPct: number;
  sandPct: number;
  siltPct: number;
  /** pH in water. */
  ph: number;
  /** Soil organic carbon (g/kg). */
  organicCarbonGKg: number;
  texture: TextureClass;
  /** Literature-default AWC for the texture class (mm/m). */
  awcMmPerM: number;
  /** Honest provenance — never presented as live when stub. */
  basis: 'live' | 'stub';
  source: string;
  fetchedAt: string;
}

export interface SoilDriverStatus {
  configured: boolean;
  healthy: boolean;
  detail: string;
}

export interface SoilDriver {
  readonly name: 'stub' | 'soilgrids';
  profile(latitude: number, longitude: number): Promise<SoilProfile>;
  status(): Promise<SoilDriverStatus>;
}

/** Deterministic 32-bit FNV-1a hash (same helper doctrine as weather). */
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
export class StubSoilDriver implements SoilDriver {
  readonly name = 'stub' as const;

  async profile(latitude: number, longitude: number): Promise<SoilProfile> {
    const key = `${latitude.toFixed(4)}:${longitude.toFixed(4)}`;
    const clayPct = Math.round(seeded(key, 1, 10, 30) * 10) / 10;
    const sandPct = Math.round(seeded(key, 2, 30, 45) * 10) / 10;
    const siltPct = Math.round((100 - clayPct - sandPct) * 10) / 10;
    const texture = textureClass(clayPct, sandPct, siltPct);
    return {
      latitude,
      longitude,
      clayPct,
      sandPct,
      siltPct,
      ph: Math.round(seeded(key, 3, 5.2, 1.8) * 10) / 10,
      organicCarbonGKg: Math.round(seeded(key, 4, 8, 18) * 10) / 10,
      texture,
      awcMmPerM: availableWaterCapacityMmPerM(texture),
      basis: 'stub',
      source: 'simulated-fixture',
      fetchedAt: new Date().toISOString()
    };
  }

  async status(): Promise<SoilDriverStatus> {
    return {
      configured: true,
      healthy: true,
      detail: 'Deterministic simulated fixture (AGRONOMY_SOIL_DRIVER=stub); default is live SoilGrids.'
    };
  }
}

interface SoilGridsLayer {
  name: string;
  depths?: { values?: { mean?: number } }[];
}

interface SoilGridsResponse {
  properties?: { layers?: SoilGridsLayer[] };
}

/** Live ISRIC SoilGrids (keyless REST, CC-BY attribution). */
export class SoilGridsDriver implements SoilDriver {
  readonly name = 'soilgrids' as const;
  private failures = 0;
  private circuitOpenedAt = 0;

  constructor(private readonly baseUrl: string) {}

  private assertCircuit(): void {
    if (
      this.failures >= SOIL_CIRCUIT_THRESHOLD &&
      Date.now() - this.circuitOpenedAt < SOIL_CIRCUIT_COOLDOWN_MS
    ) {
      throw new ProviderRequestError('soilgrids', 'network', new Error('circuit open'));
    }
  }

  private recordFailure(): void {
    this.failures += 1;
    if (this.failures >= SOIL_CIRCUIT_THRESHOLD) {
      this.circuitOpenedAt = Date.now();
    }
  }

  async profile(latitude: number, longitude: number): Promise<SoilProfile> {
    this.assertCircuit();
    const url =
      `${this.baseUrl}/soilgrids/v2.0/properties/query?lon=${longitude}&lat=${latitude}` +
      '&property=clay&property=sand&property=silt&property=phh2o&property=soc' +
      '&depth=0-5cm&value=mean';
    let lastError: unknown;
    for (let attempt = 0; attempt <= SOIL_RETRIES; attempt += 1) {
      try {
        const body = await httpJson<SoilGridsResponse>('soilgrids', url, {
          timeoutMs: SOIL_TIMEOUT_MS
        });
        this.failures = 0;
        return this.normalize(body, latitude, longitude);
      } catch (error) {
        lastError = error;
        if (error instanceof ProviderHttpError && error.status < 500) break;
        if (attempt < SOIL_RETRIES) {
          await new Promise((resolve) => setTimeout(resolve, SOIL_RETRY_BACKOFF_MS * 2 ** attempt));
        }
      }
    }
    this.recordFailure();
    throw lastError;
  }

  private normalize(
    body: SoilGridsResponse,
    latitude: number,
    longitude: number
  ): SoilProfile {
    const layers = body.properties?.layers;
    if (!layers?.length) {
      throw new ProviderHttpError('soilgrids', 200, 'soil payload missing property layers');
    }
    // SoilGrids mapped units: clay/sand/silt g/kg (÷10 → %), phh2o pH×10, soc dg/kg.
    const mean = (name: string, scale: number): number => {
      const layer = layers.find((l) => l.name === name);
      const raw = layer?.depths?.[0]?.values?.mean;
      if (raw === undefined) {
        throw new ProviderHttpError('soilgrids', 200, `soil payload missing '${name}' mean`);
      }
      return Math.round((raw / scale) * 10) / 10;
    };
    const clayPct = mean('clay', 10);
    const sandPct = mean('sand', 10);
    const siltPct = mean('silt', 10);
    const texture = textureClass(clayPct, sandPct, siltPct);
    return {
      latitude,
      longitude,
      clayPct,
      sandPct,
      siltPct,
      ph: mean('phh2o', 10),
      organicCarbonGKg: mean('soc', 1),
      texture,
      awcMmPerM: availableWaterCapacityMmPerM(texture),
      basis: 'live',
      source: 'isric-soilgrids (CC-BY)',
      fetchedAt: new Date().toISOString()
    };
  }

  async status(): Promise<SoilDriverStatus> {
    try {
      await httpJson(
        'soilgrids',
        `${this.baseUrl}/soilgrids/v2.0/properties/query?lon=3.3792&lat=6.5244&property=clay&depth=0-5cm&value=mean`,
        { timeoutMs: 2_500 }
      );
      return { configured: true, healthy: true, detail: `live via ${this.baseUrl}` };
    } catch (error) {
      return {
        configured: true,
        healthy: false,
        detail: `soilgrids unreachable: ${error instanceof Error ? error.message : String(error)}`
      };
    }
  }
}

/**
 * Driver factory. Live SoilGrids is the default (keyless); 'stub' is the
 * explicit opt-in for tests/offline dev. Fail closed on blank base URL or
 * unknown flag — never silently serve the fixture.
 */
export function createSoilDriver(env: NodeJS.ProcessEnv = process.env): SoilDriver {
  const flag = env.AGRONOMY_SOIL_DRIVER ?? 'soilgrids';
  if (flag === 'stub') return new StubSoilDriver();
  if (flag === 'soilgrids') {
    const raw = env.AGRONOMY_SOIL_BASE_URL;
    if (raw !== undefined && raw.trim() === '') {
      throw new ProviderConfigError('soilgrids', ['AGRONOMY_SOIL_BASE_URL']);
    }
    return new SoilGridsDriver(raw?.trim() || SOILGRIDS_DEFAULT_BASE_URL);
  }
  throw new ProviderConfigError('soilgrids', ['AGRONOMY_SOIL_DRIVER (stub|soilgrids)']);
}
