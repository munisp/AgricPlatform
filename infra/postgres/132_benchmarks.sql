-- 132_benchmarks.sql — wave AG6 innovation I3: village benchmark. Farmers
-- contribute harvest yields; a rebuild job aggregates them into
-- percentile snapshots per H3 resolution-5 cell x crop x season. Privacy
-- doctrine: a snapshot is only written when at least 10 distinct farmers
-- contributed (k-anonymity); smaller cells expose NOTHING (no row at
-- all), so the API can never leak a near-individual figure.
-- All statements idempotent.

BEGIN;

CREATE TABLE IF NOT EXISTS analytics.benchmark_harvests (
    id               text PRIMARY KEY,
    reporter_user_id text NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
    crop             text NOT NULL,
    season           text NOT NULL,
    h3_cell          text NOT NULL,
    yield_kg_per_ha  double precision NOT NULL CHECK (yield_kg_per_ha > 0),
    reported_at      timestamptz NOT NULL DEFAULT now(),
    created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS benchmark_harvests_cell_idx
    ON analytics.benchmark_harvests (h3_cell, crop, season);

CREATE TABLE IF NOT EXISTS analytics.benchmark_snapshots (
    id           text PRIMARY KEY,
    scope_type   text NOT NULL CHECK (scope_type IN ('h3_cell')),
    scope_key    text NOT NULL,
    crop         text NOT NULL,
    season       text NOT NULL,
    metric       text NOT NULL CHECK (metric IN ('yield_kg_per_ha')),
    p25          double precision NOT NULL,
    p50          double precision NOT NULL,
    p75          double precision NOT NULL,
    sample_size  integer NOT NULL CHECK (sample_size >= 10),
    rebuilt_at   timestamptz NOT NULL DEFAULT now(),
    created_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (scope_type, scope_key, crop, season, metric)
);

COMMIT;
