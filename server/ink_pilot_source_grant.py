"""Authenticated read-only config for the imported disposable pilot.

No HTTP route, production migration, seat lease or write permission is granted.
Clients must negotiate the returned epoch on the strict WebSocket. A new
grant does not authorize replay of pending operations from another epoch.
"""
import asyncio
import hashlib
from uuid import UUID

from ink_mixed_manifest import mixed_manifest
from ink_pilot_static_policy import require_pilot_static_legacy
from ink_pilot_asset_fence import require_imported_asset_inventory, public_raster_inventory, require_raster_source
from ink_pilot_raster_policy import validate_raster_geometry
from ink_legacy_backfill import encode
from ink_order_slots import decode
from ink_writer_admission import read_admission_on_connection
from ink_role_policy import ink_participant_capabilities


def imported_source_config(row, epoch, *, with_manifest=False, allow_pdf=False):
    document = decode(row["document"])
    manifest = mixed_manifest(document, normalized_order=row["item_order"])
    order = [obj.id for obj in manifest.objects]
    digest = hashlib.sha256(encode(document).encode("utf-8")).hexdigest()
    if (row["source_version"] != row["version"] or row["source_digest"] != digest
            or decode(row["object_order"]) != order
            or decode(row["retained_ink_ids"]) != list(manifest.retained_ink_ids)
            or row["requires_pilot_epoch"] is not True):
        raise ValueError("pilot_source_mismatch")
    if type(allow_pdf) is not bool:
        raise ValueError("invalid_pdf_pilot_opt_in")
    if row.get("editable_objects"):
        from ink_editable_import import editable_poses
        editable_poses(document,manifest)
    elif allow_pdf:
        from ink_pilot_static_policy import require_pdf_preview_static_legacy
        require_pdf_preview_static_legacy(manifest)
    else:
        require_pilot_static_legacy(manifest)
    if manifest.asset_ids:
        validate_raster_geometry(document)
    config = {"version":row["version"],"document":document,"epoch":epoch,
              "importedInkIds":list(manifest.stream_ink_ids),"sourceDigest":digest}
    if row.get("editable_objects"):
        config["editableImport"]=True
    return (config, manifest) if with_manifest else config


async def read_checked_source_config(conn, board, row, epoch, *, verify_files, allow_pdf=False):
    config, manifest = await asyncio.to_thread(imported_source_config,row,epoch,with_manifest=True,allow_pdf=allow_pdf)
    if allow_pdf:
        from ink_pilot_pdf_preflight import plan_pdf_source
        from ink_pilot_asset_fence import audit_imported_pdf_preflight
        plan=await asyncio.to_thread(plan_pdf_source,config["document"])
        if plan:
            # Connection/recovery admission only, never on a journal operation.
            # Recheck real bytes and combined budget on every explicit grant.
            public,evidence=await audit_imported_pdf_preflight(conn,board,manifest,config["document"],row["asset_inventory"],with_inventory=True)
            config["attachmentAssets"]=public
            config["pdfEvidence"]=evidence
            return config
    actual = await require_imported_asset_inventory(
        conn,board,manifest,row["asset_inventory"],verify_files=verify_files,validate_rasters=verify_files)
    # The account and board are bound by the authenticated outer envelope.
    # This public subset does not disclose physical filenames or permit GET.
    config["rasterAssets"] = public_raster_inventory(actual)
    if manifest.asset_ids:
        from ink_editable_import import admin_raster_view
        if row.get("admin_import"):
            # Only the public view may use the normalized MIME. Recovery
            # callers need the original bytes for source digest validation.
            view = await asyncio.to_thread(admin_raster_view, config["document"], config["rasterAssets"])
            if not verify_files:
                config["document"] = view
        else:
            await asyncio.to_thread(require_raster_source,config["document"],config["rasterAssets"])
    return config


async def read_imported_pilot_config(pool, board, token):
    """One authenticated MVCC snapshot of the immutable source and current epoch.

    The ID partition comes from the original frozen document, never from
    current live strokes. Erase/restore/compaction do not alter this grant.
    """
    if not isinstance(board, UUID):
        raise ValueError("invalid_pilot_board")
    from app import lookup_board_session_on_connection
    async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read",readonly=True):
        await lookup_board_session_on_connection(conn, board, token)
        admission = await read_admission_on_connection(conn, board)
        if admission["state"] != "pilot":
            raise PermissionError("pilot_legacy_not_frozen")
        epoch = admission["epoch"]
        return await read_source_on_connection(conn, board, epoch)


async def read_source_on_connection(conn, board, epoch, *, allow_pdf=False, expected_digest=None):
    row = await conn.fetchrow("""SELECT d.version,d.item_order,lektrus_board_document(d) AS document,
        i.source_version,i.source_digest,i.object_order,i.retained_ink_ids,i.asset_inventory,s.requires_pilot_epoch
        FROM ink_vnext_imports i JOIN board_documents d ON d.board_id=i.board_id
        JOIN ink_vnext_streams s ON s.board_id=i.board_id WHERE i.board_id=$1""", board)
    if row is None:
        raise ValueError("pilot_import_required")
    if expected_digest is not None and row["source_digest"]!=expected_digest:
        raise ValueError("pilot_pdf_source_mismatch")
    from admin_migration_admission import persistent_import_on_connection
    editable=await persistent_import_on_connection(conn,board,editable=True)
    admin_import=editable or (bool(decode(row["asset_inventory"])) and await persistent_import_on_connection(conn,board))
    return await read_checked_source_config(conn,board,dict(row,editable_objects=editable,admin_import=admin_import),epoch,
                                             verify_files=False,allow_pdf=allow_pdf)


async def read_controlled_writer_entry(pool, board, token, *, allow_pdf=False, object_motion=None):
    """Single authenticated snapshot for the disposable client entry."""
    if not isinstance(board, UUID):
        raise ValueError("invalid_pilot_board")
    from app import lookup_board_session_on_connection
    async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read",readonly=True):
        identity = await lookup_board_session_on_connection(conn, board, token)
        admission = await read_admission_on_connection(conn, board)
        _, can_write, can_observe = ink_participant_capabilities(identity["role"], identity["participant_role"])
        config = None
        if admission["state"] == "pilot" and (can_write or can_observe):
            if object_motion is not None:
                from ink_application_gateway import require_application_motion_state
                await require_application_motion_state(conn,board,object_motion)
            config = await read_source_on_connection(conn, board, admission["epoch"], allow_pdf=allow_pdf)
        result = {"protocol":1,"board":str(board),"account":str(identity["id"]),
                  "admission":admission,"canWrite":can_write,"canObserve":can_observe,"source":config}
        if config is not None and object_motion is True:
            result["objectMotion"]=True
        if config is not None and config.get("pdfEvidence"):
            result["attachmentGrant"]={"board":str(board),"author":str(identity["id"]),
                "pilotEpoch":admission["epoch"],"legacyVersion":admission["version"],
                "sourceDigest":config["sourceDigest"],"assets":config["attachmentAssets"],
                "pdfEvidence":config["pdfEvidence"]}
        return result


async def read_pdf_pilot_source_grant(pool, board, token, *, expected_epoch, expected_version, expected_digest):
    """Explicit isolated connection admission; no public route or default fallback.

    Bind fresh role, actual active epoch and immutable source to the same
    repeatable-read snapshot. The client must still use strict epoch socket
    admission and authenticated asset GET. Never use preview epoch as a grant.
    """
    from ink_frozen_activation import validate_frozen_request
    validate_frozen_request(board,expected_version,expected_digest)
    if type(expected_epoch) is not int or not 1<=expected_epoch<=(1<<53)-1:
        raise ValueError("invalid_pdf_pilot_epoch")
    from app import lookup_board_session_on_connection
    async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read",readonly=True):
        identity=await lookup_board_session_on_connection(conn,board,token)
        admission=await read_admission_on_connection(conn,board)
        _,can_write,can_observe=ink_participant_capabilities(identity["role"],identity["participant_role"])
        if not (can_write or can_observe):
            raise PermissionError("pilot_pdf_role_denied")
        if admission!={"state":"pilot","epoch":expected_epoch,"version":expected_version}:
            raise PermissionError("pilot_pdf_epoch_changed")
        source=await read_source_on_connection(conn,board,expected_epoch,allow_pdf=True,expected_digest=expected_digest)
        if source["sourceDigest"]!=expected_digest or not source.get("pdfEvidence"):
            raise ValueError("pilot_pdf_source_mismatch")
        return {"protocol":1,"board":str(board),"account":str(identity["id"]),"admission":admission,
                "canWrite":can_write,"canObserve":can_observe,"source":source,
                "attachmentGrant":{"board":str(board),"author":str(identity["id"]),"pilotEpoch":expected_epoch,
                    "legacyVersion":expected_version,"sourceDigest":expected_digest,
                    "assets":source["attachmentAssets"],"pdfEvidence":source["pdfEvidence"]}}
