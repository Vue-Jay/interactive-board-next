-- One explicit, version-bound source document copy per board.
-- No activation, writer fence, attachment copies or offline queue claims.
CREATE TABLE board_migration_preparations (
  board_id uuid PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
  source_version bigint NOT NULL CHECK(source_version BETWEEN 1 AND 9007199254740991),
  source_digest text NOT NULL CHECK(source_digest ~ '^[0-9a-f]{64}$'),
  source_document jsonb NOT NULL,
  source_order text[],
  prepared_by uuid REFERENCES account_users(id) ON DELETE SET NULL,
  prepared_at timestamptz NOT NULL DEFAULT now()
);
