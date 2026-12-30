"""Inspect the actual signed Android artifact, independent of source XML."""
import json
import re
import subprocess
import sys
import zipfile

apk, aapt = sys.argv[1:3]
package = sys.argv[3] if len(sys.argv)>3 else "ru.lektrus.board"
assert package in ("ru.lektrus.board","ru.lektrus.board.beget")
def dump(*args):
    return subprocess.check_output([aapt, "dump", *args], text=True)
permissions = set(re.findall(r"^uses-permission(?:-sdk-23)?: name='([^']+)'", dump("permissions", apk), re.M))
required = {"android.permission.INTERNET", "android.permission.REQUEST_INSTALL_PACKAGES"}
allowed = required | {package + ".DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"}
assert required <= permissions <= allowed, f"Unexpected signed APK permissions: {permissions}"
def manifest_elements(tree):
    """Read direct attributes of each aapt element, never a descendant's."""
    elements = []
    stack = []
    for line in tree.splitlines():
        element = re.match(r"^(\s*)E:\s+([\w.-]+)\b", line)
        attribute = re.match(r"^(\s*)A:\s+([\w:.-]+)(?:\([^)]*\))?=(.*)$", line)
        if element:
            indent = len(element[1])
            while stack and stack[-1][0] >= indent:
                stack.pop()
            node = (indent, element[2], {})
            elements.append(node)
            stack.append(node)
        elif attribute and stack:
            indent = len(attribute[1])
            while stack and stack[-1][0] >= indent:
                stack.pop()
            if stack:
                stack[-1][2][attribute[2]] = attribute[3]
    return elements


def boolean(attrs, name, expected, optional=False):
    key = "android:" + name
    if optional and key not in attrs:
        return
    value = attrs.get(key, "")
    match = re.fullmatch(r"\(type 0x12\)0x([0-9a-fA-F]+)", value.strip())
    assert match and bool(int(match[1], 16)) == expected, f"Unexpected {key}: {value!r}"


def string_value(attrs, name, expected):
    value = attrs.get("android:" + name, "")
    assert re.match(r'^"' + re.escape(expected) + r'"(?:\s|$)', value), (name, value)


def verify_manifest(tree, expected_package="ru.lektrus.board"):
    elements = manifest_elements(tree)
    apps = [attrs for _, tag, attrs in elements if tag == "application"]
    assert len(apps) == 1, "Expected exactly one application"
    app = apps[0]
    boolean(app, "allowBackup", False)
    boolean(app, "usesCleartextTraffic", False)
    boolean(app, "debuggable", False, optional=True)
    boolean(app, "testOnly", False, optional=True)
    providers = [attrs for _, tag, attrs in elements if tag == "provider"]
    updater = [p for p in providers if p.get("android:name", "").startswith('"androidx.core.content.FileProvider"')]
    assert len(updater) == 1, "Expected exactly one updater FileProvider"
    string_value(updater[0], "authorities", expected_package + ".fileprovider")
    boolean(updater[0], "exported", False)
    boolean(updater[0], "grantUriPermissions", True)


def manifest_self_test():
    good = '''  E: application (line=1)
    A: android:allowBackup(0x01010280)=(type 0x12)0x0
    A: android:usesCleartextTraffic(0x010104ec)=(type 0x12)0x0
    E: provider (line=2)
      A: android:name(0x01010003)="androidx.core.content.FileProvider" (Raw: "androidx.core.content.FileProvider")
      A: android:authorities(0x01010018)="ru.lektrus.board.fileprovider" (Raw: "ru.lektrus.board.fileprovider")
      A: android:exported(0x01010010)=(type 0x12)0x0
      A: android:grantUriPermissions(0x0101001b)=(type 0x12)0xffffffff
'''
    verify_manifest(good)
    for name in ("allowBackup", "usesCleartextTraffic", "exported", "grantUriPermissions"):
        line = next(line for line in good.splitlines() if "android:" + name + "(" in line)
        wrong = line.replace("0xffffffff", "0x0") if name == "grantUriPermissions" else line.rsplit("0x0", 1)[0] + "0xffffffff"
        for bad in (good.replace(line, wrong), good.replace(line + "\n", "")):
            try:
                verify_manifest(bad)
            except AssertionError:
                pass
            else:
                raise AssertionError("Manifest regression accepted: " + name)
    for bad in (good.replace("ru.lektrus.board.fileprovider", "wrong.authority"),
                good.replace("    E: provider", "    A: android:debuggable=(type 0x12)0xffffffff\n    E: provider"),
                good.replace("    E: provider", "    A: android:testOnly=(type 0x12)0xffffffff\n    E: provider")):
        try:
            verify_manifest(bad)
        except AssertionError:
            pass
        else:
            raise AssertionError("Unsafe signed manifest accepted")


manifest_self_test()
manifest = dump("xmltree", apk, "AndroidManifest.xml")
verify_manifest(manifest, package)
assert re.search(r'\bA: package="'+re.escape(package)+r'"', manifest), "Wrong package"
for _,tag,attrs in manifest_elements(manifest):
    if tag=="data" and "android:scheme" in attrs:
        string_value(attrs,"scheme",package)
security=dump("xmltree", apk, "res/xml/network_security_config.xml")
assert ("lectrus.ru" if package.endswith(".beget") else "lektrus.ru") in security
assert ("lektrus.ru" if package.endswith(".beget") else "lectrus.ru") not in security
assert not re.search(r'cleartextTrafficPermitted[^\n]*0xffffffff',security)
with zipfile.ZipFile(apk) as z:
    assert z.testzip() is None, "Damaged APK ZIP entry"
    config = json.loads(z.read("assets/capacitor.config.json"))
    assert config["appId"] == package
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
