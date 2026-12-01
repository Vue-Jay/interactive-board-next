"""Inspect the actual signed Android artifact, independent of source XML."""
import json
import re
import subprocess
import sys
import zipfile

apk, aapt = sys.argv[1:]
def dump(*args):
    return subprocess.check_output([aapt, "dump", *args], text=True)
permissions = set(re.findall(r"^uses-permission(?:-sdk-23)?: name='([^']+)'", dump("permissions", apk), re.M))
required = {"android.permission.INTERNET", "android.permission.REQUEST_INSTALL_PACKAGES"}
allowed = required | {"ru.lektrus.board.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"}
assert required <= permissions <= allowed, f"Unexpected signed APK permissions: {permissions}"
manifest = dump("xmltree", apk, "AndroidManifest.xml")
for attr in ("allowBackup", "usesCleartextTraffic", "debuggable"):
    assert not re.search(r"android:" + attr + r"[^\n]*\(type 0x12\)0xffffffff", manifest), attr
with zipfile.ZipFile(apk) as z:
    assert z.testzip() is None, "Damaged APK ZIP entry"
    config = json.loads(z.read("assets/capacitor.config.json"))
    assert config["appId"] == "ru.lektrus.board"
    server = config.get("server", {})
    assert server.get("androidScheme") == "https"
    assert not server.get("url") and not server.get("allowNavigation") and not server.get("cleartext")
    assert not config.get("android", {}).get("allowMixedContent")
    assert not config.get("android", {}).get("webContentsDebuggingEnabled")
    plugins = json.loads(z.read("assets/capacitor.plugins.json"))
    assert {p["pkg"] for p in plugins} == {"@capacitor/app", "@capacitor/screen-orientation"}, plugins
    provider = dump("xmltree", apk, "res/xml/file_paths.xml")
    assert len(re.findall(r"\bE: cache-path\b", provider)) == 1, provider
    assert not re.search(r"\bE: (?:root-path|external(?:-files|-cache|-media)?-path|files-path)\b", provider), provider
    assert re.search(r'\bA: path="android-updates/"', provider), provider
print("Signed APK: expected permissions, private updater provider, local HTTPS WebView and plugin allowlist verified.")
