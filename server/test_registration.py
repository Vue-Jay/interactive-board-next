"""Synthetic email-confirmation tests: no real emails or user data."""
from datetime import datetime, timezone
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

import asyncpg
import pytest

import registration
from app import app
from test_api import client, sign_in


def enable_staging_mail(monkeypatch, sent):
    registration._attempts.clear()
    for key,value in {
        "LEKTRUS_ENABLE_REGISTRATION":"true",
        "LEKTRUS_SMTP_HOST":"smtp.example.test",
        "LEKTRUS_SMTP_PORT":"465",
        "LEKTRUS_SMTP_USERNAME":"pilot",
        "LEKTRUS_SMTP_PASSWORD":"ci-only",
        "LEKTRUS_SMTP_FROM":"noreply@example.test",
        "LEKTRUS_PUBLIC_ORIGIN":"https://lektrus.example",
    }.items():
        monkeypatch.setenv(key,value)

    async def fake_mail(to, link):
        sent.append((to,link))
    monkeypatch.setattr(registration,"send_confirmation_email",fake_mail)
    monkeypatch.setattr(registration,"send_password_reset_email",fake_mail)


def signup_data(email="newteacher@example.test", role="teacher", password="password-safe-123"):
    return {
        "email":email,"password":password,
        "name":"Учитель Lektrus","first_name":"Имя","last_name":"Фамилия",
        "role":role,
    }


@pytest.mark.asyncio
async def test_confirmation_and_reset_emails_have_clear_transactional_headers(monkeypatch):
    """MIME formatting is testable without any real SMTP traffic."""
    sent = []
    for key, value in {
        "LEKTRUS_SMTP_HOST": "smtp.example.test",
        "LEKTRUS_SMTP_PORT": "465",
        "LEKTRUS_SMTP_USERNAME": "system@example.test",
        "LEKTRUS_SMTP_PASSWORD": "ci-only",
        "LEKTRUS_SMTP_FROM": "system@example.test",
        "LEKTRUS_PUBLIC_ORIGIN": "https://lektrus.example",
    }.items():
        monkeypatch.setenv(key, value)

    class DummySMTP:
        def __init__(self, host, port, *, timeout, context):
            assert (host, port, timeout) == ("smtp.example.test", 465, 10)
            assert context is not None

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def login(self, username, password):
            assert (username, password) == ("system@example.test", "ci-only")

        def send_message(self, msg):
            sent.append(msg)

    monkeypatch.setattr(registration.smtplib, "SMTP_SSL", DummySMTP)
    await registration.send_confirmation_email(
        "new@example.test", "https://lektrus.example/confirm-email?token=test-token"
    )
    await registration.send_password_reset_email(
        "new@example.test", "https://lektrus.example/app?password-reset=reset-token"
    )
    assert len(sent) == 2
    for msg in sent:
        assert "Lektrus" in str(msg["From"])
        assert "system@example.test" in str(msg["From"])
        assert msg["To"] == "new@example.test"
        assert msg["Date"] and msg["Message-ID"]
        assert msg["Auto-Submitted"] == "auto-generated"
        assert msg.get_body(preferencelist=("plain",)).get_content()
        html = msg.get_body(preferencelist=("html",)).get_content()
        assert 'role="presentation"' in html and 'border-radius' in html
        assert 'bgcolor="#173961"' in html and "Telegram" in html
        assert "dkim-signature" not in msg  # DKIM belongs to the SMTP provider.
    assert "24 часа" in sent[0].get_body(preferencelist=("plain",)).get_content()
    assert "30 минут" in sent[1].get_body(preferencelist=("plain",)).get_content()
    assert "token=test-token" in sent[0].get_body(preferencelist=("html",)).get_content()
    assert "password-reset=reset-token" in sent[1].get_body(preferencelist=("html",)).get_content()


@pytest.mark.asyncio
async def test_verified_teacher_signup_without_admin_privileges(client,monkeypatch):
    sent=[]
    enable_staging_mail(monkeypatch,sent)
    data=signup_data(email="NEWTEACHER@EXAMPLE.TEST ")
    sign=await client.post("/api/v1/auth/signup",json=data)
    assert sign.status_code==202,sign.text
    assert "token" not in sign.text.lower()
    assert len(sent)==1
    email,link=sent[0]
    assert email=="newteacher@example.test"
    assert link.startswith("https://lektrus.example/confirm-email?token=")
    token=parse_qs(urlsplit(link).query)["token"][0]

    # A record exists but cannot be used before mailbox verification.
    blocked=await client.post("/api/v1/auth/login",json={
        "email":email,"password":data["password"]
    })
    assert blocked.status_code==401
    async with app.state.pool.acquire() as conn:
        row=await conn.fetchrow(
            """SELECT account_role,teacher_status,is_admin,
                      email_confirmed_at,password_hash
               FROM account_users WHERE email=$1""", email
        )
        secret=await conn.fetchrow(
            """SELECT token_sha256 FROM account_email_verifications
               WHERE user_id=(SELECT id FROM account_users WHERE email=$1)""",email
        )
    assert row["account_role"]=="teacher"
    assert row["teacher_status"]=="approved"
    assert not row["is_admin"]
    assert row["email_confirmed_at"] is None
    assert row["password_hash"] != data["password"]
    assert secret and secret["token_sha256"]!=token

    invalid=await client.post("/api/v1/auth/verify-email",json={"token":"x"*64})
    assert invalid.status_code==400
    verified=await client.post("/api/v1/auth/verify-email",json={"token":token})
    assert verified.status_code==200,verified.text
    verified_session=verified.json()
    assert verified_session["access_token"] and verified_session["refresh_token"]
    assert verified_session["user"]["account_role"]=="teacher"
    assert verified_session["user"]["teacher_status"]=="approved"
    assert (await client.post("/api/v1/auth/verify-email",
                              json={"token":token})).status_code==400
    logged=await client.post("/api/v1/auth/login",json={
        "email":email,"password":data["password"]
    })
    assert logged.status_code==200,logged.text
    session=logged.json()
    assert session["user"]["account_role"]=="teacher"
    assert session["user"]["teacher_status"]=="approved"
    assert session["user"]["is_admin"] is False

    # Existing confirmed account may not be silently re-created as pupil.
    duplicate=await client.post(
        "/api/v1/auth/signup",
        json=signup_data(email=email,role="student",password="other-pass-9876")
    )
    assert duplicate.status_code==202
    assert len(sent)==1
    async with app.state.pool.acquire() as conn:
        role=await conn.fetchval(
            "SELECT account_role FROM account_users WHERE email=$1",email
        )
    assert role=="teacher"


@pytest.mark.asyncio
async def test_configured_first_admin_is_granted_only_after_verified_signup(client,monkeypatch):
    sent=[]
    enable_staging_mail(monkeypatch,sent)
    monkeypatch.setenv("LEKTRUS_BOOTSTRAP_ADMIN_EMAIL","OWNER@example.test")

    # The configured owner is an administrator even if the form submits
    # the student role. The bootstrap address is always a teacher account.
    data=signup_data(email="owner@example.test",role="student")
    created=await client.post("/api/v1/auth/signup",json=data)
    assert created.status_code==202,created.text
    token=parse_qs(urlsplit(sent[0][1]).query)["token"][0]
    async with app.state.pool.acquire() as conn:
        pending=await conn.fetchrow(
            "SELECT account_role,teacher_status,is_admin,email_confirmed_at FROM account_users WHERE email=$1",
            data["email"],
        )
    assert pending["account_role"]=="teacher"
    assert pending["teacher_status"]=="approved"
    assert pending["is_admin"] is True
    assert pending["email_confirmed_at"] is None
    assert (await client.post("/api/v1/auth/login",json={
        "email":data["email"],"password":data["password"]
    })).status_code==401

    verified=await client.post("/api/v1/auth/verify-email",json={"token":token})
    assert verified.status_code==200,verified.text
    assert verified.json()["user"]["email"]=="owner@example.test"
    assert verified.json()["user"]["account_role"]=="teacher"
    assert verified.json()["user"]["is_admin"] is True

    # The configured address is a one-time bootstrap, not an admin signup
    # mode that can be reused for every later account.
    other=signup_data(email="another@example.test",role="teacher")
    assert (await client.post("/api/v1/auth/signup",json=other)).status_code==202
    async with app.state.pool.acquire() as conn:
        row=await conn.fetchrow(
            "SELECT is_admin FROM account_users WHERE email=$1",other["email"]
        )
    assert row["is_admin"] is False


@pytest.mark.asyncio
async def test_student_verification_then_claims_invitation(client,monkeypatch):
    sent=[]
    enable_staging_mail(monkeypatch,sent)
    _,teacher=await sign_in(client,"teacher@example.test")
    board=(await client.post("/api/v1/boards",headers=teacher,
                             json={"title":"Урок"})).json()["id"]
    invited=await client.post(
        f"/api/v1/boards/{board}/invitations",headers=teacher,
        json={"email":"newstudent@example.test","role":"viewer"}
    )
    assert invited.json()["kind"]=="invite"

    data=signup_data(email="newstudent@example.test",role="student")
    created=await client.post("/api/v1/auth/signup",json=data)
    assert created.status_code==202
    token=parse_qs(urlsplit(sent[0][1]).query)["token"][0]
    confirmed=await client.post("/api/v1/auth/verify-email",json={"token":token})
    assert confirmed.status_code==200
    logged=await client.post("/api/v1/auth/login",json={
        "email":data["email"],"password":data["password"]
    })
    assert logged.status_code==200,logged.text
    session=logged.json()
    student={"Authorization":"Bearer "+session["access_token"]}
    assert session["user"]["account_role"]=="student"
    assert session["user"]["teacher_status"]=="none"
    assert session["user"]["is_admin"] is False
    assert (await client.get(f"/api/v1/boards/{board}",headers=student)).status_code==404
    claim=await client.post("/api/v1/invitations/claim",headers=student)
    assert claim.status_code==200 and claim.json()["claimed"]==1
    assert (await client.get(f"/api/v1/boards/{board}",
                             headers=student)).json()["role"]=="viewer"


@pytest.mark.asyncio
async def test_pending_signup_retry_and_expired_link(client,monkeypatch):
    sent=[]
    enable_staging_mail(monkeypatch,sent)
    data=signup_data(email="pending@example.test")
    first=await client.post("/api/v1/auth/signup",json=data)
    assert first.status_code==202
    old_token=parse_qs(urlsplit(sent[0][1]).query)["token"][0]
    # Wrong password cannot rotate another person's pending email token.
    bad=await client.post(
        "/api/v1/auth/signup",
        json={**data,"password":"not-original-password"}
    )
    assert bad.status_code==202
    assert len(sent)==1
    retry=await client.post("/api/v1/auth/signup",json=data)
    assert retry.status_code==202
    assert len(sent)==2
    new_token=parse_qs(urlsplit(sent[1][1]).query)["token"][0]
    assert new_token!=old_token
    assert (await client.post("/api/v1/auth/verify-email",
                              json={"token":old_token})).status_code==400
    async with app.state.pool.acquire() as conn:
        await conn.execute(
            """UPDATE account_email_verifications
                  SET expires_at=now()-interval '1 second'
                WHERE user_id=(SELECT id FROM account_users WHERE email=$1)""",
            data["email"],
        )
    assert (await client.post("/api/v1/auth/verify-email",
                              json={"token":new_token})).status_code==400
    assert (await client.post("/api/v1/auth/login",json={
        "email":data["email"],"password":data["password"]
    })).status_code==401


@pytest.mark.asyncio
async def test_password_recovery_is_private_single_use_and_revokes_sessions(client,monkeypatch):
    sent=[]
    enable_staging_mail(monkeypatch,sent)
    monkeypatch.setenv("LEKTRUS_ENABLE_REGISTRATION","false")
    login,headers=await sign_in(client,"teacher@example.test")

    unknown=await client.post("/api/v1/auth/password-reset/request",json={
        "email":"unknown@example.test"
    })
    known=await client.post("/api/v1/auth/password-reset/request",json={
        "email":"TEACHER@example.test"
    })
    assert unknown.status_code==known.status_code==202
    assert unknown.json()==known.json()
    assert len(sent)==1 and sent[0][0]=="teacher@example.test"
    link=sent[0][1]
    assert "/app?password-reset=" in link
    token=parse_qs(urlsplit(link).query)["password-reset"][0]
    async with app.state.pool.acquire() as conn:
        stored=await conn.fetchrow(
            "SELECT token_sha256,expires_at FROM account_password_resets WHERE user_id=$1",
            UUID(login["user"]["id"]),
        )
        assert stored["token_sha256"]!=token
        assert stored["expires_at"]>datetime.now(timezone.utc)

    completed=await client.post("/api/v1/auth/password-reset/complete",json={
        "token":token,"password":"new-safe-password-456"
    })
    assert completed.status_code==200,completed.text
    assert (await client.get("/api/v1/auth/me",headers=headers)).status_code==401
    assert (await client.post("/api/v1/auth/password-reset/complete",json={
        "token":token,"password":"another-safe-password-789"
    })).status_code==400
    assert (await client.post("/api/v1/auth/login",json={
        "email":"teacher@example.test","password":"new-safe-password-456"
    })).status_code==200
    assert (await client.post("/api/v1/auth/login",json={
        "email":"teacher@example.test","password":"integration-test-password"
    })).status_code==401


@pytest.mark.asyncio
async def test_password_recovery_rejects_expired_link(client,monkeypatch):
    sent=[]
    enable_staging_mail(monkeypatch,sent)
    await client.post("/api/v1/auth/password-reset/request",json={"email":"teacher@example.test"})
    token=parse_qs(urlsplit(sent[0][1]).query)["password-reset"][0]
    async with app.state.pool.acquire() as conn:
        await conn.execute(
            "UPDATE account_password_resets SET expires_at=now()-interval '1 second'"
        )
    response=await client.post("/api/v1/auth/password-reset/complete",json={
        "token":token,"password":"new-safe-password-456"
    })
    assert response.status_code==400


@pytest.mark.asyncio
async def test_signup_smtp_timeout_is_retryable(client, monkeypatch):
    """Mail failure must not confirm an account or prevent a safe retry."""
    sent = []
    enable_staging_mail(monkeypatch, sent)

    async def simulated_timeout(_email, _link):
        raise TimeoutError()

    monkeypatch.setattr(registration, "send_confirmation_email", simulated_timeout)
    data = signup_data(email="mail-timeout@example.test")
    failed = await client.post("/api/v1/auth/signup", json=data)
    assert failed.status_code == 503
    assert "отправить письмо" in failed.json()["detail"].lower()
    assert not sent

    async with app.state.pool.acquire() as conn:
        pending = await conn.fetchrow(
            "SELECT id, email_confirmed_at FROM account_users WHERE email=$1",
            data["email"],
        )
    assert pending and pending["email_confirmed_at"] is None

    async def simulated_success(_email, link):
        sent.append(link)

    monkeypatch.setattr(registration, "send_confirmation_email", simulated_success)
    retry = await client.post("/api/v1/auth/signup", json=data)
    assert retry.status_code == 202
    assert len(sent) == 1


@pytest.mark.asyncio
async def test_registration_disabled_or_no_mail_fails_closed(client,monkeypatch):
    registration._attempts.clear()
    data=signup_data(email="offline@example.test")
    monkeypatch.delenv("LEKTRUS_ENABLE_REGISTRATION",raising=False)
    disabled=await client.post("/api/v1/auth/signup",json=data)
    assert disabled.status_code==503
    monkeypatch.setenv("LEKTRUS_ENABLE_REGISTRATION","true")
    monkeypatch.delenv("LEKTRUS_SMTP_HOST",raising=False)
    missing=await client.post("/api/v1/auth/signup",json=data)
    assert missing.status_code==503
    assert (await client.post("/api/v1/auth/signup",json={
        **data,"role":"admin"
    })).status_code==422
    async with app.state.pool.acquire() as conn:
        assert await conn.fetchval(
            "SELECT count(*) FROM account_users WHERE email=$1",data["email"]
        )==0


def test_beget_email_brand_links_do_not_leave_test_host():
    from registration import build_account_email
    from feedback_mail import build_feedback_email
    from uuid import uuid4
    for host, other in [('lectrus.ru','lektrus.ru'),('lektrus.ru','lectrus.ru')]:
        origin = 'https://' + host
        for reset in (True, False):
            message = build_account_email('user@example.test', origin+'/app?token=sample', 'sender@example.test', reset=reset)
            html = message.get_body(preferencelist=('html',)).get_content()
            assert origin in html and 'https://'+other not in html
        message = build_feedback_email(dict(id=uuid4(), kind='notification', recipient='user@example.test', subject='test', body='sample'), 'sender@example.test', origin)
        html = message.get_body(preferencelist=('html',)).get_content()
        assert origin in html and 'https://'+other not in html
