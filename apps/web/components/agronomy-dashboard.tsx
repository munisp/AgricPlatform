'use client';

import {
  AgronomyGeoIdCard,
  AgronomyIrrigationCard,
  AgronomyLocationCard,
  AgronomyPestCard,
  AgronomyWeatherCard,
  useAgronomyPoint
} from '@/components/agronomy-panels';

/**
 * Agronomy dashboard composition (waves AG1+AG2): one controlled location
 * input drives the zone report, weather/THI/spray/UAV panels, irrigation
 * water need and pest risk. GeoID registration is plot-based, so it takes
 * no coordinate input.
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
    </>
  );
}
