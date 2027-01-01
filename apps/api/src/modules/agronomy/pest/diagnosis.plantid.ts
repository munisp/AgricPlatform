/**
 * Plant.id diagnosis driver (wave AG7): live pest/disease image diagnosis
 * via the Kindwise Plant.id v3 health_assessment endpoint — the concrete
 * provider adapter behind the DiagnosisDriver port, so an operator no
 * longer needs a contract-shaped shim.
 *
 * Wire-up: PEST_DIAGNOSIS_DRIVER=plantid + PLANT_ID_API_KEY (from the
 * Kindwise dashboard — a business credential, never committed).
 * PLANT_ID_BASE_URL overrides the endpoint root (default
 * https://api.plant.id/v3 — e.g. to switch to the crop.health deployment).
 *
 * Honesty rules: candidates come ONLY from the provider's disease
 * suggestions, confidence is the provider probability clamped to [0,1];
 * when the model assesses the plant as healthy the candidate list is
 * legitimately empty and the review note says so (a live honest empty, not
 * a stub). 4xx fails without retries, 5xx/network retry with backoff then
 * open the circuit; the stub is NEVER silently substituted.
 */
import {
  httpJson,
  ProviderHttpError,
  ProviderRequestError
} from '../../integrations/drivers/http.js';
import {
  DIAGNOSIS_CIRCUIT_COOLDOWN_MS,
  DIAGNOSIS_CIRCUIT_THRESHOLD,
  DIAGNOSIS_RETRIES,
  DIAGNOSIS_RETRY_BACKOFF_MS,
  DIAGNOSIS_TIMEOUT_MS,
  type DiagnosisCandidate,
  type DiagnosisDriver,
  type DiagnosisDriverStatus,
  type DiagnosisResult
} from './diagnosis.drivers.js';

export const PLANT_ID_DEFAULT_BASE_URL = 'https://api.plant.id/v3';
/** Never forward more than this many suggestions to the farmer. */
export const PLANT_ID_MAX_CANDIDATES = 3;

const REVIEW_NOTE =
  'Image diagnosis is advisory only — confirm with an extension officer before spraying.';

interface PlantIdHealthResponse {
  result?: {
    is_healthy?: { binary?: boolean; probability?: number };
    disease?: {
      suggestions?: { id?: string | number; name?: string; probability?: number }[];
    };
  };
}

/**
 * Live diagnosis via Plant.id. Implements the DiagnosisDriver port with
 * name 'live' — indistinguishable from the generic live driver to the
 * service layer, which is the point of the port.
 */
export class PlantIdDiagnosisDriver implements DiagnosisDriver {
  readonly name = 'live' as const;
  private failures = 0;
  private circuitOpenedAt = 0;

  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string = PLANT_ID_DEFAULT_BASE_URL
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
    const image = input.imageBase64 ?? input.imageRef;
    if (!image) {
      throw new ProviderHttpError('pest-diagnosis', 400, 'no image supplied (imageRef or imageBase64)');
    }
    const requestBody = { images: [image] };
    let lastError: unknown;
    for (let attempt = 0; attempt <= DIAGNOSIS_RETRIES; attempt += 1) {
      try {
        const body = await httpJson<PlantIdHealthResponse>(
          'pest-diagnosis',
          `${this.baseUrl}/health_assessment`,
          {
            method: 'POST',
            body: requestBody,
            headers: { 'Api-Key': this.apiKey },
            timeoutMs: DIAGNOSIS_TIMEOUT_MS
          }
        );
        this.failures = 0;
        return mapResponse(body, this.baseUrl);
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
      detail: `live via plant.id (${this.baseUrl})`
    };
  }
}

/**
 * Map the Plant.id health_assessment response to the port shape. An
 * is_healthy=true verdict yields an honest empty candidate list with the
 * healthy assessment recorded in the review note; malformed suggestions
 * (no name, no usable probability) are dropped; candidates are capped at
 * PLANT_ID_MAX_CANDIDATES in provider order (already probability-sorted).
 */
export function mapResponse(body: PlantIdHealthResponse, source: string): DiagnosisResult {
  const isHealthy = body.result?.is_healthy?.binary === true;
  const candidates: DiagnosisCandidate[] = (body.result?.disease?.suggestions ?? [])
    .filter((s) => s.name && typeof s.probability === 'number')
    .slice(0, PLANT_ID_MAX_CANDIDATES)
    .map((s) => ({
      pestId: s.id !== undefined ? String(s.id) : slugify(s.name as string),
      pestName: s.name as string,
      confidence: Math.min(1, Math.max(0, s.probability as number))
    }));
  return {
    candidates,
    basis: 'live',
    source: `plant.id (${source})`,
    reviewNote: isHealthy
      ? `Model assessed the plant as HEALTHY — no disease suggestions returned. ${REVIEW_NOTE}`
      : REVIEW_NOTE,
    fetchedAt: new Date().toISOString()
  };
}

/** Lowercase hyphenated fallback id when the provider omits one. */
function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
