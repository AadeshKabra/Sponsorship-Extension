"""Look up employers in the built index (for checking the data by hand).

Usage:
  python pipeline/query.py "stripe" "meta platforms"      # exact normalized key, else substring
  python pipeline/query.py --stats
"""

from __future__ import annotations

import argparse
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from normalize import normalize  # noqa: E402


def load(path: Path):
    with gzip.open(path, "rt", encoding="utf-8") as f:
        return json.load(f)


def show(e, years):
    print(f"  {e['n']}   [key: {e['k']}]  NAICS {e.get('i', '?')}")
    if e.get("a"):
        print(f"    also filed as: {', '.join(e['a'])}")
    if e.get("d"):
        print(f"    DBA: {', '.join(e['d'])}")
    for y in years:
        c = e["y"].get(str(y))
        if c:
            print(f"    FY{y}: initial {c[0]:>5} approved / {c[1]:>3} denied   continuing {c[2]:>5} / {c[3]:>3}")
    for city, state, n in e.get("l", []):
        print(f"    {city}, {state}  ({n} approvals)")


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("names", nargs="*")
    ap.add_argument("--index", default="dist/h1b-index.json.gz", type=Path)
    ap.add_argument("--stats", action="store_true")
    ap.add_argument("--limit", type=int, default=5)
    args = ap.parse_args(argv)

    idx = load(args.index)
    emps = idx["employers"]
    by_key = {e["k"]: e for e in emps}

    if args.stats:
        def total_initial(e):
            return sum(c[0] for c in e["y"].values())
        print(f"years {idx['years']}, employers {len(emps):,}")
        print(f"  with >=1 initial approval: {sum(1 for e in emps if total_initial(e) > 0):,}")
        print(f"  with DBA names: {sum(1 for e in emps if e.get('d')):,}")
        print("  top 10 by initial approvals:")
        for e in sorted(emps, key=total_initial, reverse=True)[:10]:
            print(f"    {total_initial(e):>7}  {e['n']}")

    for q in args.names:
        k = normalize(q)
        print(f'\n"{q}" -> key "{k}"')
        if k in by_key:
            show(by_key[k], idx["years"])
            continue
        hits = [
            e for e in emps
            if k and (k in e["k"] or any(k in normalize(d) for d in e.get("d", ())))
        ]
        hits.sort(key=lambda e: -sum(c[0] + c[2] for c in e["y"].values()))
        print(f"  no exact key; {len(hits)} substring matches" + (f", top {args.limit}:" if hits else ""))
        for e in hits[: args.limit]:
            show(e, idx["years"])


if __name__ == "__main__":
    main()
