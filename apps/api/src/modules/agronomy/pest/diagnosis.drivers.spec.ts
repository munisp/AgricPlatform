import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderConfigError } from '../../integrations/drivers/http.js';
import { createDiagnosisDriver, LiveDiagnosisDriver, StubDiagnosisDriver } from './diagnosis.drivers.js';

describe('StubDiagnosisDriver', () => {
  it('returns an honest NON-diagnosis — no candidates, review note', async () => {
    const result = await new StubDiagnosisDriver().diagnose();
    expect(result.basis).toBe('stub');
    expect(result.candidates).toEqual([]);
    expect(result.reviewNote).toContain('STUB');
    expect(result.reviewNote).toContain('advisory');
  });
});

describe('LiveDiagnosisDriver', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('posts the image and normalises candidates', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          candidates: [
            { pestId: 'fall-armyworm', pestName: 'Fall armyworm', confidence: 0.87 },
            { pestName: 'missing id is dropped' }
          ]
        })
    }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await new LiveDiagnosisDriver('https://vision.example', 'k').diagnose({
      imageRef: 's3://bucket/leaf.jpg',
      crop: 'maize'
    });
    expect(result.basis).toBe('live');
    expect(result.candidates).toEqual([
      { pestId: 'fall-armyworm', pestName: 'Fall armyworm', confidence: 0.87 }
    ]);
    expect(result.reviewNote).toContain('advisory');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://vision.example/diagnose');
    expect(init.method).toBe('POST');
  });
});

describe('createDiagnosisDriver', () => {
  it('defaults to stub — no keyless vision API exists', () => {
    expect(createDiagnosisDriver({}).name).toBe('stub');
  });

  it('fails closed when live lacks credentials', () => {
    expect(() => createDiagnosisDriver({ PEST_DIAGNOSIS_DRIVER: 'live' })).toThrow(
      ProviderConfigError
    );
  });
});
