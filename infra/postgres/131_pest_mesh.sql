-- 131_pest_mesh.sql — wave AG6 innovation I1: pest outbreak early-warning
-- mesh. Farmers report pest sightings; reports aggregate into H3
-- resolution-5 cells. A cell crosses 'watch' at >=5 distinct reporters and
-- 'outbreak' at >=10 (14-day window) — thresholds are deliberately
-- k-anonymity bounds too, so no cell ever exposes fewer than 5 reporters.
-- All statements idempotent.

BEGIN;

CREATE TABLE IF NOT EXISTS advisory.pest_mesh_reports (
    id               text PRIMARY KEY,
    reporter_user_id text NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
    pest_id          text NOT NULL,
    crop             text,
    latitude         double precision NOT NULL,
    longitude        double precision NOT NULL,
    h3_cell          text NOT NULL,
    severity         text NOT NULL CHECK (severity IN ('low', 'moderate', 'high')),
    note             text,
    reported_at      timestamptz NOT NULL DEFAULT now(),
    created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pest_mesh_reports_cell_idx
    ON advisory.pest_mesh_reports (h3_cell, pest_id, reported_at);

CREATE INDEX IF NOT EXISTS pest_mesh_reports_reporter_idx
    ON advisory.pest_mesh_reports (reporter_user_id, reported_at);

COMMIT;
