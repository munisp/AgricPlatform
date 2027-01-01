-- 130_push_devices.sql — wave AG6: push notification device registry.
-- One row per registered device (Expo push token) per user; the
-- notifications module fans channel='push' deliveries out to these devices
-- through the Expo push driver (stub default — fail-closed, never
-- fabricates delivery). All statements idempotent.

BEGIN;

CREATE TABLE IF NOT EXISTS channels.push_devices (
    id           text PRIMARY KEY,
    user_id      text NOT NULL REFERENCES identity.users (id) ON DELETE CASCADE,
    platform     text NOT NULL CHECK (platform IN ('android', 'ios', 'web')),
    push_token   text NOT NULL,
    app_version  text,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, push_token)
);

CREATE INDEX IF NOT EXISTS push_devices_user_idx
    ON channels.push_devices (user_id);

COMMIT;
