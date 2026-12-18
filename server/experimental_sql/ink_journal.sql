-- Experimental vNext journal. Intentionally outside server/sql:
-- never automatically migrated or activated by the running legacy API.
-- No data backfill, runtime entry point or independent production writer.
CREATE TABLE IF NOT EXISTS ink_vnext_streams (
    board_id uuid PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
    head bigint NOT NULL DEFAULT 0 CHECK(head BETWEEN 0 AND 9007199254740991),
    checkpoint_sequence bigint NOT NULL DEFAULT 0 CHECK(checkpoint_sequence BETWEEN 0 AND head),
    checkpoint jsonb NOT NULL DEFAULT '{"sequence":0,"strokes":[],"tombstones":{}}',
    point_count integer NOT NULL DEFAULT 0 CHECK(point_count BETWEEN 0 AND 500000),
    stroke_count integer NOT NULL DEFAULT 0 CHECK(stroke_count BETWEEN 0 AND 10000)
);
-- Default to the closed legacy mode. Existing disposable tests must opt in
-- explicitly; there is deliberately no writable production vNext mode yet.
ALTER TABLE ink_vnext_streams ADD COLUMN IF NOT EXISTS writer_mode text NOT NULL DEFAULT 'legacy'
    CHECK(writer_mode IN ('legacy','frozen','isolated_test'));
-- Experimental schema can be reinstalled in disposable integration databases.
ALTER TABLE ink_vnext_streams ADD COLUMN IF NOT EXISTS archived_points integer NOT NULL DEFAULT 0
    CHECK(archived_points BETWEEN 0 AND 500000);
-- Transactional protection boundary. A count on the stream row allows
-- ordinary unguarded ink batches to avoid extra round trips.
ALTER TABLE ink_vnext_streams ADD COLUMN IF NOT EXISTS guard_count integer NOT NULL DEFAULT 0
    CHECK(guard_count BETWEEN 0 AND 10000);
-- Separate monotonic metadata watermark; no ink sequence advance on locks.
-- No production migration or old-pilot client activation is implied.
ALTER TABLE ink_vnext_streams ADD COLUMN IF NOT EXISTS guard_revision bigint NOT NULL DEFAULT 0
    CHECK(guard_revision BETWEEN 0 AND 9007199254740991);
CREATE TABLE IF NOT EXISTS ink_vnext_object_guards (
    board_id uuid NOT NULL REFERENCES ink_vnext_streams(board_id) ON DELETE CASCADE,
    object_id text NOT NULL CHECK(object_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    guard_type text NOT NULL CHECK(guard_type IN ('locked_ink','nonink')),
    PRIMARY KEY(board_id,object_id)
);
-- Constant-sized indexed admission projection. Geometry uses bounded
-- immutable chunks and a separate transform; journal/checkpoints independently
-- retain the authoritative replay chain.
CREATE TABLE IF NOT EXISTS ink_vnext_strokes (
    board_id uuid NOT NULL REFERENCES ink_vnext_streams(board_id) ON DELETE CASCADE,
    stroke_id text NOT NULL,
    generation bigint NOT NULL CHECK(generation BETWEEN 1 AND 9007199254740991),
    author uuid NOT NULL,
    point_count integer NOT NULL CHECK(point_count BETWEEN 1 AND 500000),
    finished boolean NOT NULL DEFAULT false,
    erased boolean NOT NULL DEFAULT false,
    PRIMARY KEY(board_id,stroke_id)
);
-- Only completed imported legacy strokes may have no known author. All
-- begin/append/finish operation actors and receipt actors remain non-null.
ALTER TABLE ink_vnext_strokes ALTER COLUMN author DROP NOT NULL;
ALTER TABLE ink_vnext_strokes DROP CONSTRAINT IF EXISTS ink_vnext_stroke_author_or_finished;
ALTER TABLE ink_vnext_strokes ADD CONSTRAINT ink_vnext_stroke_author_or_finished
    CHECK(author IS NOT NULL OR finished);
-- No runtime migration of prior experimental streams is supported yet:
-- disposable integration fixtures create empty streams. A nonempty stream
-- without geometry is rejected by the indexed writer/auditor.
CREATE TABLE IF NOT EXISTS ink_vnext_geometry (
    board_id uuid NOT NULL,
    stroke_id text NOT NULL,
    style jsonb NOT NULL,
    raw_bounds jsonb NOT NULL,
    translation jsonb NOT NULL DEFAULT '[0,0]',
    erased_by uuid,
    PRIMARY KEY(board_id,stroke_id),
    FOREIGN KEY(board_id,stroke_id) REFERENCES ink_vnext_strokes(board_id,stroke_id) ON DELETE CASCADE
);
ALTER TABLE ink_vnext_geometry ADD COLUMN IF NOT EXISTS cut_children jsonb;
ALTER TABLE ink_vnext_geometry ADD COLUMN IF NOT EXISTS rotation integer NOT NULL DEFAULT 0 CHECK(rotation BETWEEN 0 AND 359999);
CREATE TABLE IF NOT EXISTS ink_vnext_chunks (
    board_id uuid NOT NULL,
    stroke_id text NOT NULL,
    start_offset integer NOT NULL CHECK(start_offset BETWEEN 0 AND 499999),
    points jsonb NOT NULL CHECK(jsonb_typeof(points)='array' AND jsonb_array_length(points) BETWEEN 1 AND 200),
    PRIMARY KEY(board_id,stroke_id,start_offset),
    FOREIGN KEY(board_id,stroke_id) REFERENCES ink_vnext_geometry(board_id,stroke_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS ink_vnext_operations (
    board_id uuid NOT NULL REFERENCES ink_vnext_streams(board_id) ON DELETE CASCADE,
    sequence bigint NOT NULL CHECK(sequence BETWEEN 1 AND 9007199254740991),
    actor uuid NOT NULL,
    payload jsonb NOT NULL,
    PRIMARY KEY(board_id,sequence)
);
-- Keep transaction boundaries for incremental catch-up. Old disposable
-- experimental rows (if any) are treated as singleton legacy operations;
-- never upgrade a live stream across this schema without a checkpoint.
ALTER TABLE ink_vnext_operations ADD COLUMN IF NOT EXISTS public_effect jsonb;
ALTER TABLE ink_vnext_operations ADD COLUMN IF NOT EXISTS batch_start bigint;
ALTER TABLE ink_vnext_operations ADD COLUMN IF NOT EXISTS batch_end bigint;
UPDATE ink_vnext_operations SET batch_start=sequence,batch_end=sequence
 WHERE batch_start IS NULL AND batch_end IS NULL;
ALTER TABLE ink_vnext_operations ALTER COLUMN batch_start SET NOT NULL;
ALTER TABLE ink_vnext_operations ALTER COLUMN batch_end SET NOT NULL;
-- Receipts deliberately survive log compaction. Actor scope prevents another
-- participant's chosen op_id from stealing or suppressing our operation.
-- A future retention policy must negotiate a client watermark, never TTL
-- delete still-retryable IDs. The experimental stream is not production-ready.
CREATE TABLE IF NOT EXISTS ink_vnext_receipts (
    board_id uuid NOT NULL REFERENCES ink_vnext_streams(board_id) ON DELETE CASCADE,
    actor uuid NOT NULL,
    op_id text NOT NULL,
    sequence bigint NOT NULL CHECK(sequence BETWEEN 1 AND 9007199254740991),
    digest text NOT NULL CHECK(length(digest)=64),
    PRIMARY KEY(board_id,actor,op_id),
    UNIQUE(board_id,sequence)
);

-- Processed numbered batch evidence; never a deletion or retirement fence.
-- Epoch zero represents the unversioned isolated stream. A restored profile
-- that forks an ordinal keeps its edits but poisons that ordinal for proof.
CREATE TABLE IF NOT EXISTS ink_vnext_queue_batches (
    board_id uuid NOT NULL REFERENCES ink_vnext_streams(board_id) ON DELETE CASCADE,
    actor uuid NOT NULL,
    epoch bigint NOT NULL CHECK(epoch BETWEEN 0 AND 9007199254740991),
    writer uuid NOT NULL,
    ordinal bigint NOT NULL CHECK(ordinal BETWEEN 1 AND 9007199254740991),
    request_id text NOT NULL CHECK(length(request_id) BETWEEN 1 AND 128),
    batch_digest text NOT NULL CHECK(length(batch_digest)=64),
    receipt_through bigint NOT NULL CHECK(receipt_through BETWEEN 1 AND 9007199254740991),
    conflicted boolean NOT NULL DEFAULT false,
    PRIMARY KEY(board_id,actor,epoch,writer,ordinal)
);

-- A verified client report is historical evidence only, not permission to
-- forget receipts or identities (restored profiles may still retry).
ALTER TABLE ink_vnext_queue_batches ADD COLUMN IF NOT EXISTS retirement_observed boolean NOT NULL DEFAULT false;

-- Fast rejection of a fork anywhere in the claimed scope. This is a sparse
-- index, not an alternative to the exact contiguous-prefix proof.
CREATE INDEX IF NOT EXISTS ink_vnext_queue_conflicted_prefix
    ON ink_vnext_queue_batches(board_id,actor,epoch,writer,ordinal)
    WHERE conflicted;

-- Imported baseline provenance and original interleaving. The legacy document
-- stays intact; this is not a full mixed-object projection or activation.
CREATE TABLE IF NOT EXISTS ink_vnext_imports (
    board_id uuid PRIMARY KEY REFERENCES ink_vnext_streams(board_id) ON DELETE CASCADE,
    source_version bigint NOT NULL CHECK(source_version BETWEEN 1 AND 9007199254740991),
    source_digest text NOT NULL CHECK(length(source_digest)=64),
    object_order jsonb NOT NULL CHECK(jsonb_typeof(object_order)='array' AND jsonb_array_length(object_order)<=10000)
);

-- Retained legacy ink is outside the standalone ink writer's ownership.
-- Existing baseline imports had no retained ink; an empty default is exact.
ALTER TABLE ink_vnext_imports ADD COLUMN IF NOT EXISTS retained_ink_ids jsonb NOT NULL DEFAULT '[]'
    CHECK(jsonb_typeof(retained_ink_ids)='array' AND jsonb_array_length(retained_ink_ids)<=10000);

-- Offline import audit, not a serving capability. Old attachment-bearing
-- imports have no verified inventory and cannot pass an exact retry audit.
ALTER TABLE ink_vnext_imports ADD COLUMN IF NOT EXISTS asset_inventory jsonb NOT NULL DEFAULT '[]'
    CHECK(jsonb_typeof(asset_inventory)='array' AND jsonb_array_length(asset_inventory)<=2000);

-- Explicit committed order metadata for disposable isolated streams only.
-- No trigger, public route or production migration. The publisher holds the
-- existing stream and legacy document locks before updating these fences.
CREATE TABLE IF NOT EXISTS ink_vnext_mixed_orders (
    board_id uuid PRIMARY KEY REFERENCES ink_vnext_streams(board_id) ON DELETE CASCADE,
    revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
    ink_head bigint NOT NULL CHECK(ink_head BETWEEN 0 AND 9007199254740991),
    legacy_version bigint NOT NULL CHECK(legacy_version BETWEEN 1 AND 9007199254740991),
    object_order jsonb NOT NULL CHECK(jsonb_typeof(object_order)='array' AND jsonb_array_length(object_order)<=10000)
);

-- Stable membership watermark: no new round trip for geometric journal writes.
-- Existing experimental order rows deliberately remain invalid until republished.
ALTER TABLE ink_vnext_streams ADD COLUMN IF NOT EXISTS membership_head bigint NOT NULL DEFAULT 0
    CHECK(membership_head BETWEEN 0 AND head);
ALTER TABLE ink_vnext_mixed_orders ADD COLUMN IF NOT EXISTS membership_head bigint
    CHECK(membership_head BETWEEN 0 AND ink_head);

-- Opt-in durable positional metadata. Not enabled by normal journal writes.
ALTER TABLE ink_vnext_streams ADD COLUMN IF NOT EXISTS mixed_order_auto boolean NOT NULL DEFAULT false;
ALTER TABLE ink_vnext_mixed_orders ADD COLUMN IF NOT EXISTS order_slots jsonb
    CHECK(jsonb_typeof(order_slots)='array' AND jsonb_array_length(order_slots)<=20000);

-- Imported streams require epoch-bound admission even through internal writes.
-- Reinstallation only repairs the experimental flag; no production migration.
ALTER TABLE ink_vnext_streams ADD COLUMN IF NOT EXISTS requires_pilot_epoch boolean NOT NULL DEFAULT false;
UPDATE ink_vnext_streams s SET requires_pilot_epoch=TRUE
    WHERE NOT s.requires_pilot_epoch AND EXISTS (
        SELECT 1 FROM ink_vnext_imports i WHERE i.board_id=s.board_id);


-- Frozen source reservations are populated atomically by activation. NULL is
-- deliberate: older imported pilot rows have no audited reservation and must
-- not resume/write until explicitly audited. Ordinary isolated tests ignore it.
ALTER TABLE ink_vnext_streams ADD COLUMN IF NOT EXISTS pilot_reserved_objects integer
    CHECK(pilot_reserved_objects BETWEEN 0 AND 10000);
ALTER TABLE ink_vnext_streams ADD COLUMN IF NOT EXISTS pilot_reserved_points integer
    CHECK(pilot_reserved_points BETWEEN 0 AND 500000);


-- Worst-case canonical legacy export bytes for frozen source and retained
-- imported metadata; NULL deliberately closes older unaudited pilot writers.
ALTER TABLE ink_vnext_streams ADD COLUMN IF NOT EXISTS pilot_reserved_bytes integer
    CHECK(pilot_reserved_bytes BETWEEN 0 AND 25165824);

-- Initial ordinary-object pose index, seeded only inside audited frozen
-- activation. Older imports deliberately have no readiness grant. This is
-- not a new writer, public protocol, or automatic production migration.
ALTER TABLE ink_vnext_imports ADD COLUMN IF NOT EXISTS object_pose_index_ready boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS ink_vnext_object_poses (
    board_id uuid NOT NULL REFERENCES ink_vnext_imports(board_id) ON DELETE CASCADE,
    object_id text NOT NULL CHECK(object_id ~ '^[A-Za-z0-9_-]{1,128}$'),
    kind text NOT NULL CHECK(kind IN ('text','shape','image','pdf','formula','sticky','table','frame','connector','cover','checklist','quiz','flashcard','graph','fraction','instrument','comment','linkmedia')),
    author text CHECK(char_length(author) BETWEEN 1 AND 128),
    locked boolean NOT NULL,
    generation bigint NOT NULL CHECK(generation BETWEEN 1 AND 9007199254740991),
    x double precision NOT NULL CHECK(x BETWEEN -10000000 AND 10000000),
    y double precision NOT NULL CHECK(y BETWEEN -10000000 AND 10000000),
    width double precision NOT NULL CHECK(width > 0 AND width <= 10000000),
    height double precision NOT NULL CHECK(height > 0 AND height <= 10000000),
    rotation double precision NOT NULL CHECK(rotation BETWEEN -36000 AND 36000),
    CHECK(abs(x+width/2)+(width+height)/2 <= 10000000),
    CHECK(abs(y+height/2)+(width+height)/2 <= 10000000),
    PRIMARY KEY(board_id,object_id)
);

-- Private pose checkpoint shares checkpoint_sequence and commits atomically
-- with the ink checkpoint and tail deletion. NULL denotes an older ink-only
-- stream and cannot admit ordinary-object motion.
ALTER TABLE ink_vnext_object_poses DROP CONSTRAINT IF EXISTS ink_vnext_object_poses_kind_check;
ALTER TABLE ink_vnext_object_poses ADD CONSTRAINT ink_vnext_object_poses_kind_check
    CHECK(kind IN ('text','shape','image','pdf','formula','sticky','table','frame','connector','cover','checklist','quiz','flashcard','graph','fraction','instrument','comment','linkmedia'));
ALTER TABLE ink_vnext_object_poses ADD COLUMN IF NOT EXISTS body text;
ALTER TABLE ink_vnext_streams ADD COLUMN IF NOT EXISTS object_pose_checkpoint jsonb;
-- Preserve v1 arrays; v2 carries the explicit audited scope so missing
-- image poses cannot silently be treated as the older text/shape subset.
ALTER TABLE ink_vnext_streams DROP CONSTRAINT IF EXISTS ink_vnext_streams_object_pose_checkpoint_check;
ALTER TABLE ink_vnext_streams ADD CONSTRAINT ink_vnext_streams_object_pose_checkpoint_check
    CHECK(CASE
        WHEN object_pose_checkpoint IS NULL THEN TRUE
        WHEN jsonb_typeof(object_pose_checkpoint)='array' THEN jsonb_array_length(object_pose_checkpoint)<=10000
        WHEN jsonb_typeof(object_pose_checkpoint)='object' AND
             object_pose_checkpoint->'version'='2'::jsonb AND
             jsonb_typeof(object_pose_checkpoint->'poses')='array'
        THEN jsonb_array_length(object_pose_checkpoint->'poses')<=10000
        ELSE FALSE END);

-- D2 draw IDs fit the original wire alphabet and length. A downgraded
-- writer cannot reinsert one after the exact batch receipt was packed.
-- NOT VALID leaves any pre-existing arbitrary legacy ID untouched.
ALTER TABLE ink_vnext_receipts ADD COLUMN IF NOT EXISTS queue_bound boolean NOT NULL DEFAULT false;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='ink_vnext_receipts'::regclass
                   AND conname='ink_vnext_bound_draw') THEN
        ALTER TABLE ink_vnext_receipts ADD CONSTRAINT ink_vnext_bound_draw
            CHECK (queue_bound OR op_id !~ '^d2_[A-Za-z0-9_-]{110}$') NOT VALID;
    END IF;
END $$;
ALTER TABLE ink_vnext_queue_batches ADD COLUMN IF NOT EXISTS draw_count smallint
    CHECK (draw_count BETWEEN 1 AND 32 AND receipt_through>=draw_count);
ALTER TABLE ink_vnext_queue_batches ADD COLUMN IF NOT EXISTS packed boolean NOT NULL DEFAULT false
    CHECK (NOT packed OR draw_count IS NOT NULL);
-- A negatively settled sweep has a durable identity and observed stream
-- head, but no operation receipts, packed range or retirement watermark.
-- Zero is not a valid queue confirmation even in older binaries that do
-- not know the rejection flag. Never store the observed head as a receipt.
ALTER TABLE ink_vnext_queue_batches ADD COLUMN IF NOT EXISTS rejected_sweep boolean NOT NULL DEFAULT false
    CHECK (NOT rejected_sweep OR (draw_count IS NULL AND NOT packed));
ALTER TABLE ink_vnext_queue_batches ADD COLUMN IF NOT EXISTS rejected_observed_head bigint;
ALTER TABLE ink_vnext_queue_batches
    DROP CONSTRAINT IF EXISTS ink_vnext_queue_batches_receipt_through_check,
    DROP CONSTRAINT IF EXISTS ink_vnext_queue_batches_settlement,
    ADD CONSTRAINT ink_vnext_queue_batches_settlement CHECK (
        (rejected_sweep AND receipt_through=0 AND rejected_observed_head IS NOT NULL
            AND rejected_observed_head BETWEEN 1 AND 9007199254740991)
        OR (NOT rejected_sweep AND receipt_through BETWEEN 1 AND 9007199254740991
            AND rejected_observed_head IS NULL));
CREATE INDEX IF NOT EXISTS ink_vnext_draw_to_pack ON ink_vnext_queue_batches
    (board_id,actor,epoch,writer,ordinal) WHERE draw_count IS NOT NULL AND NOT packed AND NOT conflicted;


-- Direct historic observation, even if a later restored profile forked.
-- The conflict and exact batch witness remain; only covered details are packed.
CREATE INDEX IF NOT EXISTS ink_vnext_observed_draw_to_pack ON ink_vnext_queue_batches
    (board_id,actor,epoch,writer,ordinal)
    WHERE draw_count IS NOT NULL AND NOT packed AND retirement_observed;
