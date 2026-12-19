"""Private, networkless volume helper. Never unpack an archive as root."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import sys

ASSETS = Path("/data/assets")
BUNDLE = Path("/bundle")


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def regular(path):
    if not stat.S_ISREG(path.lstat().st_mode):
        raise ValueError("Unexpected link or special file")


def copy_tree(source, target, uid, gid):
    if not stat.S_ISDIR(source.lstat().st_mode):
        raise ValueError("Expected an assets directory")
    target.mkdir(mode=0o700)
    for entry in source.iterdir():
        dest = target / entry.name
        if stat.S_ISDIR(entry.lstat().st_mode):
            copy_tree(entry, dest, uid, gid)
        else:
            regular(entry)
            shutil.copyfile(entry, dest)
            os.chown(dest, uid, gid)
    os.chown(target, uid, gid)


def inventory(root):
    # Include even files that currently have no matching DB reference.
    if not stat.S_ISDIR(root.lstat().st_mode):
        raise ValueError("Missing or linked assets directory")
    result = {}
    for entry in root.rglob("*"):
        if not stat.S_ISDIR(entry.lstat().st_mode):
            regular(entry)
            result[str(entry.relative_to(root))] = [entry.stat().st_size, digest(entry)]
    return result


def verify_refs(root, rows):
    actual = inventory(root)
    for path, size, sha in rows:
        item = actual.get(path)
        # learning_materials has no stored digest. Its bundle hash is still mandatory.
        if not item or item[0] != size or (sha is not None and sha != item[1]):
            raise ValueError("Missing or damaged attachment")
    return {"references": len(rows), "files": len(actual),
            "asset_bytes": sum(item[0] for item in actual.values())}


def check(root, rows):
    info = verify_refs(root, rows)
    print(f"Checked {info['references']} database references and {info['files']} files")


def main(action):
    os.umask(0o077)
    payload = BUNDLE / "assets"
    if action == "empty":
        if ASSETS.is_symlink() or (ASSETS.exists() and any(ASSETS.iterdir())):
            raise ValueError("Refusing to overwrite existing files")
    elif action == "export":
        dest = BUNDLE.stat()
        copy_tree(ASSETS, payload, dest.st_uid, dest.st_gid)
        check(payload, json.load(sys.stdin))
    elif action == "import":
        main("empty")
        check(payload, json.load(sys.stdin))
        stage = ASSETS.with_name(".pending-import")
        copy_tree(payload, stage, 10001, 10001)
        if inventory(stage) != inventory(payload):
            raise ValueError("Copy verification failed")
        stage.replace(ASSETS)
    elif action == "audit":
        check(ASSETS, json.load(sys.stdin))
    else:
        raise ValueError("Unknown operation")


if __name__ == "__main__":
    main(sys.argv[1])
