-- Experimental-only legacy write fence, installed explicitly on disposable
-- databases after ink_journal.sql. Never part of automatic server/sql migrations.
-- Freeze updates the board row while holding the stream lock. The legacy
-- triggers lock/read that same row (including direct SQL, old API paths and
-- normalized objects). No legacy trigger acquires the ink stream lock.
ALTER TABLE boards ADD COLUMN IF NOT EXISTS ink_vnext_legacy_frozen boolean NOT NULL DEFAULT false;
ALTER TABLE board_assets ADD COLUMN IF NOT EXISTS native_pixels integer CHECK(native_pixels>0);
-- Only verified native uploads carry page costs. Existing and legacy rows stay NULL.
ALTER TABLE board_assets ADD COLUMN IF NOT EXISTS native_pdf_page_pixels integer[]
    CHECK(native_pdf_page_pixels IS NULL OR (content_type='application/pdf'
        AND cardinality(native_pdf_page_pixels) BETWEEN 1 AND 256
        AND array_position(native_pdf_page_pixels,NULL) IS NULL
        AND 0 < ALL(native_pdf_page_pixels) AND 1500000 >= ALL(native_pdf_page_pixels)));
ALTER TABLE board_assets ADD COLUMN IF NOT EXISTS native_requires_approval boolean NOT NULL DEFAULT false;
ALTER TABLE boards ADD COLUMN IF NOT EXISTS ink_vnext_native boolean NOT NULL DEFAULT false;
ALTER TABLE boards ADD COLUMN IF NOT EXISTS ink_vnext_pilot_epoch bigint NOT NULL DEFAULT 0 CHECK (ink_vnext_pilot_epoch BETWEEN 0 AND 9007199254740991);

CREATE OR REPLACE FUNCTION ink_vnext_assert_legacy_writable(target uuid)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE frozen boolean;
BEGIN
    SELECT ink_vnext_legacy_frozen INTO frozen FROM boards WHERE id=target FOR UPDATE;
    -- The parent row may already be gone during a deliberate board deletion.
    -- Foreign keys still prevent inserting objects for an absent board.
    IF frozen IS TRUE THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='legacy_protocol_frozen';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION ink_vnext_fence_legacy_row()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='INSERT' THEN
        PERFORM ink_vnext_assert_legacy_writable(NEW.board_id);
        RETURN NEW;
    END IF;
    PERFORM ink_vnext_assert_legacy_writable(OLD.board_id);
    IF TG_OP='DELETE' THEN
        RETURN OLD;
    END IF;
    IF NEW.board_id IS DISTINCT FROM OLD.board_id THEN
        PERFORM ink_vnext_assert_legacy_writable(NEW.board_id);
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ink_vnext_legacy_write_fence ON board_documents;
CREATE TRIGGER ink_vnext_legacy_write_fence BEFORE INSERT OR UPDATE OR DELETE ON board_documents
FOR EACH ROW EXECUTE FUNCTION ink_vnext_fence_legacy_row();

DROP TRIGGER IF EXISTS ink_vnext_legacy_write_fence ON board_document_items;
CREATE TRIGGER ink_vnext_legacy_write_fence BEFORE INSERT OR UPDATE OR DELETE ON board_document_items
FOR EACH ROW EXECUTE FUNCTION ink_vnext_fence_legacy_row();

DROP TRIGGER IF EXISTS ink_vnext_legacy_write_fence ON board_assets;
CREATE TRIGGER ink_vnext_legacy_write_fence BEFORE INSERT OR UPDATE OR DELETE ON board_assets
FOR EACH ROW EXECUTE FUNCTION ink_vnext_fence_legacy_row();

DROP TRIGGER IF EXISTS ink_vnext_legacy_write_fence ON board_attachment_approvals;
CREATE TRIGGER ink_vnext_legacy_write_fence BEFORE INSERT OR UPDATE OR DELETE ON board_attachment_approvals
FOR EACH ROW EXECUTE FUNCTION ink_vnext_fence_legacy_row();


-- Explicit reverse-cutover staging, not a legacy writer activation. Keep the
-- exact frozen source and bind the installed document to a terminal ink head.
CREATE TABLE IF NOT EXISTS ink_vnext_rollback_stages (
    board_id uuid PRIMARY KEY REFERENCES ink_vnext_streams(board_id) ON DELETE CASCADE,
    source_version bigint NOT NULL CHECK(source_version BETWEEN 1 AND 9007199254740990),
    installed_version bigint NOT NULL CHECK(installed_version=source_version+1),
    source_digest text NOT NULL CHECK(source_digest ~ '^[0-9a-f]{64}$'),
    document_digest text NOT NULL CHECK(document_digest ~ '^[0-9a-f]{64}$'),
    epoch bigint NOT NULL CHECK(epoch BETWEEN 1 AND 9007199254740991),
    ink_head bigint NOT NULL CHECK(ink_head BETWEEN 1 AND 9007199254740991),
    source_document jsonb NOT NULL CHECK(jsonb_typeof(source_document)='object'),
    staged_by uuid NOT NULL,
    staged_at timestamptz NOT NULL DEFAULT now()
);


-- Explicit release remains closed to every old writer. Only a transaction
-- carrying a freshly validated, board-specific capability may write items.
ALTER TABLE ink_vnext_rollback_stages ADD COLUMN IF NOT EXISTS native_assets jsonb
    CHECK(jsonb_typeof(native_assets)='array' AND jsonb_array_length(native_assets)<=2000);
ALTER TABLE ink_vnext_rollback_stages ADD COLUMN IF NOT EXISTS released_epoch bigint
    CHECK(released_epoch>epoch AND released_epoch<=9007199254740991);
CREATE TABLE IF NOT EXISTS ink_vnext_legacy_grants (
    board_id uuid NOT NULL REFERENCES ink_vnext_rollback_stages(board_id) ON DELETE CASCADE,
    actor uuid NOT NULL,
    session_id uuid NOT NULL,
    epoch bigint NOT NULL CHECK(epoch BETWEEN 1 AND 9007199254740991),
    base_version bigint NOT NULL CHECK(base_version BETWEEN 1 AND 9007199254740991),
    secret_digest text NOT NULL CHECK(secret_digest ~ '^[0-9a-f]{64}$'),
    PRIMARY KEY(board_id,actor)
);

CREATE OR REPLACE FUNCTION ink_vnext_assert_legacy_document_writable(target uuid)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    frozen boolean;
    active_epoch bigint;
BEGIN
    SELECT ink_vnext_legacy_frozen,ink_vnext_pilot_epoch INTO frozen,active_epoch
        FROM boards WHERE id=target FOR UPDATE;
    IF frozen IS TRUE AND NOT (
        COALESCE(current_setting('lektrus.legacy_rollback_write',true),'')=target::text||':'||active_epoch::text
        AND EXISTS(SELECT 1 FROM ink_vnext_rollback_stages s
            WHERE s.board_id=target AND s.released_epoch=active_epoch)
    ) THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='legacy_protocol_frozen';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION ink_vnext_fence_legacy_row()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_TABLE_NAME IN ('board_documents','board_document_items') THEN
        IF TG_OP='INSERT' THEN
            PERFORM ink_vnext_assert_legacy_document_writable(NEW.board_id);
            RETURN NEW;
        END IF;
        PERFORM ink_vnext_assert_legacy_document_writable(OLD.board_id);
        IF TG_OP='DELETE' THEN
            RETURN OLD;
        END IF;
        IF NEW.board_id IS DISTINCT FROM OLD.board_id THEN
            PERFORM ink_vnext_assert_legacy_document_writable(NEW.board_id);
        END IF;
        RETURN NEW;
    END IF;
    -- Permit only a freshly authenticated native upload in its own transaction.
    IF TG_TABLE_NAME='board_assets' AND TG_OP='INSERT' THEN
        IF NEW.native_pixels IS NOT NULL AND current_setting('lektrus.native_asset',true)=NEW.board_id::text || '/' || NEW.asset_id
           AND EXISTS (SELECT 1 FROM boards b JOIN ink_vnext_streams s ON s.board_id=b.id
               WHERE b.id=NEW.board_id AND b.ink_vnext_legacy_frozen
               AND (b.ink_vnext_native OR EXISTS (
                   SELECT 1 FROM board_migration_admissions m
                   JOIN ink_vnext_imports i USING(board_id)
                   JOIN board_migration_preparations p USING(board_id)
                   WHERE m.board_id=b.id AND m.editable_objects
                     AND i.source_version=m.source_version AND p.source_version=m.source_version
                     AND i.source_digest=m.source_digest AND p.source_digest=m.source_digest
                     AND p.attachment_digest IS NOT DISTINCT FROM m.attachment_digest))
               AND b.ink_vnext_pilot_epoch>0 AND s.requires_pilot_epoch AND s.writer_mode='isolated_test'
               AND b.deleted_at IS NULL AND (
                   (b.owner_id=NEW.created_by AND NOT NEW.native_requires_approval)
                   OR EXISTS (SELECT 1 FROM board_members m WHERE m.board_id=b.id
                       AND m.user_id=NEW.created_by AND m.role='editor'
                       AND (NEW.native_requires_approval OR m.participant_role='co_teacher')))) THEN
            RETURN NEW;
        END IF;
    END IF;
    -- Only the explicit native request registration/rejection or the
    -- journal's atomic media creation may mutate this same durable ledger.
    IF TG_TABLE_NAME='board_attachment_approvals' AND TG_OP IN ('INSERT','UPDATE') THEN
        IF current_setting('lektrus.native_approval',true)=NEW.board_id::text || '/' || NEW.request_id
           AND EXISTS (SELECT 1 FROM boards b JOIN ink_vnext_streams s ON s.board_id=b.id
               JOIN board_assets a ON a.board_id=b.id AND a.asset_id=NEW.asset_id
               WHERE b.id=NEW.board_id AND b.ink_vnext_legacy_frozen
               AND (b.ink_vnext_native OR EXISTS (
                   SELECT 1 FROM board_migration_admissions m
                   JOIN ink_vnext_imports i USING(board_id)
                   JOIN board_migration_preparations p USING(board_id)
                   WHERE m.board_id=b.id AND m.editable_objects
                     AND i.source_version=m.source_version AND p.source_version=m.source_version
                     AND i.source_digest=m.source_digest AND p.source_digest=m.source_digest
                     AND p.attachment_digest IS NOT DISTINCT FROM m.attachment_digest))
               AND b.ink_vnext_pilot_epoch>0 AND s.requires_pilot_epoch AND s.writer_mode='isolated_test'
               AND b.deleted_at IS NULL AND a.native_requires_approval AND a.created_by=NEW.student_id) THEN
            IF TG_OP='INSERT' AND NEW.approved IS NULL THEN
                RETURN NEW;
            END IF;
            IF TG_OP='UPDATE' AND OLD.approved IS NULL AND NEW.approved IS NOT NULL
               AND NEW.board_id=OLD.board_id AND NEW.request_id=OLD.request_id
               AND NEW.student_id=OLD.student_id AND NEW.asset_id=OLD.asset_id
               AND NEW.request_event=OLD.request_event
               AND (NOT NEW.approved OR EXISTS (
                    SELECT 1 FROM ink_vnext_object_poses p WHERE p.board_id=NEW.board_id
                    AND p.object_id='approved-media-' || NEW.request_id
                    AND p.author=NEW.result_event->>'user_id'
                    AND p.body::jsonb->>'assetId'=NEW.asset_id)) THEN
                RETURN NEW;
            END IF;
        END IF;
    END IF;
    -- Asset/approval writes do not inherit a document-only capability.
    IF TG_OP='INSERT' THEN
        PERFORM ink_vnext_assert_legacy_writable(NEW.board_id);
        RETURN NEW;
    END IF;
    PERFORM ink_vnext_assert_legacy_writable(OLD.board_id);
    IF TG_OP='DELETE' THEN
        RETURN OLD;
    END IF;
    IF NEW.board_id IS DISTINCT FROM OLD.board_id THEN
        PERFORM ink_vnext_assert_legacy_writable(NEW.board_id);
    END IF;
    RETURN NEW;
END;
$$;
