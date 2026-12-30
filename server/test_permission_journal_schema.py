from board_sync_journal import SyncJournalBatch

def test_permission_notice_metadata_has_closed_vocabulary():
    good=[
        dict(event="permission_transition",role="observer",permission_previous_role="student",version=4,dirty=True,local_backup_valid=False),
        dict(event="permission_restored",role="student",version=5,dirty=True,local_backup_valid=True,history_reset=True),
        dict(event="permission_recovery_failed",role="observer",version=4,permission_reason="archive_unavailable",status=0),
        dict(event="save_exit_unconfirmed",save_stage="server_response",status=403,local_backup_valid=False,pending=True),
    ]
    bad=[
        dict(event="permission_recovery_failed",permission_reason="private arbitrary content"),
        dict(event="permission_transition",role="observer",permission_previous_role="arbitrary"),
        dict(event="save_exit_unconfirmed",save_stage="arbitrary raw path"),
        dict(event="permission_restored",raw="private draft"),
    ]
    accepted,rejected=SyncJournalBatch(events=good+bad).validated_events()
    assert accepted==good and rejected==len(bad)
