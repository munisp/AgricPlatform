import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useApiClient } from '../api/context';
import {
  diagnoseAgronomyPestImage,
  fetchAgronomyCreditReadiness,
  fetchAgronomyNdviHealth,
  fetchAgronomySeasonalOutlook,
  fetchAgronomySoilProfile,
  type AgronomyCreditReadiness,
  type AgronomyNdviHealth,
  type AgronomyPestDiagnosis,
  type AgronomySeasonalOutlook,
  type AgronomySoilProfile
} from '../api/endpoints';
import type { GeoPoint } from '../location/location-service';
import {
  Card,
  CardTitle,
  ErrorNotice,
  FormField,
  Muted,
  PrimaryButton,
  SectionCard,
  StatusPill,
  tokens
} from './ui';

/**
 * Wave AG6 — AG4 agronomy surfaces on mobile (soil, NDVI crop health,
 * seasonal outlook, one-tap pest photo, credit readiness). The endpoints
 * shipped in wave AG4 with no mobile UI; these panels close that gap.
 * Honesty rules match the web: the basis pill is always visible, the pest
 * photo result always carries the human-review disclaimer, and the credit
 * readiness card always says it is advice only.
 */

function BasisPill({ basis }: { basis: 'live' | 'stub' }) {
  return (
    <StatusPill
      tone={basis === 'live' ? 'success' : 'warning'}
      label={basis === 'live' ? 'Live data' : 'Demo data'}
    />
  );
}

export function AgronomyAg4Panels({ point }: { point: GeoPoint }) {
  const client = useApiClient();

  const [soil, setSoil] = useState<AgronomySoilProfile | null>(null);
  const [soilError, setSoilError] = useState<string | null>(null);
  const [ndvi, setNdvi] = useState<AgronomyNdviHealth | null>(null);
  const [ndviError, setNdviError] = useState<string | null>(null);
  const [outlook, setOutlook] = useState<AgronomySeasonalOutlook | null>(null);
  const [outlookError, setOutlookError] = useState<string | null>(null);

  const loadAg4 = useCallback(async () => {
    setSoilError(null);
    setNdviError(null);
    setOutlookError(null);
    // Each panel fails independently — one bad source never blanks the rest.
    await Promise.all([
      fetchAgronomySoilProfile(client, { lat: point.lat, long: point.long })
        .then((res) => setSoil(res.data))
        .catch((e) => setSoilError(e instanceof Error ? e.message : 'Could not load the soil profile.')),
      fetchAgronomyNdviHealth(client, { lat: point.lat, long: point.long, days: 60 })
        .then((res) => setNdvi(res.data))
        .catch((e) => setNdviError(e instanceof Error ? e.message : 'Could not load crop health.')),
      fetchAgronomySeasonalOutlook(client, { lat: point.lat, long: point.long, months: 4 })
        .then((res) => setOutlook(res.data))
        .catch((e) => setOutlookError(e instanceof Error ? e.message : 'Could not load the season outlook.'))
    ]);
  }, [client, point]);

  useEffect(() => {
    void loadAg4();
  }, [loadAg4]);

  const ndviTone =
    ndvi?.assessment.status === 'healthy'
      ? 'success'
      : ndvi?.assessment.status === 'watch'
        ? 'warning'
        : 'critical';

  return (
    <>
      <SectionCard kicker="Soil" title="Soil profile">
        {soilError ? <ErrorNotice message={soilError} onRetry={() => void loadAg4()} /> : null}
        {soil ? (
          <Card>
            <CardTitle>
              {soil.texture} — pH {soil.ph}
            </CardTitle>
            <Muted>
              Root-zone water: {soil.rootZoneWaterMm} mm · organic carbon {soil.organicCarbonGKg} g/kg
            </Muted>
            <BasisPill basis={soil.basis} />
          </Card>
        ) : !soilError ? (
          <ActivityIndicator />
        ) : null}
      </SectionCard>

      <SectionCard kicker="Satellite" title="Crop health (NDVI)">
        {ndviError ? <ErrorNotice message={ndviError} onRetry={() => void loadAg4()} /> : null}
        {ndvi ? (
          <Card>
            <StatusPill tone={ndviTone} label={ndvi.assessment.status} />
            <Muted>
              Average NDVI {ndvi.assessment.mean.toFixed(2)} · latest {ndvi.assessment.latest.toFixed(2)} ·
              trend {ndvi.assessment.trend >= 0 ? '+' : ''}
              {ndvi.assessment.trend.toFixed(3)}
            </Muted>
            <BasisPill basis={ndvi.basis} />
          </Card>
        ) : !ndviError ? (
          <ActivityIndicator />
        ) : null}
      </SectionCard>

      <SectionCard kicker="Season" title="Season outlook">
        <Muted>Guidance only — seasonal skill is low in the tropics.</Muted>
        {outlookError ? <ErrorNotice message={outlookError} onRetry={() => void loadAg4()} /> : null}
        {outlook ? (
          <Card>
            {outlook.months.map((month) => (
              <Muted key={month.month}>
                {month.month} — {Math.round(month.tempMeanC)}°C · rain {month.precipitationMm} mm
              </Muted>
            ))}
            <BasisPill basis={outlook.basis} />
          </Card>
        ) : !outlookError ? (
          <ActivityIndicator />
        ) : null}
      </SectionCard>

      <PestPhotoPanel />
      <CreditReadinessPanel />
    </>
  );
}

/** One-tap pest photo: camera → base64 → diagnosis (human review pending). */
function PestPhotoPanel() {
  const client = useApiClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AgronomyPestDiagnosis | null>(null);

  const snapAndDiagnose = useCallback(async () => {
    setError(null);
    setResult(null);
    setBusy(true);
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setError('Camera permission is off. Allow the camera to photograph a sick crop.');
        return;
      }
      const shot = await ImagePicker.launchCameraAsync({
        // Small payload: the diagnosis runs on the image content, not on
        // resolution; 0.4 keeps uploads usable on 2G/3G.
        quality: 0.4,
        base64: true,
        allowsEditing: false
      });
      if (shot.canceled || !shot.assets?.[0]?.base64) {
        return; // user backed out — nothing to do, no error
      }
      const res = await diagnoseAgronomyPestImage(client, {
        imageBase64: shot.assets[0].base64
      });
      setResult(res.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not check the photo.');
    } finally {
      setBusy(false);
    }
  }, [client]);

  return (
    <SectionCard kicker="Pests" title="Pest photo check">
      <Muted>Snap the sick crop. A person reviews every result — a photo match is never final.</Muted>
      <PrimaryButton
        label={busy ? 'Checking photo…' : '📷 Take a pest photo'}
        onPress={() => void snapAndDiagnose()}
      />
      {error ? <ErrorNotice message={error} /> : null}
      {result ? (
        <Card>
          <CardTitle>Best matches</CardTitle>
          {result.candidates.length === 0 ? (
            <Muted>No match found.</Muted>
          ) : (
            result.candidates.map((candidate) => (
              <Muted key={candidate.pestId}>
                {candidate.pestName} — match {Math.round(candidate.confidence * 100)}%
              </Muted>
            ))
          )}
          <StatusPill tone="warning" label="Agronomist review pending — not a final diagnosis" />
          <Muted>{result.reviewNote}</Muted>
          <BasisPill basis={result.basis} />
        </Card>
      ) : null}
    </SectionCard>
  );
}

/** Credit readiness: advisory-only score breakdown for one plot. */
function CreditReadinessPanel() {
  const client = useApiClient();
  const [plotId, setPlotId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AgronomyCreditReadiness | null>(null);

  const check = useCallback(async () => {
    const trimmed = plotId.trim();
    if (!trimmed) return;
    setError(null);
    setResult(null);
    setBusy(true);
    try {
      const res = await fetchAgronomyCreditReadiness(client, trimmed);
      setResult(res.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not check credit readiness.');
    } finally {
      setBusy(false);
    }
  }, [client, plotId]);

  return (
    <SectionCard kicker="Credit" title="Credit readiness">
      <Muted>See what helps your loan case. Advice only — not a loan decision.</Muted>
      <FormField label="Plot ID">
        <TextInput
          accessibilityLabel="Plot ID"
          value={plotId}
          onChangeText={setPlotId}
          style={styles.input}
          autoCapitalize="none"
        />
      </FormField>
      <View style={styles.buttonRow}>
        <PrimaryButton label={busy ? 'Checking…' : 'Check readiness'} onPress={() => void check()} />
      </View>
      {error ? <ErrorNotice message={error} /> : null}
      {result ? (
        <Card>
          <CardTitle>
            Score {result.score} of 100 — {result.band}
          </CardTitle>
          {result.factors.map((factor) => (
            <Muted key={factor.factor}>
              {factor.factor}: {factor.points}/{factor.maxPoints} — {factor.note}
            </Muted>
          ))}
          <StatusPill tone="info" label="Advice only — not a credit decision" />
        </Card>
      ) : null}
    </SectionCard>
  );
}

const styles = StyleSheet.create({
  input: {
    borderWidth: 1,
    borderColor: tokens.colors.line,
    borderRadius: tokens.radius.s,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: tokens.colors.card,
    marginBottom: 12
  },
  buttonRow: { marginBottom: 4 }
});
