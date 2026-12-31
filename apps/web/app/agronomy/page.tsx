import type { Metadata } from 'next';
import { PageHeader, Section } from '@/components/ui';
import { AgronomyDashboard } from '@/components/agronomy-dashboard';

export const metadata: Metadata = {
  title: 'Agronomy',
  description:
    'Live weather, heat-stress alerts, spray windows, FAO-56 irrigation water need, pest risk and GeoID field registration — Nigerian zone-aware agronomy.'
};

export default function AgronomyPage() {
  return (
    <div className="container">
      <PageHeader
        kicker="Agronomy"
        title="Weather, water and pest decisions"
        description="Live forecasts, heat-stress alerts, spray windows, irrigation water need and pest risk for your fields — zone-aware for Nigeria."
      />

      <Section kicker="Field" title="Location and zone">
        <AgronomyDashboard />
      </Section>
    </div>
  );
}
