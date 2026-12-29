"""Owner-scoped, read-only retirement inventory. No mutation or deletion mode.

Use a separately provisioned read-only database login, on the explicitly
approved test environment. Never reuse DATABASE_URL implicitly. Output contains
board UUIDs and evidence only, no drawings, titles, people, credentials or
attachment names. A marker is not a deletion decision; another device may have
an unsent outbox, and active/trashed/imported boards may contain real work.
"""
import argparse
import asyncio
import ipaddress
import json
import os
from collections import Counter
from uuid import UUID

import asyncpg

from ink_writer_admission import writer_admission

FENCE_COLUMNS = frozenset(("ink_vnext_native", "ink_vnext_legacy_frozen", "ink_vnext_pilot_epoch"))
STREAM_TABLES = frozenset(("ink_vnext_streams", "ink_vnext_strokes", "ink_vnext_geometry", "ink_vnext_chunks",
    "ink_vnext_operations", "ink_vnext_receipts", "ink_vnext_queue_batches", "ink_vnext_imports",
    "ink_vnext_object_guards", "ink_vnext_mixed_orders", "ink_vnext_object_poses",
    "ink_vnext_rollback_stages", "ink_vnext_legacy_grants"))
BASE_TABLES = frozenset(("boards", "board_documents", "board_members", "board_assets", "account_users",
    "board_migration_admissions", "ink_vnext_board_metadata"))
BASE = """SELECT b.id,b.created_at,b.updated_at,b.deleted_at,b.is_pilot,d.version,
        coalesce((to_jsonb(b)->>'ink_vnext_native')::boolean,false) AS native,
        coalesce((to_jsonb(b)->>'ink_vnext_legacy_frozen')::boolean,false) AS frozen,
        coalesce((to_jsonb(b)->>'ink_vnext_pilot_epoch')::bigint,0) AS epoch,
        (SELECT count(*) FROM board_members m WHERE m.board_id=b.id AND m.user_id<>b.owner_id) AS other_members,
        (SELECT count(*) FROM board_assets a WHERE a.board_id=b.id) AS assets,
        EXISTS(SELECT 1 FROM board_assets a WHERE a.board_id=b.id AND a.created_by<>b.owner_id) AS other_asset_author,
        EXISTS(SELECT 1 FROM board_migration_admissions a WHERE a.board_id=b.id) AS prior_admin_import,
        EXISTS(SELECT 1 FROM ink_vnext_board_metadata a WHERE a.board_id=b.id) AS vnext_metadata"""
FULL_FIELDS = """,s.writer_mode AS mode,s.head,s.requires_pilot_epoch AS required,s.mixed_order_auto AS automatic,
        i.board_id IS NOT NULL AS imported,o.board_id IS NOT NULL AS ordered,
        r.board_id IS NOT NULL AS staged,r.epoch AS stage_epoch,r.released_epoch,r.ink_head AS stage_head,r.installed_version,
        i.object_pose_index_ready AND s.object_pose_checkpoint IS NOT NULL AS indexed,
        i.source_version=d.version AND o.legacy_version=d.version AS source_matches,
        coalesce(s.stroke_count,0) AS stroke_count,coalesce(s.point_count,0) AS point_count,
        (SELECT count(*) FROM ink_vnext_object_poses p WHERE p.board_id=b.id) AS object_count,
        EXISTS(SELECT 1 FROM ink_vnext_receipts a WHERE a.board_id=b.id AND a.actor<>b.owner_id)
         OR EXISTS(SELECT 1 FROM ink_vnext_operations a WHERE a.board_id=b.id AND a.actor<>b.owner_id)
         OR EXISTS(SELECT 1 FROM ink_vnext_strokes a WHERE a.board_id=b.id AND a.author<>b.owner_id) AS other_ink_actor"""
FROM = " FROM boards b LEFT JOIN board_documents d ON d.board_id=b.id "
FULL_FROM = """LEFT JOIN ink_vnext_streams s ON s.board_id=b.id
    LEFT JOIN ink_vnext_imports i ON i.board_id=b.id
    LEFT JOIN ink_vnext_mixed_orders o ON o.board_id=b.id
    LEFT JOIN ink_vnext_rollback_stages r ON r.board_id=b.id """


def classify(row, schema):
    if schema == "partial":
        return "unknown_partial_schema",None
    if schema == "absent":
        # Metadata and admin admission are normal migrations independent of the
        # optional journal. Rows in them imply evidence requiring review.
        clean = not (row["native"] or row["frozen"] or row["epoch"] or row["prior_admin_import"] or row["vnext_metadata"])
        return ("legacy" if clean else "unknown_inconsistent"),None
    state = writer_admission(row, allow_empty_legacy=True)["state"]
    if row["native"]:
        if state == "pilot" and row["indexed"] is True and row["source_matches"] is True and not row["prior_admin_import"] and not row["is_pilot"]:
            return "native_vnext_review",state
        # A native marker alone cannot prove a coherent, deletable board.
        return "unknown_native_state",state
    if state == "legacy" and not (row["prior_admin_import"] or row["vnext_metadata"]):
        return "legacy",state
    # Imported / preparing / suspended / rollback-grant users and archives are
    # never included in the native-only review group.
    return ("imported_or_transition" if state in ("pilot","preparing","suspended","rollback_staged","rollback_grant_required") else "unknown_inconsistent"),state


async def inventory(conn, owner, *, environment, expected_database, expected_address, expected_port):
    if environment not in ("beget-test", "isolated-test"):
        raise ValueError("unsupported_test_environment")
    async with conn.transaction(isolation="repeatable_read", readonly=True):
        identity = await conn.fetchrow("""SELECT current_database() AS database,host(inet_server_addr()) AS address,
            inet_server_port() AS port,current_schema() AS schema,current_setting('transaction_read_only') AS readonly""")
        if (identity["database"], identity["address"], identity["port"], identity["schema"], identity["readonly"]) != (
                expected_database, str(ipaddress.ip_address(expected_address)),expected_port,"public","on"):
            raise ValueError("database_identity_mismatch")
        columns = await conn.fetch("""SELECT table_name,column_name FROM information_schema.columns
            WHERE table_schema='public' AND (table_name='boards' OR table_name=ANY($1::text[]))""", list(BASE_TABLES|STREAM_TABLES))
        tables = {r["table_name"] for r in columns}
        if not BASE_TABLES <= tables:
            raise ValueError("unrecognized_base_schema")
        fence = FENCE_COLUMNS & {r["column_name"] for r in columns if r["table_name"] == "boards"}
        streams = STREAM_TABLES & tables
        schema = "full" if fence == FENCE_COLUMNS and streams == STREAM_TABLES else "absent" if not fence and not streams else "partial"
        if not await conn.fetchval("SELECT EXISTS(SELECT 1 FROM account_users WHERE id=$1)",owner):
            raise ValueError("owner_not_found")
        # Deliberately never query every owner, draw bodies, user identities or
        # payloads. Deleted boards remain relevant because they can be restored.
        rows = await conn.fetch(BASE+(FULL_FIELDS if schema=="full" else "")+FROM+(FULL_FROM if schema=="full" else "")+
            "WHERE b.owner_id=$1 ORDER BY b.created_at,b.id",owner)
        entries=[]
        for row in rows:
            kind,state=classify(row,schema)
            foreign_ink=row["other_ink_actor"] if schema=="full" else None
            entries.append({"board_id":str(row["id"]),"created_at":row["created_at"].isoformat(),
                "updated_at":row["updated_at"].isoformat(),"trashed":row["deleted_at"] is not None,
                "classification":kind,"writer_admission":state,"native_marker":row["native"],
                "frozen_marker":row["frozen"],"epoch":row["epoch"],"legacy_document_version":row["version"],
                "is_pilot":row["is_pilot"],"stream_head":row["head"] if schema=="full" else None,
                "strokes":row["stroke_count"] if schema=="full" else None,
                "points":row["point_count"] if schema=="full" else None,
                "objects":row["object_count"] if schema=="full" else None,
                "other_members":row["other_members"],"attachments":row["assets"],
                "other_asset_author":row["other_asset_author"],"other_ink_actor":foreign_ink,
                # Review only: no assertion that a board may be removed.
                "owner_only_review":kind=="native_vnext_review" and not row["other_members"] and not row["other_asset_author"] and foreign_ink is False})
        return {"read_only":True,"scope":"single_confirmed_owner","environment_label":environment,
            "identity":dict(identity),"owner_id":str(owner),"schema":schema,"counts":dict(Counter(r["classification"] for r in entries)),
            "boards":entries,"limitations":["Environment label is caller-attested; verify the database identity independently.",
                "No other owner was inspected. This does not certify global gateway retirement.",
                "No browser outbox/session inspection. Review exact IDs and every attachment before a separately approved action."]}


def arguments():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--environment",choices=("beget-test","isolated-test"),required=True)
    parser.add_argument("--owner",type=UUID,required=True,help="Exact confirmed owner UUID (not a username or display name)")
    parser.add_argument("--expect-db",required=True)
    parser.add_argument("--expect-server-address",type=ipaddress.ip_address,required=True)
    parser.add_argument("--expect-server-port",type=int,required=True)
    return parser.parse_args()


async def main():
    args=arguments()
    dsn=os.environ.get("LEKTRUS_VNEXT_INVENTORY_DSN")
    if not dsn:
        raise SystemExit("Set LEKTRUS_VNEXT_INVENTORY_DSN to an explicitly approved read-only test connection.")
    conn=None
    try:
        conn=await asyncpg.connect(dsn, timeout=5, command_timeout=15, server_settings={
            "application_name":"lektrus-vnext-retirement-inventory","default_transaction_read_only":"on",
            "search_path":"public","lock_timeout":"1000","statement_timeout":"10000"})
        result=await inventory(conn,args.owner,environment=args.environment,expected_database=args.expect_db,
            expected_address=args.expect_server_address,expected_port=args.expect_server_port)
        print(json.dumps(result,ensure_ascii=False,indent=2))
    except (ValueError,asyncpg.PostgresError,TimeoutError,OSError) as exc:
        # Do not echo credentials, raw DSN, SQL records or user data from errors.
        reason=str(exc) if isinstance(exc,ValueError) and str(exc) in ("unsupported_test_environment","database_identity_mismatch","unrecognized_base_schema","owner_not_found") else type(exc).__name__
        raise SystemExit("Inventory refused: "+reason) from None
    finally:
        if conn is not None:
            await conn.close()


if __name__ == "__main__":
    asyncio.run(main())
