'use client';

import {
  AgronomyGeoIdCard,
  AgronomyIrrigationCard,
  AgronomyLocationCard,
  AgronomyPestCard,
  AgronomyWeatherCard,
  useAgronomyPoint
} from '@/components/agronomy-panels';
import {
  Ag4CreditReadinessCard,
  Ag4NdviCard,
  Ag4PestPhotoCard,
  Ag4SeasonalCard,
  Ag4SoilCard
} from '@/components/agronomy-ag4';

/**
 * Agronomy dashboard composition (waves AG1+AG2): one controlled location
 * input drives the zone report, weather/THI/spray/UAV panels, irrigation
 * water need and pest risk. GeoID registration is plot-based, so it takes
 * no coordinate input. Wave AG6 appends the AG4 surfaces (soil, seasonal
 * outlook, NDVI health, pest photo check, credit readiness) on the same
 * shared point so farmers never re-enter coordinates.
 */
export function AgronomyDashboard() {
  const pointState = useAgronomyPoint();
  return (
    <>
      <AgronomyLocationCard {...pointState} />
      <AgronomyWeatherCard point={pointState.point} />
      <AgronomyIrrigationCard point={pointState.point} />
      <AgronomyPestCard point={pointState.point} />
      <AgronomyGeoIdCard />
      <Ag4SoilCard point={pointState.point} />
      <Ag4SeasonalCard point={pointState.point} />
      <Ag4NdviCard point={pointState.point} />
      <Ag4PestPhotoCard />
      <Ag4CreditReadinessCard />
    </>
  );
}
