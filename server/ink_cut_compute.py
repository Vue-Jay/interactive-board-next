"""Keep tiny linear clipping jobs off the shared executor queue.

The limit is deliberately conservative; large work still yields the event loop.
The caller holds the authoritative stream transaction and supplies the same
geometry calculation in both paths.
"""
import asyncio

INLINE_CUT_POINTS=128


async def compute_cut(raw,calculate,*args):
    if len(raw)<=INLINE_CUT_POINTS:
        return calculate(raw,*args)
    return await asyncio.to_thread(calculate,raw,*args)
