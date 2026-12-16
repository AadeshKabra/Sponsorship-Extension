"""Employer-name normalization.

The same rules must be implemented in the extension (JavaScript) so that a
name read from a job page normalizes to the same key as the USCIS record.
Both implementations are checked against tests/normalize_cases.json.

Rules, in order:
  1. Uppercase; '&' and '+' become ' AND '.
  2. Split off anything after a ' DBA ' / ' D/B/A ' marker (see split_dba);
     normalize() keeps only the legal name before it.
  3. Remove apostrophes (MACY'S -> MACYS); every other non-alphanumeric char,
     periods included, becomes a space (AMAZON.COM -> AMAZON COM).
  4. Join runs of single-letter tokens (U S -> US, L L C -> LLC, J P -> JP).
  5. Drop a leading 'THE'.
  6. Repeatedly strip trailing corporate suffixes (INC, LLC, CORP, ...) and a
     dangling AND (from "& CO"), never stripping the last remaining token.
"""

from __future__ import annotations

import re

SUFFIXES = {
    "INC", "INCORPORATED", "LLC", "LLP", "LP", "PLLC", "PLC", "PC", "PA",
    "CORP", "CORPORATION", "CO", "COMPANY", "LTD", "LIMITED", "NA",
    "GMBH", "AG", "SA", "BV", "NV", "SRL", "PVT", "PTE",
}

_DBA_RE = re.compile(r"\s+(?:DBA|D/B/A|D B A)\s+")
_APOS_RE = re.compile(r"['’]")
_NON_ALNUM_RE = re.compile(r"[^A-Z0-9]+")


def split_dba(name: str | None) -> tuple[str, str | None]:
    """'ACME LTD DBA PROCOGIA' -> ('ACME LTD', 'PROCOGIA'). Uppercases."""
    if not name:
        return "", None
    s = name.upper().replace("&", " AND ").replace("+", " AND ")
    parts = _DBA_RE.split(f" {s} ".strip(), maxsplit=1)
    if len(parts) == 2 and parts[1].strip():
        return parts[0].strip(), parts[1].strip()
    return parts[0].strip(), None


def _tokens(s: str) -> list[str]:
    s = _APOS_RE.sub("", s)
    s = _NON_ALNUM_RE.sub(" ", s)
    out: list[str] = []
    run = ""
    for t in s.split():
        if len(t) == 1 and t.isalpha():
            run += t
            continue
        if run:
            out.append(run)
            run = ""
        out.append(t)
    if run:
        out.append(run)
    return out


def normalize(name: str | None) -> str:
    legal, _ = split_dba(name)
    tokens = _tokens(legal)
    if len(tokens) > 1 and tokens[0] == "THE":
        tokens = tokens[1:]
    # Strip suffixes and a dangling AND left by "& CO" ("JPMORGAN CHASE & CO").
    while len(tokens) > 1 and (tokens[-1] in SUFFIXES or tokens[-1] == "AND"):
        tokens = tokens[:-1]
    return " ".join(tokens)
