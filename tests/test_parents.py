"""Tests for pipeline/build_parents.py (no network: synthetic Wikidata links)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))

from build_parents import Uscis, build, investor_like  # noqa: E402


def emp(k, initial=10):
    return {"k": k, "y": {"2022": [initial, 0, initial, 0]}}


INDEX = {"employers": [
    emp("INTUIT", 300), emp("PAYPAL", 500), emp("GOOGLE", 5000), emp("TWITCH INTERACTIVE", 40),
    emp("BLACKSTONE", 30), emp("META PLATFORMS", 3000), emp("META", 1), emp("ACME", 3), emp("ACME HOLDINGS", 2),
]}
ALIASES = {"ALPHABET": ["GOOGLE"]}

LABELS = {
    "Q1": {"Mailchimp"}, "Q2": {"Intuit"},
    "Q3": {"Venmo"}, "Q4": {"Braintree"}, "Q5": {"PayPal"},
    "Q6": {"Waymo"}, "Q7": {"Alphabet Inc."},
    "Q8": {"Twitch"}, "Q9": {"Amazon"},
    "Q10": {"DoubleTree"}, "Q11": {"Hilton"}, "Q12": {"Blackstone Inc."},
    "Q13": {"Oculus"}, "Q14": {"Meta"},
    "Q15": {"Nova"}, "Q16": {"Nova"}, "Q17": {"Intuit"},
    "Q18": {"ESPN"}, "Q19": {"Disney"}, "Q20": {"Hearst"},
    "Q21": {"Patent X"}, "Q22": {"Google"},
}
EDGES = [
    ("Q1", "Q2", "P749"),                         # Mailchimp -> Intuit
    ("Q3", "Q4", "P749"), ("Q4", "Q5", "P355"),   # Venmo -> Braintree -> PayPal (2nd link from parent side)
    ("Q6", "Q7", "P749"),                         # Waymo -> Alphabet (alias -> GOOGLE)
    ("Q8", "Q9", "P749"),                         # Twitch files itself as TWITCH INTERACTIVE
    ("Q10", "Q11", "P749"), ("Q11", "Q12", "P127"),  # Hilton is owned by an investment firm
    ("Q13", "Q14", "P749"),                       # Meta: exact META is dwarfed by META PLATFORMS
    ("Q15", "Q17", "P749"), ("Q16", "Q5", "P749"),  # two different "Nova"s: conflict
    ("Q18", "Q19", "P127"), ("Q18", "Q20", "P127"),  # several owners: not followed
    ("Q21", "Q22", "P127"),                       # one owner: followed
]


class BuildParentsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.out, cls.conflicts = build(LABELS, EDGES, Uscis(INDEX, ALIASES), investors={"Q12"})

    def test_direct_parent(self):
        self.assertEqual(self.out["MAILCHIMP"]["k"], ["INTUIT"])
        self.assertEqual(self.out["MAILCHIMP"]["p"], ["Mailchimp", "Intuit"])
        self.assertEqual(self.out["MAILCHIMP"]["q"], "Q1")

    def test_walks_past_unmatched_parent(self):
        self.assertEqual(self.out["VENMO"]["k"], ["PAYPAL"])
        self.assertEqual(self.out["VENMO"]["p"], ["Venmo", "Braintree", "PayPal"])

    def test_parent_matched_through_aliases(self):
        self.assertEqual(self.out["WAYMO"]["k"], ["GOOGLE"])

    def test_brand_that_files_itself_is_skipped(self):
        self.assertNotIn("TWITCH", self.out)  # TWITCH INTERACTIVE files for Twitch
        self.assertNotIn("INTUIT", self.out)  # a parent's own name

    def test_never_walks_through_investment_firm(self):
        self.assertNotIn("DOUBLETREE", self.out)
        self.assertNotIn("HILTON", self.out)

    def test_dominated_exact_parent_is_not_used(self):
        self.assertNotIn("OCULUS", self.out)

    def test_conflicting_names_dropped(self):
        self.assertNotIn("NOVA", self.out)
        self.assertIn("NOVA", self.conflicts)

    def test_owned_by_only_with_single_owner(self):
        self.assertNotIn("ESPN", self.out)
        self.assertEqual(self.out["PATENT X"]["k"], ["GOOGLE"])


class InvestorShapeTest(unittest.TestCase):
    def test_portfolio_parent_is_flagged_but_brand_family_is_not(self):
        out = {}
        for i in range(20):
            out[f"PORTCO {i}"] = {"p": [f"PortCo {i}", "Bain Capital"], "pq": "Q1"}
            out[f"CAPITAL ONE PRODUCT {i}"] = {"p": [f"Capital One Product {i}", "Capital One"], "pq": "Q2"}
        for i in range(5):  # too few brands to judge
            out[f"SMALLCO {i}"] = {"p": [f"SmallCo {i}", "Tiny Ventures"], "pq": "Q3"}
        self.assertEqual(investor_like(out), {"Q1": "Bain Capital"})


if __name__ == "__main__":
    unittest.main()
