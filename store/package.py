"""Zip the extension for upload to the Chrome Web Store.

    python store/package.py        ->  dist/h1b-sponsor-check-<version>.zip

Checks first that every file the manifest names exists and that the data files
are present, so a broken build never reaches the store. manifest.json sits at
the zip's root, as the store requires.
"""
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXT = ROOT / "extension"
REQUIRED_DATA = ["data/h1b-index.json.gz", "data/h1b-index.meta.json", "data/aliases.json",
                 "data/parents.json.gz"]
SKIP = {".DS_Store", "Thumbs.db", "desktop.ini"}


def referenced(manifest) -> set[str]:
    files = set(manifest.get("icons", {}).values())
    action = manifest.get("action", {})
    files |= set(action.get("default_icon", {}).values())
    if action.get("default_popup"):
        files.add(action["default_popup"])
    if manifest.get("background", {}).get("service_worker"):
        files.add(manifest["background"]["service_worker"])
    for cs in manifest.get("content_scripts", []):
        files |= set(cs.get("js", [])) | set(cs.get("css", []))
    return files


def main() -> int:
    manifest = json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))
    missing = sorted(f for f in referenced(manifest) | set(REQUIRED_DATA) if not (EXT / f).is_file())
    if missing:
        print("Missing files:", ", ".join(missing), file=sys.stderr)
        return 1
    if len(manifest.get("description", "")) > 132:
        print("Manifest description is over 132 characters", file=sys.stderr)
        return 1

    out = ROOT / "dist" / f"h1b-sponsor-check-{manifest['version']}.zip"
    out.parent.mkdir(exist_ok=True)
    files = sorted(p for p in EXT.rglob("*")
                   if p.is_file() and p.name not in SKIP and not p.name.startswith("."))
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for p in files:
            rel = p.relative_to(EXT).as_posix()
            # Already-compressed data gains nothing from deflate.
            z.write(p, rel, compress_type=zipfile.ZIP_STORED if p.suffix in (".gz", ".png") else None)
    print(f"{out.relative_to(ROOT)}: {len(files)} files, {out.stat().st_size / 1e6:.1f} MB "
          f"(version {manifest['version']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
