"""Short-lived room-local public snapshots; no cached authorization or archives."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass
from types import MappingProxyType

MAX_CACHED_SNAPSHOT_BYTES = 4 * 1024 * 1024
SNAPSHOT_TTL = 3.0


@dataclass(frozen=True, slots=True)
class LiveView:
    sequence: int
    _strokes: MappingProxyType
    object_poses: MappingProxyType | None = None
    layout: dict | None = None


@dataclass(frozen=True, slots=True)
class SnapshotBundle:
    sequence: int
    frames: tuple[str, ...] | None
    view: LiveView | None


def pack_snapshot(state, packets, *, max_bytes=MAX_CACHED_SNAPSHOT_BYTES, include_object_poses=False):
    """Share immutable public bytes when small; otherwise share only live geometry.

    Strokes and chunks are immutable. Never retain the recovered archive or
    tombstones in a cached or in-flight public snapshot.
    """
    poses=getattr(state,"object_poses",None)
    if include_object_poses:
        if poses is None:
            raise ValueError("object_pose_checkpoint_required")
        poses=MappingProxyType(dict(poses))
    else:
        if poses is not None and any(p.generation>1 for p in poses.values()):
            raise ValueError("object_motion_delivery_not_enabled")
        poses=None
    # Keep the exact public layer revision, including ID slots for strokes
    # currently cut or erased. A later undo restores the same identity.
    # No archived points, author data or undo records are retained here.
    layout = getattr(state,"layout",None) if include_object_poses else None
    view = LiveView(state.sequence, MappingProxyType(dict(state._strokes)),poses,layout)
    frames = []
    used = 0
    for frame in packets(view):
        used += len(frame.encode("utf-8"))
        if used > max_bytes:
            return SnapshotBundle(view.sequence, None, view)
        frames.append(frame)
    return SnapshotBundle(view.sequence, tuple(frames), None)


async def finish_started(work):
    """Do not release a CPU/pool budget while cancelled thread work still runs."""
    task = asyncio.create_task(work)
    try:
        return await asyncio.shield(task)
    except asyncio.CancelledError:
        while not task.done():
            try:
                await asyncio.shield(task)
            except asyncio.CancelledError:
                continue
            except Exception:
                break
        if not task.cancelled():
            task.exception()
        raise


class InkSnapshotCache:
    def __init__(self, *, ttl=SNAPSHOT_TTL):
        self._lock = asyncio.Lock()
        self._entry = None
        self._expiry = None
        self._ttl = ttl
        self._closed = False

    def _clear(self):
        if self._expiry is not None:
            self._expiry.cancel()
        self._expiry = None
        self._entry = None

    async def get(self, authorized_head, build):
        # Every caller obtains its own fresh authorized watermark, including
        # cache hits. Serializing only preparation avoids a recover stampede.
        # The caller must reauthorize every frame before sending it.
        async with self._lock:
            if self._closed:
                raise RuntimeError("snapshot_cache_closed")
            head = await authorized_head()
            if self._entry is not None and self._entry.sequence == head:
                return self._entry
            self._clear()
            result = await build()
            if result.sequence < head:
                raise RuntimeError("snapshot_head_regressed")
            if not self._closed:
                self._entry = result
                self._expiry = asyncio.get_running_loop().call_later(self._ttl, self._clear)
            return result

    def close(self):
        self._closed = True
        self._clear()
