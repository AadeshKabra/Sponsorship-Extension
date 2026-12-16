"""Download the USCIS H-1B Employer Data Hub yearly CSVs (FY2009-FY2023).

FY2024 and later are not published as yearly files. Export them by hand from
the hub (Crosstab View -> Download -> CSV) and save them into the same folder;
build_index.py reads both layouts.

Usage:
  python pipeline/download_data.py [--out data/raw] [--since 2009]
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

URL = "https://www.uscis.gov/sites/default/files/document/data/h1b_datahubexport-{year}.csv"
FIRST, LAST = 2009, 2023


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data/raw", type=Path)
    ap.add_argument("--since", type=int, default=FIRST)
    args = ap.parse_args(argv)
    args.out.mkdir(parents=True, exist_ok=True)

    for year in range(max(args.since, FIRST), LAST + 1):
        dest = args.out / f"h1b_datahubexport-{year}.csv"
        if dest.exists() and dest.stat().st_size > 0:
            print(f"FY{year}: already have {dest.name}")
            continue
        # uscis.gov rejects Python's urllib client (HTTP 403) but serves curl,
        # which ships with Windows 10+, macOS and most Linux distributions.
        tmp = dest.with_suffix(".part")
        res = subprocess.run(
            ["curl", "-sS", "-f", "-L", "--retry", "3", "-o", str(tmp), URL.format(year=year)],
            capture_output=True, text=True,
        )
        if res.returncode != 0:
            tmp.unlink(missing_ok=True)
            print(f"FY{year}: FAILED ({res.stderr.strip()})", file=sys.stderr)
            continue
        tmp.replace(dest)
        print(f"FY{year}: saved {dest.name} ({dest.stat().st_size/1e6:.1f} MB)")


if __name__ == "__main__":
    main()
