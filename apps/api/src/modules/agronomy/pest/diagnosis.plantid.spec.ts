import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderConfigError, ProviderHttpError } from '../../integrations/drivers/http.js';
import { createDiagnosisDriver } from './diagnosis.drivers.js';
import { mapResponse, PlantIdDiagnosisDriver } from './diagnosis.plantid.js';

function healthResponse() {
  return {
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        result: {
          is_healthy: { binary: false, probability: 0.12 },
          disease: {
            suggestions: [
              { id: 'faw-001', name: 'Fall armyworm', probability: 0.87 },
              { name: 'Maize streak virus', probability: 0.31 },
              { name: 'missing probability is dropped' },
              { id: 'x-4', name: 'fourth is capped away', probability: 0.11 },
              { id: 'x-5', name: 'fifth is capped away', probability: 0.05 }
            ]
          }
        }
      })
  };
}

describe('PlantIdDiagnosisDriver', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('posts the base64 image with the Api-Key header and maps suggestions', async () => {
    const fetchMock = vi.fn(healthResponse);
    vi.stubGlobal('fetch', fetchMock);
    const result = await new PlantIdDiagnosisDriver('k').diagnose({
      imageBase64: 'ZmFrZS1wZXN0LXBob3Rv',
      crop: 'maize'
    });

    expect(result.basis).toBe('live');
    expect(result.source).toContain('plant.id');
    expect(result.reviewNote).toContain('advisory');
    expect(result.candidates).toEqual([
      { pestId: 'faw-001', pestName: 'Fall armyworm', confidence: 0.87 },
      { pestId: 'maize-streak-virus', pestName: 'Maize streak virus', confidence: 0.31 },
      { pestId: 'x-4', pestName: 'fourth is capped away', confidence: 0.11 }
    ]);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.plant.id/v3/health_assessment');
    expect((init.headers as Record<string, string>)['Api-Key']).toBe('k');
    expect(JSON.parse(String(init.body)).images).toEqual(['ZmFrZS1wZXN0LXBob3Rv']);
  });

  it('uses imageRef when no base64 is supplied', async () => {
    const fetchMock = vi.fn(healthResponse);
    vi.stubGlobal('fetch', fetchMock);
    await new PlantIdDiagnosisDriver('k').diagnose({ imageRef: 'https://img.example/leaf.jpg' });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).images).toEqual(['https://img.example/leaf.jpg']);
  });

  it('fails closed when no image is supplied at all', async () => {
    await expect(new PlantIdDiagnosisDriver('k').diagnose({})).rejects.toThrow(ProviderHttpError);
  });

  it('honest empty when the model assesses the plant as healthy', async () => {
    const healthy = {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          result: {
            is_healthy: { binary: true, probability: 0.93 },
            disease: { suggestions: [] }
          }
        })
    };
    vi.stubGlobal('fetch', vi.fn(async () => healthy));
    const result = await new PlantIdDiagnosisDriver('k').diagnose({ imageBase64: 'aa' });
    expect(result.basis).toBe('live');
    expect(result.candidates).toEqual([]);
    expect(result.reviewNote).toContain('HEALTHY');
    expect(result.reviewNote).toContain('advisory');
  });

  it('does not retry a 4xx provider answer', async () => {
    const bad = { ok: false, status: 403, text: async () => 'forbidden' };
    const fetchMock = vi.fn(async () => bad);
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      new PlantIdDiagnosisDriver('k').diagnose({ imageBase64: 'aa' })
    ).rejects.toThrow(ProviderHttpError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('mapResponse', () => {
  it('clamps out-of-range probabilities into [0,1]', () => {
    const result = mapResponse(
      {
        result: {
          disease: { suggestions: [{ id: 'a', name: 'over', probability: 1.7 }] }
        }
      },
      'test'
    );
    expect(result.candidates[0].confidence).toBe(1);
  });
});

describe('createDiagnosisDriver (plantid)', () => {
  it('fails closed when plantid lacks the API key', () => {
    expect(() => createDiagnosisDriver({ PEST_DIAGNOSIS_DRIVER: 'plantid' })).toThrow(
      ProviderConfigError
    );
  });

  it('builds the plantid driver with the API key', () => {
    const driver = createDiagnosisDriver({
      PEST_DIAGNOSIS_DRIVER: 'plantid',
      PLANT_ID_API_KEY: 'k'
    });
    expect(driver.name).toBe('live');
  });

  it('rejects an unknown driver flag', () => {
    expect(() => createDiagnosisDriver({ PEST_DIAGNOSIS_DRIVER: 'bogus' })).toThrow(
      ProviderConfigError
    );
  });
});
