"""Bounded metadata-only diagnostics. Telemetry must not break document saves."""
import asyncio
import json
import logging
import time
from collections import deque
from datetime import datetime, timezone
from typing import Literal
from pathlib import Path
from uuid import UUID
from pydantic import BaseModel, Field, ConfigDict, ValidationError

MAX_EVENTS = 12000
MAX_CLIENT_BATCH_ROWS = 120
TRACE_KINDS = ("cursor","ink_motion","live_ink","live_erase","object_transform","object_preview","editor_mutation")
UTC_MAX_MS = 253402300799999

class SyncTraceEnvelope(BaseModel):
    model_config = ConfigDict(extra="forbid")
    trace_id: str = Field(pattern=r"^[0-9a-f-]{32,36}:[1-9][0-9]{0,15}$")
    action_at_ms: int = Field(ge=0,le=UTC_MAX_MS)
    sent_at_ms: int = Field(ge=0,le=UTC_MAX_MS)
    sender_clock: Literal["server","device"]
    sender_uncertainty_ms: int | None = Field(None,ge=0,le=2000)
    motion_seq: int | None = Field(None,ge=1,le=2**53-1)
    motion_client_id: str | None = Field(None,pattern=r"^[a-zA-Z0-9_-]{1,96}$")

class SyncTraceRow(SyncTraceEnvelope):
    kind: Literal["cursor","ink_motion","live_ink","live_erase","object_transform","object_preview","editor_mutation"]
    phase: Literal["sent","received","frame"]
    sender_id: str | None = Field(None,pattern=r"^[0-9a-f-]{36}$")
    server_received_at_ms: int | None = Field(None,ge=0,le=UTC_MAX_MS)
    server_relay_at_ms: int | None = Field(None,ge=0,le=UTC_MAX_MS)
    received_at_ms: int | None = Field(None,ge=0,le=UTC_MAX_MS)
    frame_at_ms: int | None = Field(None,ge=0,le=UTC_MAX_MS)
    receiver_clock: Literal["server","device"] | None = None
    receiver_uncertainty_ms: int | None = Field(None,ge=0,le=2000)
    frame_status: Literal["model_applied","after_dispatch","hidden","unobserved"] | None = None
    frame_clock: Literal["server","device"] | None = None
    frame_uncertainty_ms: int | None = Field(None,ge=0,le=2000)

class RevisionTraceRow(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["document_revision"]
    trace_id: str = Field(pattern=r"^revision:[0-9]{1,19}$")
    version: int = Field(ge=0,le=2**63-1)
    phase: Literal["received","applied","frame","ack"]
    sender_id: str | None = Field(None,pattern=r"^[0-9a-f-]{36}$")
    server_committed_at_ms: int | None = Field(None,ge=0,le=UTC_MAX_MS)
    server_revision_at_ms: int | None = Field(None,ge=0,le=UTC_MAX_MS)
    time_ms: int = Field(ge=0,le=UTC_MAX_MS)
    request_started_at_ms: int | None = Field(None,ge=0,le=UTC_MAX_MS)
    clock: Literal["server","device"]
    uncertainty_ms: int | None = Field(None,ge=0,le=2000)
    frame_status: Literal["model_applied","hidden","unobserved"] | None = None


class InkLifecycleSample(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: Literal["handoff","ack_missing","conflicting_revision","tombstone","expired","reset","tail_missing","capacity","stale_packet"]
    count: int = Field(ge=1,le=2**53-1)
    first_at_ms: int = Field(ge=0,le=UTC_MAX_MS)
    last_at_ms: int = Field(ge=0,le=UTC_MAX_MS)
    version: int = Field(ge=0,le=2**63-1)
    motion_seq: int = Field(ge=0,le=2**53-1)
    motion_client_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,96}$")
    sender_id: str = Field(pattern=r"^[0-9a-f-]{36}$")
    clock: Literal["server","device"]
    uncertainty_ms: int | None = Field(None,ge=0,le=2000)

class SyncJournalEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    event: Literal["object_change","save_ack","save_error","revision_applied","revision_deferred",
                   "revision_rejected","revision_presented","socket_online","socket_offline","socket_reconnecting","network_online","network_offline",
                   "session_start","session_end","visibility_changed","state_checkpoint","ink_rebased","board_document_ready","board_first_frame","board_startup_performance","board_active_performance","board_work_sample",
                   "revision_waiting","revision_settled","revision_wait_sample","ink_save_sample","ink_ack_sample","ink_pipeline_sample","live_dispatch_sample","live_delivery_sample","socket_rtt","action_trace_batch","action_trace_stats","ink_lifecycle","socket_diagnostic","permission_transition","permission_restored","permission_recovery_failed","save_exit_unconfirmed"]
    version: int | None = Field(None, ge=0, le=2**63-1)
    expected_version: int | None = Field(None, ge=0, le=2**63-1)
    status: int | None = Field(None, ge=0, le=599)
    conflict_source: Literal["known_peer_revision","other_conflict"] | None = None
    elapsed_ms: int | None = Field(None, ge=0, le=86400000)
    count: int | None = Field(None, ge=0, le=10000)
    added: int | None = Field(None, ge=0, le=10000)
    changed: int | None = Field(None, ge=0, le=10000)
    removed: int | None = Field(None, ge=0, le=10000)
    transport: Literal["socket","http"] | None = None
    session_id: str | None = Field(None, min_length=32, max_length=36, pattern=r"^[0-9a-f-]+$")
    sequence: int | None = Field(None, ge=1, le=2**53-1)
    occurred_at_ms: int | None = Field(None, ge=0, le=2**53-1)
    session_elapsed_ms: int | None = Field(None, ge=0, le=2**53-1)
    build_id: str | None = Field(None, min_length=1, max_length=96, pattern=r"^[a-zA-Z0-9_.-]+$")
    platform: Literal["web","android","ios"] | None = None
    dropped_count: int | None = Field(None, ge=0, le=2**53-1)
    fingerprint: str | None = Field(None, pattern=r"^[0-9a-f]{16}$")
    local_fingerprint: str | None = Field(None, pattern=r"^[0-9a-f]{16}$")
    ack_canonical_fingerprint: str | None = Field(None, pattern=r"^[0-9a-f]{16}$")
    local_canonical_fingerprint: str | None = Field(None, pattern=r"^[0-9a-f]{16}$")
    canonical_failed: bool | None = None
    canonical_ms: int | None = Field(None, ge=0, le=86400000)
    raster_pixels: int | None = Field(None, ge=0, le=41943040000)
    raster_layers: int | None = Field(None, ge=0, le=10000)
    local_backup_valid: bool | None = None
    local_backup_chars: int | None = Field(None, ge=0, le=100000000)
    local_backup_write_ms: int | None = Field(None, ge=0, le=86400000)
    local_backup_failed: bool | None = None
    local_backup_pending: bool | None = None
    work_phase: Literal["fingerprint","draft_serialize","revision_receive","eraser_geometry","eraser_frame","eraser_finish","ink_raster","long_task"] | None = None
    pending: bool | None = None
    deferred_version: int | None = Field(None, ge=0, le=2**63-1)
    reason: Literal["save_in_flight","gesture"] | None = None
    socket_reason: Literal["token_rotation","server_close","heartbeat_timeout","commit_ack_timeout","send_failed","pong_delayed","send_backpressure"] | None = None
    close_code: int | None = Field(None,ge=1000,le=4999)
    buffered_bytes: int | None = Field(None,ge=0,le=2147483647)
    role: Literal["owner","co_teacher","student","observer"] | None = None
    history_reset: bool | None = None
    permission_previous_role: Literal["owner","co_teacher","student","observer"] | None = None
    permission_reason: Literal["hold_unavailable","archive_unavailable","role_changed","revision_advanced","archive_unsealed","access_unavailable","server_unavailable","other"] | None = None
    save_stage: Literal["attachment_check","server_response","local_copy","prepare","pending"] | None = None
    visibility: Literal["visible","hidden"] | None = None
    ink: bool | None = None
    dirty: bool | None = None
    first_version: int | None = Field(None, ge=0, le=2**63-1)
    sequence_end: int | None = Field(None, ge=1, le=2**53-1)
    last_occurred_at_ms: int | None = Field(None, ge=0, le=2**53-1)
    event_count: int | None = Field(None, ge=1, le=10000)
    live_type: Literal["cursor","ink_motion","ink_motion_ack","live_ink","live_erase","object_transform","object_preview","editor_mutation"] | None = None
    slow_frames: int | None = Field(None, ge=0, le=10000)
    max_ms: int | None = Field(None, ge=0, le=86400000)
    window_ms: int | None = Field(None, ge=0, le=86400000)
    uncertainty_ms: int | None = Field(None, ge=0, le=86400000)
    traces: list[SyncTraceRow | RevisionTraceRow] | None = Field(None,min_length=1,max_length=32)
    trace_sample_skipped: int | None = Field(None,ge=0,le=2**53-1)
    trace_overload_skipped: int | None = Field(None,ge=0,le=2**53-1)
    ink_lifecycle: list[InkLifecycleSample] | None = Field(None,min_length=1,max_length=9)

class SyncJournalBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    events: list[dict] = Field(min_length=1,max_length=MAX_CLIENT_BATCH_ROWS)

    def validated_events(self):
        accepted = []
        rejected = 0
        for raw in self.events:
            try:
                accepted.append(SyncJournalEvent.model_validate(raw).model_dump(exclude_none=True))
            except ValidationError:
                rejected += 1
        return accepted, rejected

async def write_sync_events(pool, board_id, actor_id, source, events):
    try:
        async with pool.acquire(timeout=1) as conn:
            async with conn.transaction():
                if source=="client":
                    # One batch per actor/board per five seconds, even with multiple tabs.
                    if await conn.fetchval("""SELECT EXISTS(SELECT 1 FROM board_sync_journal
                        WHERE board_id=$1 AND actor_id=$2 AND source='client'
                        AND created_at>now()-interval '5 seconds')""",board_id,actor_id):
                        return False
                await conn.executemany("""INSERT INTO board_sync_journal(board_id,actor_id,source,event)
                    VALUES($1,$2,$3,$4::jsonb)""",
                    [(board_id,actor_id,source,json.dumps(event)) for event in events])
                await conn.execute("""DELETE FROM board_sync_journal WHERE board_id=$1 AND id < (
                    SELECT id FROM board_sync_journal WHERE board_id=$1 ORDER BY id DESC OFFSET $2 LIMIT 1
                )""",board_id,MAX_EVENTS-1)
                await conn.execute("DELETE FROM board_sync_journal WHERE created_at<now()-interval '7 days'")
        return True
    except Exception:
        logging.getLogger("lektrus.sync_journal").warning("Technical journal write failed",exc_info=True)
        return False

async def read_sync_events(conn,board_id):
    rows=await conn.fetch("""SELECT id,actor_id,source,created_at,event FROM board_sync_journal
        WHERE board_id=$1 AND created_at>=now()-interval '7 days' ORDER BY id DESC LIMIT $2""",board_id,MAX_EVENTS)
    return [{"id":row["id"],"actor_id":str(row["actor_id"]) if row["actor_id"] else None,
             "source":row["source"],"created_at":row["created_at"].isoformat(),
             **(json.loads(row["event"]) if isinstance(row["event"],str) else row["event"])} for row in reversed(rows)]


def deployed_web_build(path=Path("/srv/web/web-build.json")):
    # Both the API and this generated web manifest are baked into the same
    # Amvera image. Tag server rows with the artifact that served them, not
    # the current export's build or an unverified Git commit.
    try:
        value=json.loads(path.read_text(encoding="utf-8"))["build"]
        if isinstance(value,str):
            return str(UUID(value))
    except (OSError,ValueError,TypeError,KeyError):
        pass
    return None


class ServerSyncJournal:
    """One bounded writer per app. Saves never wait for diagnostic storage."""
    def __init__(self, pool):
        self.pool = pool
        self.build_id = deployed_web_build()
        self.queue = deque()
        self.task = None
        self.dropped = 0
        self.ink_sampled = {}
        self.trace_buffers = {}
        self.trace_dropped = 0
        self.vnext_batches = {}
        self.vnext_dropped = 0

    def submit(self, board_id, actor_id, event):
        if len(self.queue) >= 512:
            self.dropped += 1
            return
        if self.build_id:
            event = {**event,"server_build_id":self.build_id}
        self.queue.append((board_id, actor_id, event))
        if self.task is None or self.task.done():
            self.task = asyncio.create_task(self._run())

    def sample_ink(self, board_id, actor_id):
        now = time.monotonic()
        key = (board_id, actor_id)
        if now - self.ink_sampled.get(key, -10) < 5:
            return False
        if len(self.ink_sampled) >= 512:
            self.ink_sampled = {k:v for k,v in self.ink_sampled.items() if now-v<5}
        if len(self.ink_sampled) >= 512 and key not in self.ink_sampled:
            return False
        self.ink_sampled[key] = now
        return True

    def flush_trace(self, board_id):
        entry = self.trace_buffers.pop(board_id, None)
        if entry and entry[1]:
            if len(self.queue) >= 128:
                self.trace_dropped += len(entry[1])
            else:
                self.submit(board_id, None, {"event":"action_trace_batch","traces":entry[1],"event_count":len(entry[1])})

    def record_trace(self, board_id, trace):
        # Bounded server-side batching; no queries or awaits on the live relay.
        now = time.monotonic()
        entry = self.trace_buffers.get(board_id)
        if entry and now-entry[0]>=10:
            self.flush_trace(board_id)
            entry = None
        if entry is None:
            if len(self.trace_buffers)>=128:
                self.trace_dropped += 1
                return
            entry = (now, [])
            self.trace_buffers[board_id] = entry
        if len(entry[1])>=64:
            self.trace_dropped += 1
            return
        entry[1].append(trace)

    def record_vnext_phases(self, board_id, actor_id, epoch, phases):
        from ink_write_diagnostics import PHASES
        window = self.vnext_batches.get((board_id, actor_id, epoch))
        if not window or not phases:
            return
        totals = window.setdefault("write_phases", {})
        for name, sample in phases.items():
            if name not in PHASES:
                continue
            row = totals.setdefault(name, {"count":0, "total_ms":0, "max_ms":0})
            row["count"] += sample["count"]
            row["total_ms"] += sample["total_ms"]
            row["max_ms"] = max(row["max_ms"], sample["max_ms"])

    def record_vnext_batch(self, board_id, actor_id, epoch, operations, receipts, elapsed_ms, *, phases=None):
        """Post-COMMIT metadata only; no queries, geometry, payload or ACK wait.

        Count new operations separately from duplicate receipts. Shared buffer
        allows an admin export to include the active sockets' latest window.
        """
        if len(operations) != len(receipts):
            self.vnext_dropped += len(receipts)
            return
        now = time.monotonic()
        key = (board_id, actor_id, epoch)
        entry = self.vnext_batches.get(key)
        if entry and now-entry["started"] >= 15:
            self._flush_vnext_key(key)
            entry = None
        if entry is None:
            if len(self.vnext_batches) >= 512:
                self.vnext_dropped += len(receipts)
                return
            entry = {"started":now, "batches":0, "count":0, "duplicates":0,
                     "operation_counts":{}, "first_ink_sequence":None, "last_ink_sequence":None,
                     "max_submit_ms":0, "submit_total_ms":0}
            self.vnext_batches[key] = entry
        self.record_vnext_phases(board_id, actor_id, epoch, phases)
        entry["batches"] += 1
        entry["max_submit_ms"] = max(entry["max_submit_ms"], elapsed_ms)
        entry["submit_total_ms"] += elapsed_ms
        for operation, receipt in zip(operations, receipts):
            if receipt.duplicate:
                entry["duplicates"] += 1
                continue
            entry["count"] += 1
            # The journal has already validated each operation's type.
            kind = operation["type"]
            counts = entry["operation_counts"]
            counts[kind] = counts.get(kind, 0) + 1
            first, last = entry["first_ink_sequence"], entry["last_ink_sequence"]
            entry["first_ink_sequence"] = receipt.sequence if first is None else min(first, receipt.sequence)
            entry["last_ink_sequence"] = receipt.sequence if last is None else max(last, receipt.sequence)

    def _flush_vnext_key(self, key):
        entry = self.vnext_batches.pop(key, None)
        if entry is None:
            return
        board_id, actor_id, epoch = key
        started = entry.pop("started")
        for sample in entry.get("write_phases", {}).values():
            for field in ("total_ms", "max_ms"):
                sample[field] = round(sample[field], 3)
        self.submit(board_id, actor_id, {"event":"vnext_commit_batch","engine":"vnext",
            "epoch":epoch, "transport":"socket", "window_ms":round((time.monotonic()-started)*1000),
            "occurred_at_ms":round(time.time()*1000), **entry})

    def flush_vnext(self, board_id=None):
        for key in list(self.vnext_batches):
            if board_id is None or key[0] == board_id:
                self._flush_vnext_key(key)

    async def _run(self):
        while self.queue:
            board_id, actor_id, event = self.queue.popleft()
            events = [event]
            # Coalesce already queued records from the same actor/board;
            # never sleep to fill a batch, and preserve per-actor order.
            while self.queue and len(events)<40 and self.queue[0][:2]==(board_id,actor_id):
                events.append(self.queue.popleft()[2])
            if not await write_sync_events(self.pool, board_id, actor_id, "server", events):
                self.dropped += len(events)

    async def drain(self, timeout=2):
        if self.task is not None:
            try:
                await asyncio.wait_for(asyncio.shield(self.task), timeout)
            except asyncio.TimeoutError:
                pass

    async def close(self):
        self.flush_vnext()
        for board_id in list(self.trace_buffers):
            self.flush_trace(board_id)
        await self.drain()
        if self.task and not self.task.done():
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)

    def metadata(self):
        return {**({"server_build_id":self.build_id} if self.build_id else {}),
                "server_trace_dropped_since_start": self.trace_dropped,
                "server_trace_buffered": sum(len(entry[1]) for entry in self.trace_buffers.values()),
                "server_writer_dropped_since_start": self.dropped,
                "server_vnext_receipts_dropped_since_start": self.vnext_dropped,
                "server_vnext_windows_buffered":len(self.vnext_batches),
                "server_writer_pending": len(self.queue) + int(self.task is not None and not self.task.done())}


def server_sync_journal(app):
    existing = getattr(app.state, "sync_journal", None)
    if existing is None or existing.pool is not app.state.pool:
        existing = ServerSyncJournal(app.state.pool)
        app.state.sync_journal = existing
    return existing


def export_metadata(rows, version, writer):
    return {"schema_version": 2, "trace_version": 2, "trace_time_unit": "unix_epoch_ms_utc",
            "trace_clock_note": "server estimates include uncertainty; device timestamps are uncalibrated; frame is a browser rendering opportunity, not measured pixels",
            "trace_live_sampling": {"cursor_interval_ms":1000,"other_interval_ms":250,"receiver_samples_per_second":16,"client_buffer_records":128,"server_batch_interval_ms":10000,"server_buffer_records_per_board":64},
            "trace_notes": "Live motion is sampled; durable revisions are traced individually when observed, subject to overload limits; actor_id identifies the reporting participant, sender_id the origin; revision IDs are board scoped.",
            "timing_sample_notes": "ink_ack_sample summarizes individual client commit ACKs (count, last elapsed_ms, max_ms); ink_pipeline_sample is the duration of a complete multi-commit stream, not per-request latency. revision_wait_sample summarizes completed waits; waits >=500 ms are also logged individually.",
            "ink_lifecycle_notes": "Counters aggregated per reason per five seconds; first and last UTC time, latest sender/client/sequence/version. Handoff is expected; ack_missing, tail_missing, capacity, expired are diagnostic anomalies. No geometry or content.",
            "vnext_journal_version": 1,
            "vnext_timing_note": "Submit duration is server-side admission plus commit, not network RTT or peer rendering. Counts are best-effort diagnostic windows, not the durable operation journal. Duplicate receipts are counted separately.",
            "retention_days": 7, "max_events": MAX_EVENTS,
            "possibly_truncated": len(rows) == MAX_EVENTS,
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "latest_server_version": version,
            "client_batch_interval_ms": 15000, "client_busy_batch_interval_ms": 5500,
            "client_max_batch_rows": MAX_CLIENT_BATCH_ROWS, "ink_server_sample_interval_ms": 5000,
            **writer.metadata()}


async def read_vnext_export_state(conn, board_id):
    """Distinguish source document version from live operation sequence.

    Existing installations without the optional vNext schema still export
    their original technical journal. No operation bodies are returned.
    """
    flags = await conn.fetchrow("""SELECT to_jsonb(b)->>'ink_vnext_native' AS native,
        to_jsonb(b)->>'ink_vnext_legacy_frozen' AS frozen,
        to_jsonb(b)->>'ink_vnext_pilot_epoch' AS epoch
        FROM boards b WHERE b.id=$1""", board_id)
    if flags is None:
        return None
    if not await conn.fetchval("SELECT to_regclass('ink_vnext_streams') IS NOT NULL"):
        return None if flags["frozen"] is None and flags["epoch"] is None else {"state":"schema_unavailable"}
    stream = await conn.fetchrow("""SELECT head,checkpoint_sequence,writer_mode
        FROM ink_vnext_streams WHERE board_id=$1""", board_id)
    if stream is None:
        return None
    return {"native":flags["native"]=="true", "legacy_frozen":flags["frozen"]=="true",
        "epoch":int(flags["epoch"]) if flags["epoch"] is not None else None,
        "writer_mode":stream["writer_mode"], "head":stream["head"],
        "checkpoint_sequence":stream["checkpoint_sequence"]}
