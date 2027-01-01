import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useApiClient } from '../api/context';
import {
  fetchAgronomyPestCatalogue,
  fetchAgronomyPestRisk,
  fetchAgronomySprayWindows,
  fetchAgronomyThiAlerts,
  fetchAgronomyWaterNeed,
  type AgronomyPestRisk,
  type AgronomySprayDay,
  type AgronomyThiAlert,
  type AgronomyWaterNeed
} from '../api/endpoints';
import type { GeoPoint, LocationService } from '../location/location-service';
import { AgronomyAg4Panels } from './AgronomyAg4Panels';
import {
  Card,
  CardTitle,
  ErrorNotice,
  FormField,
  Loading,
  Muted,
  PrimaryButton,
  SectionCard,
  StatusPill,
  tokens
} from './ui';

const styles = StyleSheet.create({
  container: { padding: 16, backgroundColor: tokens.colors.sand100 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  input: {
    borderWidth: 1,
    borderColor: tokens.colors.line,
    borderRadius: tokens.radius.s,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: tokens.colors.card,
    marginBottom: 12
  },
  pestButton: { marginBottom: 8 }
});

/** Fallback point when GPS is unavailable: Zaria (Northern Guinea savanna). */
const DEFAULT_POINT: GeoPoint = { lat: 11.08, long: 7.72 };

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

type Tone = 'success' | 'warning' | 'critical' | 'info' | 'neutral';

function severityTone(severity: string): Tone {
  if (severity === 'severe' || severity === 'critical' || severity === 'high' || severity === 'poor') {
    return 'critical';
  }
  if (severity === 'moderate' || severity === 'minor' || severity === 'marginal') return 'warning';
  return 'success';
}

/**
 * Agronomy advisor (waves AG1+AG2): heat-stress alerts, spray windows,
 * FAO-56 irrigation water need and GDD pest risk for the farmer's
 * position. The basis pill always says whether the data is a live
 * forecast or demo data — never implied.
 */
export function AgronomyScreen({ locationService }: { locationService?: LocationService }) {
  const client = useApiClient();
  const [point, setPoint] = useState<GeoPoint>(DEFAULT_POINT);
  const [usedGps, setUsedGps] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [basis, setBasis] = useState<'live' | 'stub' | null>(null);
  const [thi, setThi] = useState<AgronomyThiAlert[]>([]);
  const [spray, setSpray] = useState<AgronomySprayDay[]>([]);

  const [crop, setCrop] = useState<(typeof CROPS)[number]>('maize');
  const [plantedAt, setPlantedAt] = useState('');
  const [water, setWater] = useState<AgronomyWaterNeed | null>(null);
  const [waterError, setWaterError] = useState<string | null>(null);

  const [pests, setPests] = useState<{ id: string; name: string }[]>([]);
  const [pestId, setPestId] = useState('');
  const [pestRisk, setPestRisk] = useState<AgronomyPestRisk | null>(null);
  const [pestError, setPestError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let p = DEFAULT_POINT;
      if (locationService) {
        try {
          p = await locationService.getCurrentPoint();
          setUsedGps(true);
        } catch {
          // GPS denied/unavailable — fall back to the default point and say so.
          setUsedGps(false);
        }
      }
      setPoint(p);
      const [thiRes, sprayRes, catalogueRes] = await Promise.all([
        fetchAgronomyThiAlerts(client, { lat: p.lat, long: p.long }),
        fetchAgronomySprayWindows(client, { lat: p.lat, long: p.long }),
        fetchAgronomyPestCatalogue(client)
      ]);
      setBasis(thiRes.data.basis);
      setThi(thiRes.data.alerts);
      setSpray(sprayRes.data.days);
      setPests(catalogueRes.data.map((e) => ({ id: e.id, name: e.name })));
      if (!pestId && catalogueRes.data.length > 0) setPestId(catalogueRes.data[0].id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load agronomy data.');
    } finally {
      setLoading(false);
    }
  }, [client, locationService]);

  useEffect(() => {
    void load();
  }, [load]);

  const checkWater = useCallback(async () => {
    setWaterError(null);
    setWater(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(plantedAt)) {
      setWaterError('Enter the planting date as YYYY-MM-DD.');
      return;
    }
    try {
      const res = await fetchAgronomyWaterNeed(client, {
        lat: point.lat,
        long: point.long,
        crop,
        plantedAt
      });
      setWater(res.data);
    } catch (e) {
      setWaterError(e instanceof Error ? e.message : 'Could not calculate the water need.');
    }
  }, [client, point, crop, plantedAt]);

  const checkPest = useCallback(async () => {
    setPestError(null);
    setPestRisk(null);
    if (!pestId) return;
    try {
      const res = await fetchAgronomyPestRisk(client, { lat: point.lat, long: point.long, pest: pestId });
      setPestRisk(res.data);
    } catch (e) {
      setPestError(e instanceof Error ? e.message : 'Could not assess the pest risk.');
    }
  }, [client, point, pestId]);

  if (loading) return <Loading />;
  if (error) return <ErrorNotice message={error} onRetry={() => void load()} />;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <SectionCard kicker="Agronomy" title="Field advisor">
        <Muted>
          Point: {point.lat.toFixed(2)}, {point.long.toFixed(2)}
          {usedGps ? ' (GPS)' : ' (default — GPS off)'}
        </Muted>
        {basis ? (
          <StatusPill
            tone={basis === 'live' ? 'success' : 'warning'}
            label={basis === 'live' ? 'Live forecast' : 'Demo data'}
          />
        ) : null}
      </SectionCard>

      <SectionCard kicker="Livestock" title="Heat-stress alerts">
        {thi.map((a) => (
          <Card key={a.date}>
            <CardTitle>
              {a.date} — THI {a.thi}
            </CardTitle>
            <StatusPill tone={severityTone(a.severity)} label={a.severity} />
            <Muted>{a.advice}</Muted>
          </Card>
        ))}
      </SectionCard>

      <SectionCard kicker="Crop protection" title="Spray windows">
        {spray.map((d) => (
          <Card key={d.date}>
            <CardTitle>{d.date}</CardTitle>
            <StatusPill tone={severityTone(d.verdict)} label={d.verdict} />
            <Muted>{d.advice}</Muted>
          </Card>
        ))}
      </SectionCard>

      <SectionCard kicker="Irrigation" title="Water need this week">
        <View style={styles.chipRow}>
          {CROPS.map((c) => (
            <PrimaryButton key={c} label={c === crop ? `✓ ${c}` : c} onPress={() => setCrop(c)} />
          ))}
        </View>
        <FormField label="Planting date (YYYY-MM-DD)">
          <TextInput
            accessibilityLabel="Planting date"
            placeholder="2026-05-01"
            value={plantedAt}
            onChangeText={setPlantedAt}
            style={styles.input}
            autoCapitalize="none"
            keyboardType="numbers-and-punctuation"
          />
        </FormField>
        <PrimaryButton label="Calculate water need" onPress={() => void checkWater()} />
        {waterError ? <ErrorNotice message={waterError} /> : null}
        {water ? (
          <Card>
            <CardTitle>{water.crop}</CardTitle>
            <Muted>{water.advice}</Muted>
            <Muted>
              Total: {water.totals.netIrrigationMm} mm ({water.totals.netIrrigationLitres} litres)
            </Muted>
            <StatusPill
              tone={water.basis === 'live' ? 'success' : 'warning'}
              label={water.basis === 'live' ? 'Live forecast' : 'Demo data'}
            />
            <Muted>Zone: {water.zone} · calibration: {water.calibration.status}</Muted>
          </Card>
        ) : null}
      </SectionCard>

      <SectionCard kicker="Pests" title="Pest risk">
        {pests.map((p) => (
          <View key={p.id} style={styles.pestButton}>
            <PrimaryButton label={p.id === pestId ? `✓ ${p.name}` : p.name} onPress={() => setPestId(p.id)} />
          </View>
        ))}
        <PrimaryButton label="Assess risk" onPress={() => void checkPest()} />
        {pestError ? <ErrorNotice message={pestError} /> : null}
        {pestRisk ? (
          <Card>
            <CardTitle>{pestRisk.pestName}</CardTitle>
            <StatusPill tone={severityTone(pestRisk.severity)} label={pestRisk.severity} />
            <Muted>{pestRisk.severityAdvice}</Muted>
            <Muted>
              Stage now: {pestRisk.currentStage}
              {pestRisk.nextStage?.etaDays !== undefined
                ? ` · next stage in ~${pestRisk.nextStage.etaDays} days`
                : ''}
            </Muted>
            <Muted>Calibration: {pestRisk.calibration.status} — agronomist review pending</Muted>
          </Card>
        ) : null}
      </SectionCard>

      {/* Wave AG6: AG4 surfaces (soil, NDVI, outlook, pest photo, credit
          readiness) on the same point as the advisor above. */}
      <AgronomyAg4Panels point={point} />
    </ScrollView>
  );
}
