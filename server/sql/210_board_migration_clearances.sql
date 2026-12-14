-- Explicit, short-lived human acknowledgement of the offline recovery policy.
-- This is NOT a writer grant or proof that all devices are synchronized.
CREATE TABLE board_migration_clearances (
    board_id uuid PRIMARY KEY REFERENCES board_migration_preparations(board_id) ON DELETE CASCADE,
    clearance_id uuid NOT NULL UNIQUE,
    actor_id uuid NOT NULL REFERENCES account_users(id) ON DELETE CASCADE,
    source_version bigint NOT NULL CHECK(source_version BETWEEN 1 AND 9007199254740991),
    source_digest text NOT NULL CHECK(source_digest ~ '^[0-9a-f]{64}$'),
    attachment_digest text CHECK(attachment_digest ~ '^[0-9a-f]{64}$'),
    participant_digest text NOT NULL CHECK(participant_digest ~ '^[0-9a-f]{64}$'),
    policy text NOT NULL CHECK(policy='checked_devices_retain_offline_never_replay_v1'),
    confirmed_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL CHECK(expires_at>confirmed_at)
);
