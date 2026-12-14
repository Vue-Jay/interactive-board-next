-- Explicit per-board admission; no existing board is selected or updated.
CREATE TABLE board_migration_admissions (
    board_id uuid PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
    activated_by uuid REFERENCES account_users(id) ON DELETE SET NULL,
    source_version bigint NOT NULL CHECK(source_version BETWEEN 1 AND 9007199254740991),
    source_digest text NOT NULL CHECK(source_digest ~ '^[0-9a-f]{64}$'),
    attachment_digest text CHECK(attachment_digest ~ '^[0-9a-f]{64}$'),
    initial_epoch bigint NOT NULL CHECK(initial_epoch=1),
    activated_at timestamptz NOT NULL DEFAULT now()
);
