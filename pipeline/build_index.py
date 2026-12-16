"""Build the compact H-1B employer index used by the extension.

Reads every USCIS H-1B Employer Data Hub export in an input folder (any mix of
the yearly CSVs and the hub's "Crosstab -> Download" exports), aggregates by
normalized employer name, and writes:

  <out>/h1b-index.json.gz   the index the extension downloads
  <out>/h1b-index.meta.json  small file with version info (for update checks)

Usage:
  python pipeline/build_index.py --input data/raw --out dist [--since 2019]
"""

from __future__ import annotations

import argparse
import bisect
import csv
import gzip
import io
import json
import re
import shutil
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from normalize import normalize, split_dba  # noqa: E402

INDEX_VERSION = 1

# Header aliases, compared after lowercasing and removing non-alphanumerics
# and a trailing plural "s".
FIELD_ALIASES = {
    "year": {"fiscalyear", "year"},
    "employer": {"employer", "employername", "employerpetitionername", "petitionername"},
    "taxid": {"taxid"},
    "naics": {"naics", "naicscode", "industrynaicscode"},
    "city": {"city", "petitionercity"},
    "state": {"state", "petitionerstate"},
    "zip": {"zip", "zipcode", "petitionerzipcode", "petitionerzip"},
    # Older layout
    "initial_approval": {"initialapproval"},
    "initial_denial": {"initialdenial"},
    "continuing_approval": {"continuingapproval"},
    "continuing_denial": {"continuingdenial"},
    # Newer layout (6 outcome categories)
    "new_employment_approval": {"newemploymentapproval"},
    "new_employment_denial": {"newemploymentdenial"},
    "new_concurrent_approval": {"newconcurrentapproval"},
    "new_concurrent_denial": {"newconcurrentdenial"},
    "change_of_employer_approval": {"changeofemployerapproval"},
    "change_of_employer_denial": {"changeofemployerdenial"},
    "continuation_approval": {"continuationapproval"},
    "continuation_denial": {"continuationdenial"},
    "change_same_employer_approval": {"changewithsameemployerapproval", "changesameemployerapproval"},
    "change_same_employer_denial": {"changewithsameemployerdenial", "changesameemployerdenial"},
    "amended_approval": {"amendedapproval"},
    "amended_denial": {"amendeddenial"},
}

# USCIS definition: "initial" = new employment + new concurrent + change of
# employer; "continuing" = continuation + change with same employer + amended.
NEW_TO_OLD = {
    "initial_approval": ["new_employment_approval", "new_concurrent_approval", "change_of_employer_approval"],
    "initial_denial": ["new_employment_denial", "new_concurrent_denial", "change_of_employer_denial"],
    "continuing_approval": ["continuation_approval", "change_same_employer_approval", "amended_approval"],
    "continuing_denial": ["continuation_denial", "change_same_employer_denial", "amended_denial"],
}
COUNT_FIELDS = ["initial_approval", "initial_denial", "continuing_approval", "continuing_denial"]


def _canon_header(h: str) -> str:
    c = re.sub(r"[^a-z0-9]", "", h.lower())
    return c[:-1] if c.endswith("s") else c


def map_headers(headers: list[str]) -> dict[str, int]:
    lookup = {}
    for field, aliases in FIELD_ALIASES.items():
        for a in aliases:
            lookup[_canon_header(a)] = field
    mapping: dict[str, int] = {}
    for i, h in enumerate(headers):
        field = lookup.get(_canon_header(h))
        if field and field not in mapping:
            mapping[field] = i
    return mapping


def read_text(path: Path) -> str:
    raw = path.read_bytes()
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        return raw.decode("utf-16")
    if raw.startswith(b"\xef\xbb\xbf"):
        return raw[3:].decode("utf-8")
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("cp1252")


def to_int(v: str | None) -> int:
    if v is None:
        return 0
    v = v.strip().replace(",", "")
    if not v:
        return 0
    try:
        return int(float(v))
    except ValueError:
        return 0


def _naics2(v: str | None) -> str:
    """'52 - Finance and Insurance' -> '52'; '541511' -> '54'."""
    m = re.match(r"\s*(\d{2})", v or "")
    return m.group(1) if m else ""


def iter_rows(path: Path):
    """Yield dicts with year, employer, naics, city, state and the 4 counts."""
    text = read_text(path)
    first_line = text.split("\n", 1)[0]
    delim = "\t" if first_line.count("\t") > first_line.count(",") else ","
    reader = csv.reader(io.StringIO(text), delimiter=delim)
    headers = next(reader, None)
    if not headers:
        return
    m = map_headers(headers)
    if "employer" not in m:
        raise ValueError(f"{path.name}: no employer column found in headers {headers}")
    is_new = "new_employment_approval" in m or "continuation_approval" in m
    if not is_new and "initial_approval" not in m:
        raise ValueError(f"{path.name}: no approval count columns found in headers {headers}")

    file_year = None
    ym = re.search(r"(20\d\d)", path.stem)
    if ym:
        file_year = int(ym.group(1))

    def get(row, field):
        i = m.get(field)
        return row[i] if i is not None and i < len(row) else None

    for row in reader:
        if not row or not any(c.strip() for c in row):
            continue
        employer = (get(row, "employer") or "").strip()
        # The hub's newer exports write a missing employer as the text "Null".
        if not employer or employer.upper() == "NULL":
            continue
        year = to_int(get(row, "year")) or file_year
        if not year:
            continue
        rec = {
            "year": year,
            "employer": employer,
            "naics": _naics2(get(row, "naics")),
            "city": (get(row, "city") or "").strip().upper(),
            "state": (get(row, "state") or "").strip().upper(),
        }
        if is_new:
            for old, parts in NEW_TO_OLD.items():
                rec[old] = sum(to_int(get(row, p)) for p in parts)
        else:
            for f in COUNT_FIELDS:
                rec[f] = to_int(get(row, f))
        yield rec


MAX_TRUNC_LEN = 40  # FY2019-2021 files cut employer names at 34 characters


class Agg:
    """Everything collected for one normalized employer key."""

    def __init__(self):
        self.names: Counter = Counter()
        self.name_last_year: dict[str, int] = {}
        self.years: dict[int, list[int]] = defaultdict(lambda: [0, 0, 0, 0])
        self.locs: Counter = Counter()
        self.naics: Counter = Counter()
        self.dbas: Counter = Counter()
        self.has_full_name = False

    def add(self, rec):
        y = rec["year"]
        counts = [rec[f] for f in COUNT_FIELDS]
        total = sum(counts)
        approvals = counts[0] + counts[2]
        legal, dba = split_dba(rec["employer"])
        nm = rec["employer"].upper() if not dba else legal
        self.names[nm] += total or 1
        self.name_last_year[nm] = max(self.name_last_year.get(nm, 0), y)
        if dba:
            self.dbas[dba] += total or 1
        agg = self.years[y]
        for i in range(4):
            agg[i] += counts[i]
        if rec["city"] or rec["state"]:
            self.locs[(rec["city"], rec["state"])] += approvals or 1
        if rec["naics"]:
            self.naics[rec["naics"]] += total or 1

    def absorb(self, other: "Agg"):
        self.names.update(other.names)
        for n, y in other.name_last_year.items():
            self.name_last_year[n] = max(self.name_last_year.get(n, 0), y)
        for y, c in other.years.items():
            agg = self.years[y]
            for i in range(4):
                agg[i] += c[i]
        self.locs.update(other.locs)
        self.naics.update(other.naics)
        self.dbas.update(other.dbas)

    def to_entry(self, key):
        # Display name: spelling used in the most recent year, then most common.
        name_counts = sorted(
            self.names.items(), key=lambda kv: (-self.name_last_year[kv[0]], -kv[1], kv[0])
        )
        entry = {"k": key, "n": name_counts[0][0], "y": {str(y): c for y, c in sorted(self.years.items())}}
        if len(name_counts) > 1:
            entry["a"] = [n for n, _ in name_counts[1:4]]
        if self.dbas:
            entry["d"] = [n for n, _ in self.dbas.most_common(3)]
        if self.locs:
            entry["l"] = [[c, s, n] for (c, s), n in self.locs.most_common(3)]
        if self.naics:
            entry["i"] = self.naics.most_common(1)[0][0]
        return entry


def merge_truncated(aggs: dict[str, Agg], truncated_names: dict[str, str]) -> int:
    """Fold keys that only exist as cut-off names into the full-name key.

    'SOUTHERN CARPET HARDWOOD & TILE IN' drops its last (partial) word and
    becomes the prefix 'SOUTHERN CARPET HARDWOOD AND TILE'. It is merged only
    if exactly one full-name key starts with that prefix and is in the same
    state as one of its locations.
    """
    full_keys = sorted(k for k, a in aggs.items() if a.has_full_name)
    merged = 0
    for key, raw in truncated_names.items():
        agg = aggs.get(key)
        if agg is None or agg.has_full_name:
            continue
        words = raw.rsplit(" ", 1)
        prefix = normalize(words[0]) if len(words) == 2 else ""
        if not prefix or len(prefix) < 8:
            continue
        lo = bisect.bisect_left(full_keys, prefix)
        cands = []
        for k in full_keys[lo:]:
            if not k.startswith(prefix):
                break
            if k == prefix or k[len(prefix)] == " ":
                cands.append(k)
            if len(cands) > 1:
                break
        if len(cands) != 1 or cands[0] == key:
            continue
        target = aggs[cands[0]]
        states = {s for (_, s) in agg.locs}
        if states and not states & {s for (_, s) in target.locs}:
            continue
        target.absorb(agg)
        del aggs[key]
        merged += 1
    return merged


def build(input_dir: Path, since: int | None):
    files = sorted(p for p in input_dir.iterdir() if p.suffix.lower() in {".csv", ".tsv", ".txt"})
    if not files:
        raise SystemExit(f"No .csv/.tsv files found in {input_dir}")

    aggs: dict[str, Agg] = {}
    # Keys whose every spelling came from a file that cuts names at TRUNC_LEN.
    truncated_names: dict[str, str] = {}
    seen_year_file: dict[int, str] = {}
    rows_read = 0

    for path in files:
        rows = list(iter_rows(path))
        lengths = [len(r["employer"]) for r in rows]
        # A file truncates names if its longest name is short and many names hit that exact length.
        trunc_len = max(lengths) if lengths else 0
        file_truncates = 0 < trunc_len <= MAX_TRUNC_LEN and lengths.count(trunc_len) >= max(10, len(lengths) // 100)
        for rec in rows:
            y = rec["year"]
            if since and y < since:
                continue
            # If two files both contain the same fiscal year, keep only the first.
            if seen_year_file.setdefault(y, path.name) != path.name:
                continue
            key = normalize(rec["employer"])
            if not key:
                continue
            agg = aggs.setdefault(key, Agg())
            agg.add(rec)
            if file_truncates and len(rec["employer"]) == trunc_len:
                truncated_names.setdefault(key, rec["employer"].upper())
            else:
                agg.has_full_name = True
            rows_read += 1
        note = f" (names cut at {trunc_len} chars)" if file_truncates else ""
        print(f"  read {path.name}{note}", file=sys.stderr)

    merged = merge_truncated(aggs, truncated_names)
    if merged:
        print(f"  merged {merged:,} truncated names into their full names", file=sys.stderr)

    employers = [aggs[k].to_entry(k) for k in sorted(aggs)]

    all_years = sorted(seen_year_file)
    return {
        "version": INDEX_VERSION,
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "years": all_years,
        "fields": {"y": COUNT_FIELDS, "l": ["city", "state", "approvals"], "i": "naics2"},
        "employers": employers,
    }, rows_read, files


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--input", default="data/raw", type=Path)
    ap.add_argument("--out", default="dist", type=Path)
    ap.add_argument("--since", type=int, default=None, help="Only include fiscal years >= this")
    ap.add_argument("--partial", type=int, nargs="*", default=[],
                    help="Fiscal years whose data is incomplete (shown with a warning in the extension)")
    ap.add_argument("--copy-to", type=Path, default=None,
                    help="Also copy the built index here (e.g. extension/data)")
    args = ap.parse_args(argv)

    print(f"Reading {args.input} ...", file=sys.stderr)
    index, rows, files = build(args.input, args.since)
    index["partial"] = sorted(y for y in args.partial if y in index["years"])
    args.out.mkdir(parents=True, exist_ok=True)

    payload = json.dumps(index, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    gz_path = args.out / "h1b-index.json.gz"
    with gzip.open(gz_path, "wb", compresslevel=9) as f:
        f.write(payload)

    meta = {
        "version": index["version"],
        "generated": index["generated"],
        "years": index["years"],
        "partial": index["partial"],
        "employers": len(index["employers"]),
        "bytes_gz": gz_path.stat().st_size,
    }
    (args.out / "h1b-index.meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    if args.copy_to:
        args.copy_to.mkdir(parents=True, exist_ok=True)
        for name in ("h1b-index.json.gz", "h1b-index.meta.json"):
            shutil.copyfile(args.out / name, args.copy_to / name)
        print(f"  copied index to {args.copy_to}", file=sys.stderr)

    print(
        f"Done: {rows:,} rows from {len(files)} files -> {len(index['employers']):,} employers, "
        f"years {index['years'][0]}-{index['years'][-1]}, "
        f"{len(payload)/1e6:.1f} MB raw / {meta['bytes_gz']/1e6:.1f} MB gzipped",
        file=sys.stderr,
    )


if __name__ == "__main__":
    main()
