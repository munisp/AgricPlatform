'use client';

import { useState } from 'react';
import {
  diagnosePestImage,
  fetchCreditReadiness,
  fetchNdviHealth,
  fetchSeasonalOutlook,
  fetchSoilProfile,
  type CreditReadinessResult,
  type PestDiagnosisResult
} from '@/lib/api/agronomy-endpoints';
import { useApiMutation, useApiQuery } from '@/lib/api/hooks';
import { useT } from '@/lib/i18n';
import { Card, StatusBadge } from '@/components/ui';
import { QueryState } from '@/components/api-state';
import { Field, Select, TextInput } from '@/components/forms';

/**
 * Wave AG6 — AG4 agronomy surfaces. The backend endpoints shipped in wave
 * AG4 (soil profile, seasonal outlook, NDVI plot health, pest photo
 * diagnosis, credit readiness) had no web UI; these cards close that gap.
 * Honesty rules: every card shows the data basis (live vs demo) and the
 * pest-photo card always carries the human-review disclaimer.
 */

function basisBadge(basis: 'live' | 'stub' | undefined, t: (k: 'agronomy.weatherLive' | 'agronomy.weatherStub') => string) {
  return (
    <StatusBadge tone={basis === 'live' ? 'success' : 'warning'}>
      {basis === 'live' ? t('agronomy.weatherLive') : t('agronomy.weatherStub')}
    </StatusBadge>
  );
}

export function Ag4SoilCard({ point }: { point?: { lat: number; long: number } }) {
  const { t } = useT();
  const soil = useApiQuery(point ? `agronomy:ag4:soil:${point.lat}:${point.long}` : null, () =>
    fetchSoilProfile({ lat: point!.lat, long: point!.long }).then((res) => res.data)
  );
  return (
    <Card title={t('agronomyAg4.soilTitle')}>
      <p className="small muted">{t('agronomyAg4.soilNote')}</p>
      <QueryState isLoading={soil.isLoading} error={soil.error} data={soil.data} onRetry={soil.refresh}>
        {soil.data ? (
          <div className="small">
            <p>
              <strong>{soil.data.texture}</strong> — {t('agronomyAg4.soilPh')} {soil.data.ph}
            </p>
            <p className="muted">
              {t('agronomyAg4.soilClay')} {soil.data.clayPct}% · {t('agronomyAg4.soilSand')}{' '}
              {soil.data.sandPct}% · {t('agronomyAg4.soilSilt')} {soil.data.siltPct}%
            </p>
            <p className="muted">
              {t('agronomyAg4.soilWater')}: {soil.data.rootZoneWaterMm} mm ·{' '}
              {t('agronomyAg4.soilOrganic')}: {soil.data.organicCarbonGKg} g/kg
            </p>
            <p>
              {basisBadge(soil.data.basis, t)}{' '}
              <StatusBadge tone={soil.data.calibration.status === 'field_calibrated' ? 'success' : 'warning'}>
                {soil.data.calibration.status === 'field_calibrated'
                  ? t('agronomy.calibrationField')
                  : t('agronomy.calibrationLiterature')}
              </StatusBadge>
            </p>
          </div>
        ) : null}
      </QueryState>
    </Card>
  );
}

export function Ag4SeasonalCard({ point }: { point?: { lat: number; long: number } }) {
  const { t } = useT();
  const outlook = useApiQuery(point ? `agronomy:ag4:seasonal:${point.lat}:${point.long}` : null, () =>
    fetchSeasonalOutlook({ lat: point!.lat, long: point!.long, months: 4 }).then((res) => res.data)
  );
  return (
    <Card title={t('agronomyAg4.seasonalTitle')}>
      <p className="small muted">{t('agronomyAg4.seasonalNote')}</p>
      <QueryState isLoading={outlook.isLoading} error={outlook.error} data={outlook.data} onRetry={outlook.refresh}>
        {outlook.data ? (
          <div className="small">
            <p>
              {basisBadge(outlook.data.basis, t)}{' '}
              {/* The API always reports skill 'low' for tropical seasonal
                  outlooks — the label must stay visible, never hidden. */}
              <StatusBadge tone="warning">{t('agronomyAg4.seasonalSkill')}</StatusBadge>
            </p>
            <table className="small">
              <thead>
                <tr>
                  <th>{t('agronomyAg4.seasonalMonth')}</th>
                  <th>°C</th>
                  <th>{t('agronomy.forecastRain')}</th>
                </tr>
              </thead>
              <tbody>
                {outlook.data.months.map((month) => (
                  <tr key={month.month}>
                    <td>{month.month}</td>
                    <td>{Math.round(month.tempMeanC)}</td>
                    <td>{month.precipitationMm} mm</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </QueryState>
    </Card>
  );
}

export function Ag4NdviCard({ point }: { point?: { lat: number; long: number } }) {
  const { t } = useT();
  const ndvi = useApiQuery(point ? `agronomy:ag4:ndvi:${point.lat}:${point.long}` : null, () =>
    fetchNdviHealth({ lat: point!.lat, long: point!.long, days: 60 }).then((res) => res.data)
  );
  const statusLabel = (status: 'healthy' | 'watch' | 'stress') =>
    status === 'healthy'
      ? t('agronomyAg4.ndviStatusHealthy')
      : status === 'watch'
        ? t('agronomyAg4.ndviStatusWatch')
        : t('agronomyAg4.ndviStatusStress');
  return (
    <Card title={t('agronomyAg4.ndviTitle')}>
      <p className="small muted">{t('agronomyAg4.ndviNote')}</p>
      <QueryState isLoading={ndvi.isLoading} error={ndvi.error} data={ndvi.data} onRetry={ndvi.refresh}>
        {ndvi.data ? (
          <div className="small">
            <p>
              <StatusBadge
                tone={
                  ndvi.data.assessment.status === 'healthy'
                    ? 'success'
                    : ndvi.data.assessment.status === 'watch'
                      ? 'warning'
                      : 'critical'
                }
              >
                {statusLabel(ndvi.data.assessment.status)}
              </StatusBadge>{' '}
              {basisBadge(ndvi.data.basis, t)}
            </p>
            <p className="muted">
              {t('agronomyAg4.ndviMean')}: {ndvi.data.assessment.mean.toFixed(2)} ·{' '}
              {t('agronomyAg4.ndviLatest')}: {ndvi.data.assessment.latest.toFixed(2)} ·{' '}
              {t('agronomyAg4.ndviTrend')}: {ndvi.data.assessment.trend >= 0 ? '+' : ''}
              {ndvi.data.assessment.trend.toFixed(3)}
            </p>
          </div>
        ) : null}
      </QueryState>
    </Card>
  );
}

const PHOTO_CROPS = ['', 'maize', 'cassava', 'cowpea', 'rice', 'sorghum', 'yam', 'tomato'] as const;

/** Reads a picked image file as raw base64 (data-URL prefix stripped). */
function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read failed'));
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

export function Ag4PestPhotoCard() {
  const { t } = useT();
  const [file, setFile] = useState<File | undefined>(undefined);
  const [fileName, setFileName] = useState('');
  const [crop, setCrop] = useState<string>('');
  const [reading, setReading] = useState(false);
  const diagnosis = useApiMutation<{ imageBase64: string; crop?: string }, PestDiagnosisResult>({
    mutationFn: (input) => diagnosePestImage(input).then((res) => res.data)
  });

  const submit = async () => {
    if (!file) return;
    setReading(true);
    try {
      const imageBase64 = await readFileAsBase64(file);
      await diagnosis.mutate(crop ? { imageBase64, crop } : { imageBase64 });
    } finally {
      setReading(false);
    }
  };

  return (
    <Card title={t('agronomyAg4.pestPhotoTitle')}>
      <p className="small muted">{t('agronomyAg4.pestPhotoNote')}</p>
      <div className="form-grid">
        <Field id="ag4-photo" label={t('agronomyAg4.pestPhotoPick')}>
          <input
            id="ag4-photo"
            type="file"
            accept="image/*"
            onChange={(event) => {
              const picked = event.target.files?.[0];
              setFile(picked);
              setFileName(picked?.name ?? '');
            }}
          />
        </Field>
        <Field id="ag4-photo-crop" label={t('agronomyAg4.pestPhotoCrop')}>
          <Select value={crop} onChange={(event) => setCrop(event.target.value)}>
            {PHOTO_CROPS.map((option) => (
              <option key={option} value={option}>
                {option || '—'}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <button
        type="button"
        className="btn btn-primary"
        disabled={!file || reading || diagnosis.status === 'pending'}
        onClick={() => void submit()}
      >
        {reading ? t('agronomyAg4.pestPhotoReading') : t('agronomyAg4.pestPhotoAction')}
      </button>
      {!file && fileName === '' ? <p className="small muted">{t('agronomyAg4.pestPhotoEmpty')}</p> : null}
      {diagnosis.status === 'error' ? <p className="small muted">{t('agronomy.loadError')}</p> : null}
      {diagnosis.data ? (
        <div className="small">
          <p>
            <strong>{t('agronomyAg4.pestPhotoResult')}</strong> {basisBadge(diagnosis.data.basis, t)}
          </p>
          {diagnosis.data.candidates.length === 0 ? (
            <p>{t('agronomyAg4.pestPhotoNoMatch')}</p>
          ) : (
            diagnosis.data.candidates.map((candidate) => (
              <p key={candidate.pestId}>
                {candidate.pestName} —{' '}
                {t('agronomyAg4.pestPhotoConfidence', { pct: Math.round(candidate.confidence * 100) })}
              </p>
            ))
          )}
          {/* Honesty: a photo match is never a final diagnosis. */}
          <p>
            <StatusBadge tone="warning">{t('agronomyAg4.pestPhotoReview')}</StatusBadge>
          </p>
          <p className="muted">{diagnosis.data.reviewNote}</p>
        </div>
      ) : null}
    </Card>
  );
}

export function Ag4CreditReadinessCard() {
  const { t } = useT();
  const [plotId, setPlotId] = useState('');
  const [submitted, setSubmitted] = useState('');
  const readiness = useApiQuery(submitted ? `agronomy:ag4:credit:${submitted}` : null, () =>
    fetchCreditReadiness(submitted).then((res) => res.data)
  );
  const bandLabel = (band: CreditReadinessResult['band']) =>
    band === 'nascent'
      ? t('agronomyAg4.creditBandNascent')
      : band === 'emerging'
        ? t('agronomyAg4.creditBandEmerging')
        : band === 'established'
          ? t('agronomyAg4.creditBandEstablished')
          : t('agronomyAg4.creditBandStrong');
  return (
    <Card title={t('agronomyAg4.creditTitle')}>
      <p className="small muted">{t('agronomyAg4.creditNote')}</p>
      <div className="form-grid">
        <Field id="ag4-credit-plot" label={t('agronomyAg4.creditPlotId')}>
          <TextInput value={plotId} onChange={(event) => setPlotId(event.target.value)} />
        </Field>
      </div>
      <button
        type="button"
        className="btn btn-primary"
        disabled={plotId.trim() === ''}
        onClick={() => setSubmitted(plotId.trim())}
      >
        {t('agronomyAg4.creditAction')}
      </button>
      {!submitted ? <p className="small muted">{t('agronomyAg4.creditEmpty')}</p> : null}
      <QueryState
        isLoading={readiness.isLoading}
        error={readiness.error}
        data={readiness.data}
        onRetry={readiness.refresh}
      >
        {readiness.data ? (
          <div className="small">
            <p>
              <strong>{t('agronomyAg4.creditScore', { score: readiness.data.score })}</strong>{' '}
              <StatusBadge
                tone={
                  readiness.data.band === 'strong' || readiness.data.band === 'established'
                    ? 'success'
                    : readiness.data.band === 'emerging'
                      ? 'warning'
                      : 'neutral'
                }
              >
                {bandLabel(readiness.data.band)}
              </StatusBadge>
            </p>
            <h4 className="small">{t('agronomyAg4.creditFactors')}</h4>
            {readiness.data.factors.map((factor) => (
              <p className="muted" key={factor.factor}>
                {factor.factor}: {factor.points}/{factor.maxPoints} — {factor.note}
              </p>
            ))}
            {/* provenance is always 'advisory_only_not_a_credit_decision' —
                surface it, never hide it. */}
            <p>
              <StatusBadge tone="info">{t('agronomyAg4.creditDisclaimer')}</StatusBadge>
            </p>
          </div>
        ) : null}
      </QueryState>
    </Card>
  );
}
