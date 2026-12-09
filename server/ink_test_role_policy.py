async def allow_unlocked_test_ink(conn,board,identity,op,current,duplicate):
    # These disposable streams contain only unlocked pen/marker strokes.
    # This is NOT a production object policy.
    if identity["participant_role"] not in ("owner","co_teacher","student"):
        raise PermissionError("read_only")
