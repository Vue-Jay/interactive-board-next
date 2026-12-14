-- Explicit private copies of referenced files; not visible via normal asset GET.
-- Version replacement and all file writes share the preparation transaction.
ALTER TABLE board_migration_preparations
  ADD COLUMN attachment_digest text CHECK(attachment_digest ~ '^[0-9a-f]{64}$');
CREATE TABLE board_migration_preparation_assets (
  board_id uuid NOT NULL REFERENCES board_migration_preparations(board_id) ON DELETE CASCADE,
  asset_id text NOT NULL CHECK(asset_id ~ '^[A-Za-z0-9_-]{1,160}$'),
  content_type text NOT NULL CHECK(content_type IN ('image/png','image/jpeg','image/webp')),
  size_bytes integer NOT NULL CHECK(size_bytes BETWEEN 1 AND 33554432),
  sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
  storage_name uuid NOT NULL,
  payload bytea NOT NULL,
  PRIMARY KEY(board_id,asset_id),
  CHECK(octet_length(payload)=size_bytes),
  CHECK(encode(sha256(payload),'hex')=sha256)
);
