-- 133_bulk_buy.sql — wave AG6 innovation I4: group bulk-buy pools. A
-- buyer group pools purchase pledges for one input commodity (seed,
-- fertiliser, feed) to reach a bulk-discount quantity. PLEDGES ARE
-- COMMITMENTS ONLY — no money moves in this wave; settlement stays with
-- the existing marketplace order/escrow flows once the pool is filled.
-- All statements idempotent.

BEGIN;

CREATE TABLE IF NOT EXISTS marketplace.bulk_buy_pools (
    id               text PRIMARY KEY,
    group_id         text NOT NULL REFERENCES marketplace.buyer_groups (id) ON DELETE CASCADE,
    creator_user_id  text NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
    commodity        text NOT NULL,
    unit             text NOT NULL CHECK (unit IN ('kg', 'bag50', 'litre', 'unit')),
    target_quantity  double precision NOT NULL CHECK (target_quantity > 0),
    deadline_at      timestamptz NOT NULL,
    status           text NOT NULL DEFAULT 'open'
                     CHECK (status IN ('open', 'target_reached', 'closed', 'cancelled')),
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS bulk_buy_pools_group_idx
    ON marketplace.bulk_buy_pools (group_id, status);

CREATE TABLE IF NOT EXISTS marketplace.bulk_buy_pledges (
    id          text PRIMARY KEY,
    pool_id     text NOT NULL REFERENCES marketplace.bulk_buy_pools (id) ON DELETE CASCADE,
    user_id     text NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
    quantity    double precision NOT NULL CHECK (quantity > 0),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (pool_id, user_id)
);

CREATE INDEX IF NOT EXISTS bulk_buy_pledges_pool_idx
    ON marketplace.bulk_buy_pledges (pool_id);

COMMIT;
