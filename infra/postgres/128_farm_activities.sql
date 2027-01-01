-- 128_farm_activities.sql — wave AG4: farm activity log (OpenAgri
-- FarmCalendar parity). One row per logged farm operation, nested under a
-- plot and optionally a planting. materials is JSONB (name/quantity/unit
-- triples). version/client_id follow the offline-sync convention of the
-- farms schema (migration 022). All statements idempotent.

BEGIN;

CREATE TABLE IF NOT EXISTS farms.farm_activities (
    id            text PRIMARY KEY,
    plot_id       text NOT NULL REFERENCES farms.farm_plots(id) ON DELETE CASCADE,
    planting_id   text REFERENCES farms.crop_plantings(id) ON DELETE SET NULL,
    type          text NOT NULL
                  CHECK (type IN ('land_preparation','planting','weeding','spraying',
                                  'fertilizing','irrigation','scouting','harvest',
                                  'input_purchase','other')),
    activity_date timestamptz NOT NULL,
    materials     jsonb NOT NULL DEFAULT '[]'::jsonb,
    notes         text,
    source        text NOT NULL DEFAULT 'manual'
                  CHECK (source IN ('manual','marketplace_order','agent')),
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    version       integer NOT NULL DEFAULT 1,
    client_id     text
);

CREATE INDEX IF NOT EXISTS farm_activities_plot_idx
    ON farms.farm_activities (plot_id);
CREATE INDEX IF NOT EXISTS farm_activities_planting_idx
    ON farms.farm_activities (planting_id);
CREATE INDEX IF NOT EXISTS farm_activities_type_idx
    ON farms.farm_activities (type);

COMMIT;
