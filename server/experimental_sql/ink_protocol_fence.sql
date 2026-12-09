-- Experimental-only legacy write fence, installed explicitly on disposable
-- databases after ink_journal.sql. Never part of automatic server/sql migrations.
-- Freeze updates the board row while holding the stream lock. The legacy
-- triggers lock/read that same row (including direct SQL, old API paths and
-- normalized objects). No legacy trigger acquires the ink stream lock.
ALTER TABLE boards ADD COLUMN IF NOT EXISTS ink_vnext_legacy_frozen boolean NOT NULL DEFAULT false;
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
