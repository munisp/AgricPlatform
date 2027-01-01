-- 129_trial_observations.sql — wave AG4: Nigerian field-calibration
-- programme capture channel. Observations recorded by farmers, field
-- agents and agronomists (Kc estimates, observed GDD stages, soil
-- moisture, ETo, spray efficacy, yields). These rows are EVIDENCE: the
-- calibration provenance ladder (provenance.ts) advances only through
-- human agronomist review, never automatically from observation counts.
-- plot_id is a soft link (no FK) so observations can reference plots
-- captured on any deployment or none. All statements idempotent.

BEGIN;

CREATE SCHEMA IF NOT EXISTS agronomy;

CREATE TABLE IF NOT EXISTS agronomy.trial_observations (
    id               text PRIMARY KEY,
    observer_user_id text NOT NULL REFERENCES identity.users(id),
    plot_id          text,
    state            text NOT NULL,
    latitude         double precision NOT NULL
                     CHECK (latitude BETWEEN -90 AND 90),
    longitude        double precision NOT NULL
                     CHECK (longitude BETWEEN -180 AND 180),
    crop             text NOT NULL,
    measurement      text NOT NULL
                     CHECK (measurement IN ('kc_estimate','gdd_stage_observed',
                                            'soil_moisture_pct','eto_mm',
                                            'spray_efficacy_pct','yield_kg')),
    value            double precision NOT NULL,
    observed_at      timestamptz NOT NULL,
    notes            text,
    created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS trial_observations_observer_idx
    ON agronomy.trial_observations (observer_user_id);
CREATE INDEX IF NOT EXISTS trial_observations_crop_idx
    ON agronomy.trial_observations (crop);
CREATE INDEX IF NOT EXISTS trial_observations_measurement_idx
    ON agronomy.trial_observations (measurement);
CREATE INDEX IF NOT EXISTS trial_observations_state_idx
    ON agronomy.trial_observations (state);

COMMIT;
