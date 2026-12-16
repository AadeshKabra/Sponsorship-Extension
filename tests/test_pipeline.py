"""Run: python -m unittest discover -s tests -v"""

from __future__ import annotations

import gzip
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))

import build_index  # noqa: E402
from normalize import normalize  # noqa: E402

OLD_FORMAT = (
    "Fiscal Year,Employer,Initial Approval,Initial Denial,Continuing Approval,Continuing Denial,NAICS,Tax ID,State,City,ZIP\n"
    "2022,STRIPE INC,10,1,20,0,52,1234,CA,SOUTH SAN FRANCISCO,94080\n"
    "2022,\"STRIPE, INC.\",2,0,3,0,52,1234,CA,SAN FRANCISCO,94107\n"
    "2022,GOOGLE LLC,\"1,500\",20,\"3,000\",5,54,5678,CA,MOUNTAIN VIEW,94043\n"
    "2022,,1,0,0,0,54,0000,NY,NEW YORK,10001\n"
)

# Newer layout as exported from the hub's Crosstab view: UTF-16, tab-separated.
NEW_FORMAT = (
    "Line by line\tFiscal Year\tEmployer (Petitioner) Name\tTax ID\tIndustry (NAICS) Code\tPetitioner City\t"
    "Petitioner State\tPetitioner Zip Code\tNew Employment Approval\tNew Employment Denial\tContinuation Approval\t"
    "Continuation Denial\tChange with Same Employer Approval\tChange with Same Employer Denial\tNew Concurrent Approval\t"
    "New Concurrent Denial\tChange of Employer Approval\tChange of Employer Denial\tAmended Approval\tAmended Denial\n"
    "1\t2024\tStripe, Inc.\t1234\t52 - Finance and Insurance\tSouth San Francisco\tCA\t94080\t5\t1\t10\t0\t2\t0\t1\t0\t4\t0\t3\t1\n"
    "2\t2024\tTiny Startup LLC\t9999\t54\tAustin\tTX\t73301\t1\t0\t0\t0\t0\t0\t0\t0\t0\t0\t0\t0\n"
)

# Same FY2022 data again under another file name: must not be double counted.
DUPLICATE_2022 = OLD_FORMAT.replace("10,1,20,0", "999,9,999,9")


class NormalizeTest(unittest.TestCase):
    def test_cases(self):
        cases = json.loads((ROOT / "tests" / "normalize_cases.json").read_text(encoding="utf-8"))
        for raw, expected in cases:
            with self.subTest(raw=raw):
                self.assertEqual(normalize(raw), expected)


class BuildIndexTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = Path(self.tmp.name) / "raw"
        d.mkdir()
        (d / "h1b_datahubexport-2022.csv").write_text(OLD_FORMAT, encoding="utf-8")
        (d / "hub_export_fy2024.csv").write_bytes(NEW_FORMAT.encode("utf-16"))
        (d / "zz_copy_of_2022.csv").write_text(DUPLICATE_2022, encoding="utf-8")
        self.raw = d
        self.out = Path(self.tmp.name) / "dist"

    def tearDown(self):
        self.tmp.cleanup()

    def load(self, *extra):
        build_index.main(["--input", str(self.raw), "--out", str(self.out), *extra])
        with gzip.open(self.out / "h1b-index.json.gz", "rt", encoding="utf-8") as f:
            idx = json.load(f)
        return idx, {e["k"]: e for e in idx["employers"]}

    def test_merges_spellings_and_layouts(self):
        idx, by_key = self.load()
        self.assertEqual(idx["years"], [2022, 2024])
        stripe = by_key["STRIPE"]
        # Most recent year's spelling wins (FY2024 "Stripe, Inc.").
        self.assertEqual(stripe["n"], "STRIPE, INC.")
        self.assertIn("STRIPE INC", stripe["a"])
        # FY2022: two rows summed; duplicate file ignored.
        self.assertEqual(stripe["y"]["2022"], [12, 1, 23, 0])
        # FY2024 new layout: initial = 5+1+4, denial = 1+0+0; continuing = 10+2+3, denial = 0+0+1
        self.assertEqual(stripe["y"]["2024"], [10, 1, 15, 1])
        self.assertEqual(stripe["l"][0][:2], ["SOUTH SAN FRANCISCO", "CA"])
        self.assertEqual(stripe["i"], "52")

    def test_thousands_separators(self):
        _, by_key = self.load()
        self.assertEqual(by_key["GOOGLE"]["y"]["2022"], [1500, 20, 3000, 5])

    def test_blank_employer_skipped(self):
        _, by_key = self.load()
        self.assertNotIn("", by_key)

    def test_since_filter(self):
        idx, by_key = self.load("--since", "2023")
        self.assertEqual(idx["years"], [2024])
        self.assertNotIn("GOOGLE", by_key)

    def test_dba_kept_as_alias(self):
        (self.raw / "h1b_datahubexport-2021.csv").write_text(
            OLD_FORMAT.splitlines()[0] + "\n2021,0965688 BC LTD DBA PROCOGIA,0,0,1,0,51,0209,WA,SEATTLE,98101\n",
            encoding="utf-8",
        )
        _, by_key = self.load()
        e = by_key["0965688 BC"]
        self.assertEqual(e["n"], "0965688 BC LTD")
        self.assertEqual(e["d"], ["PROCOGIA"])

    def test_truncated_names_merged(self):
        header = OLD_FORMAT.splitlines()[0]
        filler = [f"2019,{('FILLER COMPANY NUMBER %02d XXXXXXXXXXX' % i)[:34]},0,0,1,0,54,,CA,LA,90001" for i in range(12)]
        rows = [
            "2019,SOUTHERN CARPET HARDWOOD & TILE IN,1,0,0,0,23,,AL,BIRMINGHAM,35209",  # 34 chars, cut off (real FY2019 row)
            "2019,STRIPE INC,5,0,0,0,52,,CA,SAN FRANCISCO,94107",
        ]
        (self.raw / "h1b_datahubexport-2019.csv").write_text("\n".join([header, *rows, *filler]) + "\n", encoding="utf-8")
        (self.raw / "h1b_datahubexport-2021.csv").write_text(
            header + "\n2021,SOUTHERN CARPET HARDWOOD & TILE INC,2,0,0,0,23,,AL,BIRMINGHAM,35209\n", encoding="utf-8"
        )
        _, by_key = self.load()
        self.assertNotIn("SOUTHERN CARPET HARDWOOD AND TILE IN", by_key)
        e = by_key["SOUTHERN CARPET HARDWOOD AND TILE"]
        self.assertEqual(e["y"]["2019"][0], 1)
        self.assertEqual(e["y"]["2021"][0], 2)

    def test_meta(self):
        self.load()
        meta = json.loads((self.out / "h1b-index.meta.json").read_text(encoding="utf-8"))
        self.assertEqual(meta["employers"], 3)
        self.assertEqual(meta["years"], [2022, 2024])


if __name__ == "__main__":
    unittest.main()
