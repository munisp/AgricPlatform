/**
 * Pest image-diagnosis drivers (wave AG4): photo→diagnosis provider port.
 * There is NO keyless live plant-disease vision API — the STUB driver is
 * the default and returns a deterministic, clearly-labelled NON-diagnosis
 * (confidence 0, review required) so the feature is wired end-to-end
 * without ever pretending to see. A live provider is configured via
 * PEST_DIAGNOSIS_BASE_URL + PEST_DIAGNOSIS_API_KEY; when live is
 * configured but unreachable the error propagates (→ 503) — the stub is
 * NEVER silently substituted.
 */
import {
  httpJson,
  ProviderConfigError,
  ProviderHttpError,
  ProviderRequestError
} from '../../integrations/drivers/http.js';
import { PlantIdDiagnosisDriver, PLANT_ID_DEFAULT_BASE_URL } from './diagnosis.plantid.js';

export const DIAGNOSIS_TIMEOUT_MS = 15_000;
/** Retries after the first attempt (3 attempts total) on 5xx/network. */
export const DIAGNOSIS_RETRIES = 2;
export const DIAGNOSIS_RETRY_BACKOFF_MS = 1_000;
export const DIAGNOSIS_CIRCUIT_THRESHOLD = 3;
export const DIAGNOSIS_CIRCUIT_COOLDOWN_MS = 30_000;

export interface DiagnosisCandidate {
  pestId: string;
  pestName: string;
  /** 0-1. The stub always returns 0 — it has not seen anything. */
  confidence: number;
}

export interface DiagnosisResult {
  candidates: DiagnosisCandidate[];
  /** Honest provenance — never presented as live when stub. */
  basis: 'live' | 'stub';
  source: string;
  /** Always present: image diagnosis is advisory, never authoritative. */
  reviewNote: string;
  fetchedAt: string;
}

export interface DiagnosisDriverStatus {
  configured: boolean;
  healthy: boolean;
  detail: string;
}

export interface DiagnosisDriver {
  readonly name: 'stub' | 'live';
  diagnose(input: { imageRef?: string; imageBase64?: string; crop?: string }): Promise<DiagnosisResult>;
  status(): Promise<DiagnosisDriverStatus>;
}

const REVIEW_NOTE =
  'Image diagnosis is advisory only — confirm with an extension officer before spraying.';

/**
 * Labelled non-diagnosis fixture: zero confidence, empty candidates, and
 * a review note. It exists so clients and pipelines can be built and
 * tested against the real response shape WITHOUT fabricating a diagnosis.
 */
export class StubDiagnosisDriver implements DiagnosisDriver {
  readonly name = 'stub' as const;

  async diagnose(): Promise<DiagnosisResult> {
    return {
      candidates: [],
      basis: 'stub',
      source: 'simulated-fixture',
      reviewNote: `STUB — no image was analysed. ${REVIEW_NOTE}`,
      fetchedAt: new Date().toISOString()
    };
  }

  async status(): Promise<DiagnosisDriverStatus> {
    return {
      configured: true,
      healthy: true,
      detail:
        'Labelled non-diagnosis fixture (default — no keyless vision API exists); set PEST_DIAGNOSIS_BASE_URL+PEST_DIAGNOSIS_API_KEY for a live provider.'
    };
  }
}

interface LiveDiagnosisResponse {
  candidates?: { pestId?: string; pestName?: string; confidence?: number }[];
}

/** Live vision provider behind an explicit base URL + API key. */
export class LiveDiagnosisDriver implements DiagnosisDriver {
  readonly name = 'live' as const;
  private failures = 0;
  private circuitOpenedAt = 0;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string
  ) {}

  private assertCircuit(): void {
    if (
      this.failures >= DIAGNOSIS_CIRCUIT_THRESHOLD &&
      Date.now() - this.circuitOpenedAt < DIAGNOSIS_CIRCUIT_COOLDOWN_MS
    ) {
      throw new ProviderRequestError('pest-diagnosis', 'network', new Error('circuit open'));
    }
  }

  private recordFailure(): void {
    this.failures += 1;
    if (this.failures >= DIAGNOSIS_CIRCUIT_THRESHOLD) {
      this.circuitOpenedAt = Date.now();
    }
  }

  async diagnose(input: {
    imageRef?: string;
    imageBase64?: string;
    crop?: string;
  }): Promise<DiagnosisResult> {
    this.assertCircuit();
    let lastError: unknown;
    for (let attempt = 0; attempt <= DIAGNOSIS_RETRIES; attempt += 1) {
      try {
        const body = await httpJson<LiveDiagnosisResponse>(
          'pest-diagnosis',
          `${this.baseUrl}/diagnose`,
          {
            method: 'POST',
            body: input,
            headers: { authorization: `Bearer ${this.apiKey}` },
            timeoutMs: DIAGNOSIS_TIMEOUT_MS
          }
        );
        this.failures = 0;
        return {
          candidates: (body.candidates ?? [])
            .filter((c) => c.pestId && c.pestName && c.confidence !== undefined)
            .map((c) => ({
              pestId: c.pestId as string,
              pestName: c.pestName as string,
              confidence: c.confidence as number
            })),
          basis: 'live',
          source: this.baseUrl,
          reviewNote: REVIEW_NOTE,
          fetchedAt: new Date().toISOString()
        };
      } catch (error) {
        lastError = error;
        if (error instanceof ProviderHttpError && error.status < 500) break;
        if (attempt < DIAGNOSIS_RETRIES) {
          await new Promise((resolve) =>
            setTimeout(resolve, DIAGNOSIS_RETRY_BACKOFF_MS * 2 ** attempt)
          );
        }
      }
    }
    this.recordFailure();
    throw lastError;
  }

  async status(): Promise<DiagnosisDriverStatus> {
    return {
      configured: true,
      healthy: this.failures < DIAGNOSIS_CIRCUIT_THRESHOLD,
      detail: `live via ${this.baseUrl}`
    };
  }
}

/**
 * Driver factory. STUB is the default (no keyless vision API exists);
 * 'live' requires PEST_DIAGNOSIS_BASE_URL + PEST_DIAGNOSIS_API_KEY and
 * fails closed when either is missing or blank.
 */
export function createDiagnosisDriver(env: NodeJS.ProcessEnv = process.env): DiagnosisDriver {
  const flag = env.PEST_DIAGNOSIS_DRIVER ?? 'stub';
  if (flag === 'stub') return new StubDiagnosisDriver();
  if (flag === 'live') {
    const baseUrl = env.PEST_DIAGNOSIS_BASE_URL?.trim();
    const apiKey = env.PEST_DIAGNOSIS_API_KEY?.trim();
    if (!baseUrl || !apiKey) {
      throw new ProviderConfigError('pest-diagnosis', [
        'PEST_DIAGNOSIS_BASE_URL',
        'PEST_DIAGNOSIS_API_KEY'
      ]);
    }
    return new LiveDiagnosisDriver(baseUrl, apiKey);
  }
  // Wave AG7: concrete Plant.id adapter — no shim needed, just the
  // operator's API key from the Kindwise dashboard.
  if (flag === 'plantid') {
    const apiKey = env.PLANT_ID_API_KEY?.trim();
    if (!apiKey) {
      throw new ProviderConfigError('pest-diagnosis', ['PLANT_ID_API_KEY']);
    }
    return new PlantIdDiagnosisDriver(
      apiKey,
      env.PLANT_ID_BASE_URL?.trim() || PLANT_ID_DEFAULT_BASE_URL
    );
  }
  throw new ProviderConfigError('pest-diagnosis', ['PEST_DIAGNOSIS_DRIVER (stub|live|plantid)']);
}
