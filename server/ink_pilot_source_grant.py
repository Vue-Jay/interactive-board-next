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


def imported_source_config(row, epoch, *, with_manifest=False):
    document = decode(row["document"])
    manifest = mixed_manifest(document, normalized_order=row["item_order"])
    order = [obj.id for obj in manifest.objects]
    digest = hashlib.sha256(encode(document).encode("utf-8")).hexdigest()
    if (row["source_version"] != row["version"] or row["source_digest"] != digest
            or decode(row["object_order"]) != order
            or decode(row["retained_ink_ids"]) != list(manifest.retained_ink_ids)
            or row["requires_pilot_epoch"] is not True):
        raise ValueError("pilot_source_mismatch")
    require_pilot_static_legacy(manifest)
    if manifest.asset_ids:
        validate_raster_geometry(document)
    config = {"version":row["version"],"document":document,"epoch":epoch,
              "importedInkIds":list(manifest.stream_ink_ids),"sourceDigest":digest}
    return (config, manifest) if with_manifest else config


async def read_checked_source_config(conn, board, row, epoch, *, verify_files):
    config, manifest = await asyncio.to_thread(imported_source_config,row,epoch,with_manifest=True)
    actual = await require_imported_asset_inventory(
        conn,board,manifest,row["asset_inventory"],verify_files=verify_files,validate_rasters=verify_files)
    # The account and board are bound by the authenticated outer envelope.
    # This public subset does not disclose physical filenames or permit GET.
    config["rasterAssets"] = public_raster_inventory(actual)
    if manifest.asset_ids:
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


async def read_source_on_connection(conn, board, epoch):
    row = await conn.fetchrow("""SELECT d.version,d.item_order,lektrus_board_document(d) AS document,
        i.source_version,i.source_digest,i.object_order,i.retained_ink_ids,i.asset_inventory,s.requires_pilot_epoch
        FROM ink_vnext_imports i JOIN board_documents d ON d.board_id=i.board_id
        JOIN ink_vnext_streams s ON s.board_id=i.board_id WHERE i.board_id=$1""", board)
    if row is None:
        raise ValueError("pilot_import_required")
    return await read_checked_source_config(conn,board,row,epoch,verify_files=False)


async def read_controlled_writer_entry(pool, board, token):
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
            config = await read_source_on_connection(conn, board, admission["epoch"])
        return {"protocol":1,"board":str(board),"account":str(identity["id"]),
                "admission":admission,"canWrite":can_write,"canObserve":can_observe,"source":config}
