'use client';

import { useMemo, useState } from 'react';
import {
  fetchAgronomyForecast,
  fetchAgronomyWeatherStatus,
  fetchAgronomyZone,
  fetchGeoIdStatus,
  type GeoIdRegistration,
  fetchPestCatalogue,
  fetchPestRisk,
  fetchSprayWindows,
  fetchThiAlerts,
  fetchUavConditions,
  fetchWaterNeed,
  registerAgronomyGeoId
} from '@/lib/api/agronomy-endpoints';
import { useApiMutation, useApiQuery } from '@/lib/api/hooks';
import { useT } from '@/lib/i18n';
import { Card, StatusBadge } from '@/components/ui';
import { QueryState } from '@/components/api-state';
import { Field, Select, TextInput } from '@/components/forms';

/** Default point: Zaria, Kaduna (Northern Guinea savanna). */
const DEFAULT_LAT = 11.08;
const DEFAULT_LONG = 7.72;

const CROPS = [
  'maize',
  'cassava',
  'cowpea',
  'rice',
  'sorghum',
  'millet',
  'groundnut',
  'soybean',
  'yam',
  'tomato'
] as const;

function basisTone(basis: string | undefined) {
  return basis === 'live' ? ('success' as const) : ('warning' as const);
}

function severityTone(severity: string) {
  if (severity === 'severe' || severity === 'critical' || severity === 'high') return 'critical' as const;
  if (severity === 'moderate' || severity === 'minor' || severity === 'marginal') return 'warning' as const;
  if (severity === 'poor' || severity === 'no-fly') return 'critical' as const;
  return 'success' as const;
}

/**
 * Shared location inputs: one lat/long pair drives the zone report, the
 * weather panels, irrigation and pest risk. Kept controlled at page level
 * so a coordinator can later prefill from a selected farm plot.
 */
export function useAgronomyPoint() {
  const [lat, setLat] = useState(String(DEFAULT_LAT));
  const [long, setLong] = useState(String(DEFAULT_LONG));
  const point = useMemo(() => {
    const la = Number(lat);
    const lo = Number(long);
    if (!Number.isFinite(la) || !Number.isFinite(lo)) return undefined;
    if (la < -90 || la > 90 || lo < -180 || lo > 180) return undefined;
    return { lat: la, long: lo };
  }, [lat, long]);
  return { lat, long, setLat, setLong, point };
}

export function AgronomyLocationCard({
  lat,
  long,
  setLat,
  setLong,
  point
}: ReturnType<typeof useAgronomyPoint>) {
  const { t } = useT();
  const zone = useApiQuery(point ? `agronomy:zone:${point.lat}` : null, () =>
    fetchAgronomyZone(point!.lat).then((res) => res.data)
  );
  return (
    <Card title={t('agronomy.locationTitle')}>
      <p className="small muted">{t('agronomy.locationNote')}</p>
      <div className="form-grid">
        <Field id="ag-lat" label={t('agronomy.latitude')}>
          <TextInput value={lat} onChange={(e) => setLat(e.target.value)} inputMode="decimal" />
        </Field>
        <Field id="ag-long" label={t('agronomy.longitude')}>
          <TextInput value={long} onChange={(e) => setLong(e.target.value)} inputMode="decimal" />
        </Field>
      </div>
      <QueryState isLoading={zone.isLoading} error={zone.error} data={zone.data} onRetry={zone.refresh}>
        {zone.data ? (
          <div className="small">
            <p>
              <strong>{zone.data.info.label}</strong> — {zone.data.info.examples}
            </p>
            <p className="muted">
              {zone.data.seasonWindows.monoModal
                ? t('agronomy.zoneSeasonMono', {
                    start: zone.data.seasonWindows.wetStartMonth,
                    end: zone.data.seasonWindows.wetEndMonth
                  })
                : t('agronomy.zoneSeasonBi', {
                    start: zone.data.seasonWindows.wetStartMonth,
                    end: zone.data.seasonWindows.wetEndMonth,
                    secondStart: zone.data.seasonWindows.secondWetStartMonth ?? 0,
                    secondEnd: zone.data.seasonWindows.secondWetEndMonth ?? 0
                  })}
              {' · '}
              {t('agronomy.zoneRainfall', {
                min: zone.data.info.rainfallBandMm[0],
                max: zone.data.info.rainfallBandMm[1]
              })}
            </p>
            <StatusBadge tone={zone.data.calibration.status === 'field_calibrated' ? 'success' : 'warning'}>
              {zone.data.calibration.status === 'field_calibrated'
                ? t('agronomy.calibrationField')
                : t('agronomy.calibrationLiterature')}
            </StatusBadge>
          </div>
        ) : null}
      </QueryState>
    </Card>
  );
}

export function AgronomyWeatherCard({ point }: { point?: { lat: number; long: number } }) {
  const { t, locale } = useT();
  const status = useApiQuery('agronomy:weather:status', () =>
    fetchAgronomyWeatherStatus().then((res) => res.data)
  );
  const ready = point !== undefined && status.data !== undefined && status.data.healthy;
  const key = ready ? `agronomy:thi:${point.lat}:${point.long}:${locale}` : null;
  const thi = useApiQuery(key, () =>
    fetchThiAlerts({ lat: point!.lat, long: point!.long, locale }).then((res) => res.data)
  );
  const spray = useApiQuery(ready ? `agronomy:spray:${point.lat}:${point.long}:${locale}` : null, () =>
    fetchSprayWindows({ lat: point!.lat, long: point!.long, locale }).then((res) => res.data)
  );
  const uav = useApiQuery(ready ? `agronomy:uav:${point.lat}:${point.long}:${locale}` : null, () =>
    fetchUavConditions({ lat: point!.lat, long: point!.long, locale }).then((res) => res.data)
  );
  const forecast = useApiQuery(ready ? `agronomy:forecast:${point.lat}:${point.long}` : null, () =>
    fetchAgronomyForecast({ lat: point!.lat, long: point!.long, days: 5 }).then((res) => res.data)
  );

  const notConfigured = status.data !== undefined && !status.data.healthy;
  return (
    <Card title={t('agronomy.weatherTitle')}>
      <QueryState isLoading={status.isLoading} error={status.error} data={status.data} onRetry={status.refresh}>
        {notConfigured ? (
          <>
            <p className="small muted">{t('agronomy.weatherNotConfiguredNote')}</p>
            <p className="small muted">{status.data?.detail}</p>
          </>
        ) : (
          <>
            <p>
              <StatusBadge tone={basisTone(forecast.data?.basis ?? thi.data?.basis)}>
                {(forecast.data?.basis ?? thi.data?.basis) === 'live'
                  ? t('agronomy.weatherLive')
                  : t('agronomy.weatherStub')}
              </StatusBadge>{' '}
              <span className="small muted">{forecast.data?.source ?? thi.data?.source}</span>
            </p>
            <QueryState isLoading={forecast.isLoading} error={forecast.error} data={forecast.data} onRetry={forecast.refresh}>
              {forecast.data ? (
                <table className="small">
                  <thead>
                    <tr>
                      <th>{t('agronomy.forecastTitle')}</th>
                      <th>°C</th>
                      <th>{t('agronomy.forecastRain')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {forecast.data.days.map((d) => (
                      <tr key={d.date}>
                        <td>{d.date}</td>
                        <td>
                          {Math.round(d.tempMinC)}–{Math.round(d.tempMaxC)}
                        </td>
                        <td>{d.precipitationMm} mm</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </QueryState>
            <h4 className="small">{t('agronomy.thiTitle')}</h4>
            <QueryState isLoading={thi.isLoading} error={thi.error} data={thi.data} onRetry={thi.refresh}>
              {thi.data
                ? thi.data.alerts.map((a) => (
                    <p className="small" key={a.date}>
                      <StatusBadge tone={severityTone(a.severity)}>{a.severity}</StatusBadge> {a.date} — THI{' '}
                      {a.thi}. {a.advice}
                    </p>
                  ))
                : null}
            </QueryState>
            <h4 className="small">{t('agronomy.sprayTitle')}</h4>
            <QueryState isLoading={spray.isLoading} error={spray.error} data={spray.data} onRetry={spray.refresh}>
              {spray.data
                ? spray.data.days.map((d) => (
                    <p className="small" key={d.date}>
                      <StatusBadge tone={severityTone(d.verdict)}>{d.verdict}</StatusBadge> {d.date} — {d.advice}
                    </p>
                  ))
                : null}
            </QueryState>
            <h4 className="small">{t('agronomy.uavTitle')}</h4>
            <QueryState isLoading={uav.isLoading} error={uav.error} data={uav.data} onRetry={uav.refresh}>
              {uav.data
                ? uav.data.days.map((d) => (
                    <p className="small" key={d.date}>
                      <StatusBadge tone={severityTone(d.verdict)}>{d.verdict}</StatusBadge> {d.date} — {d.advice}
                    </p>
                  ))
                : null}
            </QueryState>
          </>
        )}
      </QueryState>
    </Card>
  );
}

export function AgronomyIrrigationCard({ point }: { point?: { lat: number; long: number } }) {
  const { t, locale } = useT();
  const [crop, setCrop] = useState<string>(CROPS[0]);
  const [plantedAt, setPlantedAt] = useState('');
  const [area, setArea] = useState('1');
  const [submitted, setSubmitted] = useState(false);

  const ready = submitted && point !== undefined && plantedAt !== '';
  const result = useApiQuery(
    ready ? `agronomy:water:${point.lat}:${point.long}:${crop}:${plantedAt}:${area}:${locale}` : null,
    () =>
      fetchWaterNeed({
        lat: point!.lat,
        long: point!.long,
        crop,
        plantedAt,
        areaHectares: Number(area) || 1,
        locale
      }).then((res) => res.data)
  );

  return (
    <Card title={t('agronomy.irrigationTitle')}>
      <div className="form-grid">
        <Field id="ag-crop" label={t('agronomy.irrigationCrop')}>
          <Select value={crop} onChange={(e) => { setCrop(e.target.value); setSubmitted(false); }}>
            {CROPS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="ag-planted" label={t('agronomy.irrigationPlantedAt')}>
          <TextInput
            type="date"
            value={plantedAt}
            onChange={(e) => { setPlantedAt(e.target.value); setSubmitted(false); }}
          />
        </Field>
        <Field id="ag-area" label={t('agronomy.irrigationArea')}>
          <TextInput
            value={area}
            inputMode="decimal"
            onChange={(e) => { setArea(e.target.value); setSubmitted(false); }}
          />
        </Field>
      </div>
      <button type="button" className="btn btn-primary" disabled={!point || !plantedAt} onClick={() => setSubmitted(true)}>
        {t('agronomy.irrigationAction')}
      </button>
      {!ready ? <p className="small muted">{t('agronomy.irrigationEmpty')}</p> : null}
      <QueryState isLoading={result.isLoading} error={result.error} data={result.data} onRetry={result.refresh}>
        {result.data ? (
          <div className="small">
            <p>
              <strong>{result.data.advice}</strong>
            </p>
            <p className="muted">
              {t('agronomy.irrigationTotal', {
                mm: result.data.totals.netIrrigationMm,
                litres: result.data.totals.netIrrigationLitres
              })}
            </p>
            <StatusBadge tone={basisTone(result.data.basis)}>
              {result.data.basis === 'live' ? t('agronomy.weatherLive') : t('agronomy.weatherStub')}
            </StatusBadge>{' '}
            <StatusBadge tone="warning">{t('agronomy.calibrationDefaults')}</StatusBadge>
            <p className="muted">{result.data.calibration.provenance.citation}</p>
          </div>
        ) : null}
      </QueryState>
    </Card>
  );
}

export function AgronomyPestCard({ point }: { point?: { lat: number; long: number } }) {
  const { t, locale } = useT();
  const catalogue = useApiQuery('agronomy:pest:catalogue', () =>
    fetchPestCatalogue().then((res) => res.data)
  );
  const [pest, setPest] = useState('');
  const chosen = pest || catalogue.data?.[0]?.id || '';
  const ready = point !== undefined && chosen !== '';
  const result = useApiQuery(
    ready ? `agronomy:pest:${point.lat}:${point.long}:${chosen}:${locale}` : null,
    () => fetchPestRisk({ lat: point!.lat, long: point!.long, pest: chosen, locale }).then((res) => res.data)
  );

  return (
    <Card title={t('agronomy.pestTitle')}>
      <QueryState isLoading={catalogue.isLoading} error={catalogue.error} data={catalogue.data} onRetry={catalogue.refresh}>
        {catalogue.data ? (
          <>
            <p className="small muted">{t('agronomy.pestCatalogueNote', { count: catalogue.data.length })}</p>
            <Field id="ag-pest" label={t('agronomy.pestSelect')}>
              <Select value={chosen} onChange={(e) => setPest(e.target.value)}>
                {catalogue.data.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        ) : null}
      </QueryState>
      {!point ? <p className="small muted">{t('agronomy.pestEmpty')}</p> : null}
      <QueryState isLoading={result.isLoading} error={result.error} data={result.data} onRetry={result.refresh}>
        {result.data ? (
          <div className="small">
            <p>
              <StatusBadge tone={severityTone(result.data.severity)}>{result.data.severity}</StatusBadge>{' '}
              <strong>{result.data.pestName}</strong>
            </p>
            <p>{result.data.severityAdvice}</p>
            <p className="muted">
              {t('agronomy.pestStage')}: {result.data.currentStage}
              {result.data.nextStage?.etaDays !== undefined
                ? ` · ${t('agronomy.pestNext', { days: result.data.nextStage.etaDays })}`
                : ''}
            </p>
            <p className="muted">{result.data.riskNote}</p>
            <StatusBadge tone="warning">{t('agronomy.reviewPending')}</StatusBadge>
          </div>
        ) : null}
      </QueryState>
    </Card>
  );
}

export function AgronomyGeoIdCard() {
  const { t } = useT();
  const status = useApiQuery('agronomy:geoid:status', () => fetchGeoIdStatus().then((res) => res.data));
  const [plotId, setPlotId] = useState('');
  const registration = useApiMutation<{ plotId: string }, GeoIdRegistration>({
    mutationFn: (input) => registerAgronomyGeoId(input).then((res) => res.data)
  });

  return (
    <Card title={t('agronomy.geoidTitle')}>
      <p className="small muted">{t('agronomy.geoidNote')}</p>
      <QueryState isLoading={status.isLoading} error={status.error} data={status.data} onRetry={status.refresh}>
        {status.data ? (
          <p className="small muted">
            {status.data.driver} — {status.data.detail}
          </p>
        ) : null}
      </QueryState>
      <div className="form-grid">
        <Field id="ag-plot" label={t('agronomy.geoidPlotId')}>
          <TextInput value={plotId} onChange={(e) => setPlotId(e.target.value)} />
        </Field>
      </div>
      <button
        type="button"
        className="btn btn-primary"
        disabled={plotId.trim() === '' || registration.status === 'pending'}
        onClick={() => void registration.mutate({ plotId: plotId.trim() })}
      >
        {t('agronomy.geoidAction')}
      </button>
      {registration.status === 'error' ? (
        <p className="small muted">{t('agronomy.loadError')}</p>
      ) : null}
      {registration.data ? (
        <p className="small">
          <StatusBadge tone={basisTone(registration.data.basis)}>{registration.data.basis}</StatusBadge>{' '}
          {t('agronomy.geoidResult', { id: registration.data.geoid.slice(0, 16) + '…' })}
        </p>
      ) : null}
    </Card>
  );
}
