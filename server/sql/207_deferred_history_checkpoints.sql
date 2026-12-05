-- Durable pending checkpoints preserve exact deltas until background
-- compaction succeeds. Existing checkpoint/delta XOR remains intact.
ALTER TABLE board_history ADD COLUMN checkpoint_pending boolean NOT NULL DEFAULT false;
ALTER TABLE board_history ADD CONSTRAINT board_history_pending_delta
  CHECK (NOT checkpoint_pending OR (checkpoint IS NULL AND delta IS NOT NULL));
CREATE INDEX board_history_pending_checkpoint_idx ON board_history(saved_at,board_id,version)
  WHERE checkpoint_pending;

-- Materialize ordered normalized objects using a textual aggregate before
-- the single JSONB conversion. Avoid building a nested JSONB aggregate for
-- every initial full read and exceptional synchronous checkpoint.
CREATE OR REPLACE FUNCTION lektrus_board_document(d board_documents) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN d.document_metadata IS NULL THEN d.document
    ELSE d.document_metadata || jsonb_build_object('items', COALESCE((
      SELECT json_agg(i.item ORDER BY ord.position)::jsonb
      FROM unnest(d.item_order) WITH ORDINALITY AS ord(item_id, position)
      JOIN board_document_items i ON i.board_id=d.board_id AND i.item_id=ord.item_id
    ), '[]'::jsonb)) END
$$;
