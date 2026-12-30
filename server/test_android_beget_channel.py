"""No external network, no APK publication: precise channel and mirror contract."""
import asyncio
import hashlib
from io import BytesIO
from pathlib import Path
import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
import android_updates as au

STABLE = "stable"
BEGET = "beget"
BASE = "https://github.com/Vue-Jay/interactive-board-next/releases/download/"


def row(version, channel, data, **changes):
    name = au.channel_assets(channel)[0]
    tag = au.channel_tag(channel) + version
    base = BASE + tag + "/"
    return {"tag_name": tag, "draft": False, "prerelease": channel == BEGET,
            "assets": [{"name": n, "browser_download_url": base + n, "state": "uploaded", "size": size}
                       for n, size in [(name, len(data)), (name+".sha256", 100)]], **changes}


def fixture(versions, channel=BEGET):
    data = {v: (channel+" synthetic APK "+v).encode() for v in versions}
    rows = [row(v, channel, data[v]) for v in versions]
    selected = {v: au.select_android_release([r], channel) for v, r in zip(versions, rows)}
    calls = []
    def opener(url):
        calls.append(url)
        assert url.startswith(BASE+au.channel_tag(channel))
        version, filename = url[len(BASE+au.channel_tag(channel)):].split("/")
        assert filename in au.channel_assets(channel)
        raw = data[version]
        return BytesIO((hashlib.sha256(raw).hexdigest()+"  "+au.channel_assets(channel)[0]+"\n").encode()
                       if filename.endswith(".sha256") else raw)
    return data, rows, selected, calls, opener


def beget_config(monkeypatch, path=None):
    monkeypatch.setenv("LEKTRUS_PUBLIC_ORIGIN", "https://lectrus.ru")
    monkeypatch.delenv("LEKTRUS_ANDROID_RELEASE_CHANNEL", raising=False)
    monkeypatch.setenv("LEKTRUS_ANDROID_RELEASE_DIR", "/data/android-releases")
    if path is not None:
        monkeypatch.setattr(au, "release_directory", lambda: path)


def client():
    app = FastAPI()
    app.include_router(au.router)
    return TestClient(app)


def test_exact_deployment_origin_activates_separate_cache_without_manager_changes(monkeypatch):
    monkeypatch.setenv("LEKTRUS_PUBLIC_ORIGIN", "https://lektrus.ru")
    monkeypatch.delenv("LEKTRUS_ANDROID_RELEASE_CHANNEL", raising=False)
    monkeypatch.setenv("LEKTRUS_ANDROID_RELEASE_DIR", "/data/android-releases")
    assert au.configured_channel() == STABLE
    assert au.release_directory() == Path("/data/android-releases")
    beget_config(monkeypatch)
    assert au.configured_channel() == BEGET
    assert au.release_directory() == Path("/data/android-beget-releases")
    assert au.android_release_mirror_enabled()
    for path in ["", "/data/android-beget-releases"]:
        monkeypatch.setenv("LEKTRUS_ANDROID_RELEASE_DIR", path)
        assert au.release_directory() == Path("/data/android-beget-releases")
        assert au.android_release_mirror_enabled()
    monkeypatch.setenv("LEKTRUS_ANDROID_RELEASE_CHANNEL", BEGET)
    assert au.configured_channel() == BEGET
    for wrong in ("https://lektrus.ru", "https://www.lectrus.ru", "https://lectrus.ru/", "https://trial.example.org"):
        monkeypatch.setenv("LEKTRUS_PUBLIC_ORIGIN", wrong)
        with pytest.raises(ValueError):
            au.configured_channel()
        assert not au.android_release_mirror_enabled()
        assert client().get("/api/v1/mobile/android-update").status_code == 503
    beget_config(monkeypatch)
    monkeypatch.setenv("LEKTRUS_ANDROID_RELEASE_CHANNEL", STABLE)
    assert client().get("/api/v1/mobile/android-update").status_code == 503
    monkeypatch.setenv("LEKTRUS_ANDROID_RELEASE_CHANNEL", BEGET)
    monkeypatch.setenv("LEKTRUS_ANDROID_RELEASE_DIR", "/data/assets")
    assert not au.android_release_mirror_enabled()
    assert client().get("/api/v1/mobile/android-update").status_code == 503


def test_selectors_isolate_exact_tag_flags_asset_pair_and_versions():
    stable = row("1.0.100", STABLE, b"stable")
    test = row("1.0.999", BEGET, b"test")
    bad = [row("1.0.1000", BEGET, b"bad", draft=True),
           row("1.0.1001", BEGET, b"bad", prerelease=False),
           row("1.0.1002", BEGET, b"bad", assets=[]),
           row("2.0.1003", BEGET, b"bad"),
           row("1.0.01004", BEGET, b"bad")]
    wrong_filename = row("1.0.1005", BEGET, b"bad")
    wrong_filename["assets"][0]["name"] = au.ASSET_NAMES[0]
    bad.append(wrong_filename)
    wrong_url = row("1.0.1006", BEGET, b"bad")
    wrong_url["assets"][1]["browser_download_url"] = "https://untrusted.invalid/checksum"
    bad.append(wrong_url)
    rows = [stable, test, *bad]
    assert au.select_android_release(rows) == au.select_android_release([stable], STABLE)
    assert au.select_android_release(rows, BEGET) == au.select_android_release([test], BEGET)
    assert au.select_android_release([stable,*bad], BEGET) is None
    assert au.select_android_release([test], STABLE) is None


def test_beget_discovery_only_bounded_channel_history_not_stable_latest(monkeypatch):
    stable = [row(f"1.0.{i}", STABLE, b"stable") for i in range(1000, 1020)]
    previous, current = [row(f"1.0.{i}", BEGET, b"test") for i in (99, 100)]
    calls = []
    def load(url):
        calls.append(url)
        if url == au.RELEASES:
            return stable
        if url == au.RELEASES+"&page=2":
            return [previous,current]
        pytest.fail("unexpected catalog request")
    monkeypatch.setattr(au, "fetch_api_json", load)
    monkeypatch.setattr(au, "fetch_public_release", lambda: pytest.fail("beget must not use stable redirect"))
    async def scenario():
        c = au.AndroidUpdateCatalog(channel=BEGET)
        assert (await c.get())["version"] == "1.0.100"
    asyncio.run(scenario())
    assert calls == [au.RELEASES, au.RELEASES+"&page=2"]


def test_empty_beget_catalog_never_falls_back_to_stable_or_disk_after_withdrawal(tmp_path, monkeypatch):
    data, rows, selected, calls, opener = fixture(["1.0.100"])
    au.mirror_release(selected["1.0.100"], root=tmp_path, opener=opener, channel=BEGET)
    beget_config(monkeypatch, tmp_path)
    stable = row("1.0.999", STABLE, b"stable")
    monkeypatch.setattr(au, "beget_catalog", au.AndroidUpdateCatalog(
        loader=lambda: [stable], fallback=au.LAST_VERIFIED_RELEASE, channel=BEGET))
    monkeypatch.setattr(au, "catalog", object())
    c = client()
    assert c.get("/api/v1/mobile/android-update").status_code == 503
    assert c.get("/api/v1/mobile/android-apk/latest/"+au.BEGET_ASSET_NAMES[0]).status_code == 503
    assert c.get("/api/v1/mobile/android-apk/latest/"+au.ASSET_NAMES[0]).status_code == 404


def test_beget_mirror_previous_checksum_retention_and_stable_root_isolated(tmp_path):
    stable_dir, beget_dir = tmp_path/"stable", tmp_path/"beget"
    stable_data, _, stable_selected, _, stable_opener = fixture(["1.0.100"], STABLE)
    au.mirror_release(stable_selected["1.0.100"], root=stable_dir, opener=stable_opener, channel=STABLE)
    versions = ["1.0.100", "1.0.102", "1.0.105"]
    data, rows, selected, calls, opener = fixture(versions)
    # Fresh disk, exact previous excluding other-channel and unfinished tags.
    history = rows + [row("1.0.104", BEGET, b"draft", draft=True),
                      row("1.0.103", STABLE, b"stable")]
    assert au.synchronize_release_pair(selected[versions[-1]], root=beget_dir,
        opener=opener, loader=lambda: history, channel=BEGET) == versions[1]
    assert len(calls) == 4 and all("1.0.100/" not in x for x in calls)
    assert sorted(p.parent.name for p in beget_dir.glob("*/"+au.BEGET_ASSET_NAMES[0])) == versions[1:]
    calls.clear()
    au.synchronize_release_pair(selected[versions[-1]], root=beget_dir, opener=opener,
        loader=lambda: history, channel=BEGET)
    assert calls == []
    # Wrong channel never accesses stable release even at same semantic version.
    assert au.cached_release(stable_dir, "1.0.100", BEGET) is None
    with pytest.raises(ValueError, match="collision"):
        au.mirror_release(selected["1.0.100"], root=stable_dir, opener=opener, channel=BEGET)
    assert au.cached_release(stable_dir, "1.0.100", STABLE)[0].read_bytes() == stable_data["1.0.100"]
    # Incorrect checksum sidecar filename and corrupt bytes fail, current stays.
    broken = {**selected[versions[-1]], "version":"1.0.106",
              "download_url":au.channel_url(BEGET,"1.0.106")+au.BEGET_ASSET_NAMES[0]}
    with pytest.raises(ValueError, match="checksum"):
        au.mirror_release(broken, root=beget_dir, channel=BEGET,
            opener=lambda url: BytesIO((("0"*64)+"  "+au.ASSET_NAMES[0]+"\n").encode()))
    assert sorted(p.parent.name for p in beget_dir.glob("*/"+au.BEGET_ASSET_NAMES[0])) == versions[1:]


def test_test_domain_api_only_serves_verified_beget_pair_even_during_cold_outage(tmp_path, monkeypatch):
    versions = ["1.0.100", "1.0.102"]
    data, rows, selected, calls, opener = fixture(versions)
    au.synchronize_release_pair(selected[versions[-1]], root=tmp_path,
        opener=opener, loader=lambda: rows, channel=BEGET)
    beget_config(monkeypatch, tmp_path)
    monkeypatch.setenv("LEKTRUS_ANDROID_MINIMUM_VERSION", "1.0.999")
    def unavailable():
        raise OSError("synthetic outage")
    monkeypatch.setattr(au, "beget_catalog", au.AndroidUpdateCatalog(loader=unavailable, channel=BEGET))
    monkeypatch.setattr(au, "catalog", object())
    c = client()
    update = c.get("/api/v1/mobile/android-update")
    assert update.status_code == 200 and update.json() == {**selected[versions[-1]],
        "minimum_version": "1.0.0", "catalog_stale": True}
    prefix = "/api/v1/mobile/android-apk/"
    for version, path in [(versions[-1],"latest"),(versions[0],versions[0])]:
        apk = c.get(prefix+path+"/"+au.BEGET_ASSET_NAMES[0], follow_redirects=False)
        sha = c.get(prefix+path+"/"+au.BEGET_ASSET_NAMES[1], follow_redirects=False)
        assert apk.status_code == sha.status_code == 200
        assert apk.content == data[version]
        assert sha.text == hashlib.sha256(data[version]).hexdigest()+"  "+au.BEGET_ASSET_NAMES[0]+"\n"
    assert c.get(prefix+"latest/"+au.ASSET_NAMES[0]).status_code == 404
    assert c.get(prefix+"1.0.999/"+au.BEGET_ASSET_NAMES[0]).status_code == 409


def test_production_routes_still_stable_and_reject_beget_name(tmp_path, monkeypatch):
    data, rows, selected, calls, opener = fixture(["1.0.100"], STABLE)
    au.mirror_release(selected["1.0.100"], root=tmp_path, opener=opener, channel=STABLE)
    monkeypatch.setenv("LEKTRUS_PUBLIC_ORIGIN","https://lektrus.ru")
    monkeypatch.delenv("LEKTRUS_ANDROID_RELEASE_CHANNEL", raising=False)
    monkeypatch.setenv("LEKTRUS_ANDROID_RELEASE_DIR",str(tmp_path))
    monkeypatch.setattr(au,"catalog",au.AndroidUpdateCatalog(loader=lambda: rows +
        [row("1.0.999",BEGET,b"test")],channel=STABLE))
    monkeypatch.setattr(au,"beget_catalog",object())
    c = client()
    r = c.get("/api/v1/mobile/android-update")
    assert r.status_code == 200 and r.json()["version"] == "1.0.100"
    assert r.json()["download_url"] == selected["1.0.100"]["download_url"]
    assert c.get("/api/v1/mobile/android-apk/latest/"+au.ASSET_NAMES[0]).content == data["1.0.100"]
    assert c.get("/api/v1/mobile/android-apk/latest/"+au.BEGET_ASSET_NAMES[0]).status_code == 404
