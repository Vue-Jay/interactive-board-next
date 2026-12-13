"""Synthetic browser classroom accounts; only used with disposable test databases."""
from uuid import uuid4


async def seed_browser_students(pool, board, teacher, student, participant_count):
    if type(participant_count) is not int or not 2 <= participant_count <= 30:
        raise ValueError("unsupported_browser_classroom_size")
    extra = []
    async with pool.acquire() as conn, conn.transaction():
        assert await conn.fetchval("SELECT owner_id FROM boards WHERE id=$1", board) == teacher
        assert await conn.fetchval("SELECT count(*) FROM billing_students($1)", teacher) == 1
        # Free permits five students (six participants including the owner).
        # Grant an ordinary expiring Pro subscription only to the fixture owner.
        # Never disable the billing trigger, elevate to admin, or raise a cap.
        if participant_count > 6:
            assert await conn.execute("""UPDATE account_users
                SET subscription_plan='pro',subscription_until=now()+interval '1 day'
                WHERE id=$1 AND NOT is_admin""", teacher) == "UPDATE 1"
            assert await conn.fetchval("SELECT billing_unlimited($1)", teacher) is True
        for i in range(participant_count - 2):
            uid, email = uuid4(), f"ink-load-{i}@example.test"
            assert await conn.execute("""INSERT INTO account_users
                (id,email,password_hash,display_name,account_role,teacher_status,email_confirmed_at)
                SELECT $1,$2,password_hash,$3,'student','none',now() FROM account_users WHERE id=$4""",
                uid,email,f"Load participant {i}",student) == "INSERT 0 1"
            await conn.execute("""INSERT INTO board_members(board_id,user_id,role,participant_role)
                                  VALUES($1,$2,'editor','student')""",board,uid)
            extra.append((uid,email))
        assert await conn.fetchval("SELECT count(*) FROM billing_students($1)", teacher) == participant_count - 1
    return extra
