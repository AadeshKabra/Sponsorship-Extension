"""Build extension/data/parents.json.gz: brand/subsidiary name -> USCIS employer of its parent company.

Many job postings name a brand or subsidiary (Venmo, Mailchimp, Zappos) whose H-1B
petitions are filed by the parent company (PayPal, Intuit, Amazon). Wikidata records
these relationships. This script pulls them in bulk once, at build time, so the
extension needs no network calls and sends nothing about the user anywhere.

Relationships used (Wikidata properties):
  P749 parent organization   child -> parent
  P355 has subsidiary        parent -> child   (some links are recorded only this way)
  P127 owned by              child -> owner, only when the child has exactly one owner;
                             with several owners it usually lists shareholders or
                             joint-venture partners, which would give wrong answers.

A brand is kept only when
  - its own name does NOT match a USCIS employer (if it files under its own name, the
    extension's exact match already handles it), nor starts a bigger employer's name
    (TWITCH -> TWITCH INTERACTIVE files itself), and
  - walking up at most MAX_DEPTH parents reaches a name that matches a USCIS employer
    exactly (or through aliases.json), and
  - every Wikidata item with the same normalized name agrees on the answer.

Data is fetched from QLever's Wikidata mirror (qlever.dev, University of Freiburg), which runs
these whole-graph queries in seconds; query.wikidata.org times out on them.

Usage:
  python pipeline/build_parents.py [--refresh] [--index extension/data/h1b-index.json.gz]
"""

from __future__ import annotations

import argparse
import csv
import gzip
import io
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from collections import defaultdict, deque
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from normalize import normalize  # noqa: E402

ENDPOINT = "https://qlever.dev/api/wikidata"
USER_AGENT = "H1BSponsorCheck-build/0.3 (https://github.com/AadeshKabra/Sponsorship-Extension)"
MAX_DEPTH = 3
DOMINANCE_RATIO = 20      # same rule as the extension's matcher
SELF_FILER_MIN_VOLUME = 5  # "CHILD ..." employers with at least this many approvals file for the child

PREFIX = ("PREFIX wdt: <http://www.wikidata.org/prop/direct/> "
          "PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#> ")
LABELS = ('?c rdfs:label ?cl . FILTER(LANG(?cl) = "en" || LANG(?cl) = "mul") '
          '?p rdfs:label ?pl . FILTER(LANG(?pl) = "en" || LANG(?pl) = "mul") ')
# The child must look like a company or brand: an official website, headquarters, industry
# or employee count. This drops patents, artworks, post offices and the like, which
# Wikidata also lists as "owned by" companies.
COMPANY_LIKE = "?c wdt:P856|wdt:P159|wdt:P452|wdt:P1128 ?any . "
QUERIES = {
    prop: PREFIX + f"SELECT DISTINCT ?c ?cl ?p ?pl WHERE {{ {edge} . {COMPANY_LIKE}{LABELS}}}"
    for prop, edge in [("P749", "?c wdt:P749 ?p"), ("P355", "?p wdt:P355 ?c"), ("P127", "?c wdt:P127 ?p")]
}
# Investment firms (by type or industry). Their portfolio companies file their own
# petitions, so the walk up never passes through one: DoubleTree > Hilton > Blackstone
# must not show Blackstone's record.
INVESTOR_TYPES = [
    "Q5418962",   # private equity firm
    "Q3487908",   # venture capital firm
    "Q1752459",   # investment company
    "Q2563546",   # investment firm
    "Q4230006",   # asset management company
    "Q105611",    # hedge fund
    "Q476115",    # private equity (as an industry)
    "Q219409",    # venture capital (as an industry)
    "Q14864997",  # investment management (as an industry)
]
# Small enough for Wikidata's own query service, so it doesn't depend on QLever.
INVESTOR_ENDPOINT = "https://query.wikidata.org/sparql"
INVESTOR_QUERY = PREFIX + (
    "PREFIX wd: <http://www.wikidata.org/entity/> "
    "SELECT DISTINCT ?x WHERE { VALUES ?t { " + " ".join(f"wd:{q}" for q in INVESTOR_TYPES) + " } "
    "?x wdt:P31|wdt:P452 ?t . }"
)


# Relationships that have ended (an "end time" qualifier): Wikidata keeps past owners as
# ordinary statements, e.g. Lincoln Financial Media, sold in 2015, still lists Lincoln
# National as its parent. These are subtracted from the links above. Small, so it runs on
# Wikidata's own query service.
ENDED_QUERIES = {
    prop: ("PREFIX p: <http://www.wikidata.org/prop/> PREFIX ps: <http://www.wikidata.org/prop/statement/> "
           "PREFIX pq: <http://www.wikidata.org/prop/qualifier/> "
           f"SELECT ?a ?b WHERE {{ ?a p:{prop} ?s . ?s ps:{prop} ?b ; pq:P582 ?e . }}")
    for prop in ("P749", "P355", "P127")
}


def truncated(text: str) -> bool:
    """A query that hits the server's time limit returns partial CSV followed by a Java stack trace."""
    return "\tat org." in text or "TimeoutException" in text


def fetch(query: str, endpoint: str = ENDPOINT) -> str:
    req = urllib.request.Request(
        endpoint,
        data=urllib.parse.urlencode({"query": query}).encode(),
        headers={"User-Agent": USER_AGENT, "Accept": "text/csv",
                 "Content-Type": "application/x-www-form-urlencoded"},
    )
    for attempt in range(8):
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                return r.read().decode("utf-8")
        except urllib.error.HTTPError as e:
            if e.code not in (429, 502, 503) or attempt == 7:
                raise
            # A shared public server: back off at least as long as it asks, and longer each time.
            wait = max(int(e.headers.get("Retry-After") or 0), 60 * (attempt + 1))
            print(f"  server busy (HTTP {e.code}), retrying in {wait}s")
            time.sleep(wait)


def load_edges(cache: Path, refresh: bool):
    """-> labels {qid: set(names)}, edges [(child, parent, prop)]"""
    cache.mkdir(parents=True, exist_ok=True)
    labels: dict[str, set[str]] = defaultdict(set)
    edges = []
    for prop, query in QUERIES.items():
        path = cache / f"{prop}.csv"
        if refresh or not path.exists():
            t0 = time.time()
            text = fetch(query)
            if not text.startswith("c,cl,p,pl"):
                raise SystemExit(f"Unexpected response for {prop}: {text[:200]}")
            path.write_text(text, encoding="utf-8")
            print(f"{prop}: fetched in {time.time() - t0:.1f}s")
        rows = csv.DictReader(io.StringIO(path.read_text(encoding="utf-8")))
        n = 0
        for row in rows:
            c, p = row["c"].rsplit("/", 1)[-1], row["p"].rsplit("/", 1)[-1]
            if not (c.startswith("Q") and p.startswith("Q")) or c == p:
                continue
            labels[c].add(row["cl"])
            labels[p].add(row["pl"])
            edges.append((c, p, prop))
            n += 1
        print(f"{prop}: {n:,} links")

    path = cache / "investors.csv"
    if refresh or not path.exists():
        text = fetch(INVESTOR_QUERY, INVESTOR_ENDPOINT)
        if not text.startswith("x"):
            raise SystemExit(f"Unexpected response for investors: {text[:200]}")
        path.write_text(text, encoding="utf-8")
    investors = {row["x"].rsplit("/", 1)[-1] for row in csv.DictReader(io.StringIO(path.read_text(encoding="utf-8")))}
    print(f"investment firms: {len(investors):,}")

    (cache / "ended.csv").unlink(missing_ok=True)  # older combined file (could be truncated)
    ended = set()
    for prop, query in ENDED_QUERIES.items():
        path = cache / f"ended-{prop}.csv"
        if refresh or not path.exists():
            text = fetch(query, INVESTOR_ENDPOINT)
            if not text.startswith("a,b") or truncated(text):
                raise SystemExit(f"Incomplete response for ended {prop} links: {text[:200]!r}")
            path.write_text(text, encoding="utf-8")
        for row in csv.DictReader(io.StringIO(path.read_text(encoding="utf-8"))):
            a, b = row["a"].rsplit("/", 1)[-1], row["b"].rsplit("/", 1)[-1]
            # Stored as (child, parent, prop); for "has subsidiary" the statement sits on the parent.
            ended.add((b, a, prop) if prop == "P355" else (a, b, prop))
    before = len(edges)
    edges = [e for e in edges if e not in ended]
    print(f"ended relationships removed: {before - len(edges):,}")
    return labels, edges, investors


def volume(e, years=None) -> int:
    return sum(c[0] + c[2] for y, c in e["y"].items() if years is None or y in years)


def recent_window(index) -> set[str]:
    """The last 3 complete fiscal years, as in the extension's matcher and verdict."""
    partial = {str(y) for y in index.get("partial") or []}
    return set([str(y) for y in index.get("years") or [] if str(y) not in partial][-3:])


class Uscis:
    """Exact-name lookups against the built index, mirroring the extension's matcher."""

    def __init__(self, index, aliases):
        self.vol, self.recent = {}, {}
        recent = recent_window(index)
        self.by_key, self.by_compact, self.by_dba = {}, defaultdict(list), defaultdict(list)
        for e in index["employers"]:
            k = e["k"]
            self.by_key[k] = k
            self.vol[k] = volume(e)
            self.recent[k] = volume(e, recent)
            self.by_compact[k.replace(" ", "")].append(k)
            for d in e.get("d") or []:
                dk = normalize(d)
                if dk:
                    self.by_dba[dk].append(k)
        self.sorted_keys = sorted(self.by_key)
        self.aliases = {normalize(b): [k for k in ks if k in self.by_key]
                        for b, ks in aliases.items() if not b.startswith("_")}

    def _extensions(self, q):
        import bisect
        prefix = q + " "
        i = bisect.bisect_left(self.sorted_keys, prefix)
        while i < len(self.sorted_keys) and self.sorted_keys[i].startswith(prefix):
            yield self.sorted_keys[i]
            i += 1

    def exact(self, q: str) -> list[str]:
        """Employer keys the extension would match exactly (alias first), [] if none or dominated."""
        if self.aliases.get(q):
            return self.aliases[q]
        hits = ([q] if q in self.by_key else
                self.by_compact.get(q.replace(" ", "")) or self.by_dba.get(q) or [])
        if not hits:
            return []
        top = max(self.vol[k] for k in hits)
        top_recent = max(self.recent[k] for k in hits)
        if any(self.vol[k] >= max(DOMINANCE_RATIO * top, 20) or
               self.recent[k] >= max(DOMINANCE_RATIO * top_recent, 20) for k in self._extensions(q)):
            return []  # a much bigger "Q ..." employer: the matcher calls this ambiguous
        return list(hits)

    def files_itself(self, q: str) -> bool:
        """The brand has its own USCIS record: exact, or a real "Q ..." employer."""
        if self.aliases.get(q) or q in self.by_key or self.by_compact.get(q.replace(" ", "")) or self.by_dba.get(q):
            return True
        return any(self.vol[k] >= SELF_FILER_MIN_VOLUME for k in self._extensions(q))


def build(labels, edges, uscis: Uscis, investors=frozenset()):
    owners = defaultdict(set)
    parents = defaultdict(set)
    for c, p, prop in edges:
        if p in investors:
            continue
        if prop == "P127":
            owners[c].add(p)
        else:
            parents[c].add(p)
    for c, os_ in owners.items():
        if len(os_) == 1:
            parents[c] |= os_

    def label(q):  # a stable display label
        return sorted(labels[q], key=lambda s: (not s.isascii(), len(s), s))[0]

    def norm_names(q):
        return {n for n in (normalize(s) for s in labels[q]) if n}

    out: dict[str, dict] = {}
    conflicts: set[str] = set()
    for child in parents:
        cnames = {n for n in norm_names(child)
                  if len(n.replace(" ", "")) >= 3 and not n.replace(" ", "").isdigit()}
        cnames = {n for n in cnames if not uscis.files_itself(n)}
        if not cnames:
            continue

        # Breadth-first up the parent chain; the nearest level with a USCIS match wins.
        found, path_of = None, {child: [child]}
        frontier, seen = [child], {child}
        for _depth in range(MAX_DEPTH):
            nxt, hits = [], {}
            for q in frontier:
                for p in sorted(parents.get(q, ())):
                    if p in seen:
                        continue
                    seen.add(p)
                    path_of[p] = path_of[q] + [p]
                    keys = sorted({k for n in norm_names(p) for k in uscis.exact(n)})
                    if keys:
                        hits[p] = keys
                    nxt.append(p)
            if hits:
                found = hits
                break
            frontier = nxt
        if not found:
            continue

        keys = sorted({k for ks in found.values() for k in ks})
        best = max(found, key=lambda p: sum(uscis.vol[k] for k in found[p]))
        entry = {"k": keys, "p": [label(q) for q in path_of[best]], "q": child, "pq": best}
        for n in cnames:
            if n in conflicts:
                continue
            prev = out.get(n)
            if prev is None:
                out[n] = entry
            elif prev["k"] != keys:
                conflicts.add(n)  # same name, different companies: don't guess
                del out[n]
    return out, conflicts


INVESTOR_NAME = re.compile(r"\b(capital|partners|equity|ventures|investments?|investors)\b", re.I)
INVESTOR_MIN_BRANDS = 15


def investor_like(out: dict) -> dict[str, str]:
    """Parents that look like investment firms: an investor-style name, many brands, and
    brands that mostly don't carry the parent's name (a portfolio, not a product family).
    Capital One passes (its brands are "Capital One Auto", ...); Bain Capital doesn't."""
    brands = defaultdict(list)
    for n, e in out.items():
        brands[e["pq"]].append((n, e["p"][-1]))
    found = {}
    for pq, items in brands.items():
        label = items[0][1]
        if len(items) < INVESTOR_MIN_BRANDS or not INVESTOR_NAME.search(label):
            continue
        first = normalize(label).split(" ")[0]
        share = sum(n.split(" ")[0] == first for n, _ in items) / len(items)
        if share < 0.5:
            found[pq] = label
    return found


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--index", default="extension/data/h1b-index.json.gz", type=Path)
    ap.add_argument("--aliases", default="extension/data/aliases.json", type=Path)
    ap.add_argument("--cache", default="data/wikidata", type=Path)
    ap.add_argument("--exclude", default=Path(__file__).with_name("parents_exclude.json"), type=Path)
    ap.add_argument("--out", default="extension/data/parents.json.gz", type=Path)
    ap.add_argument("--refresh", action="store_true", help="re-download from Wikidata (else reuse the cache)")
    args = ap.parse_args(argv)

    with gzip.open(args.index, "rt", encoding="utf-8") as f:
        index = json.load(f)
    aliases = json.loads(args.aliases.read_text(encoding="utf-8"))
    uscis = Uscis(index, aliases)

    labels, edges, investors = load_edges(args.cache, args.refresh)
    exclude = {q for q in json.loads(args.exclude.read_text(encoding="utf-8")) if not q.startswith("_")}
    print(f"excluded by hand: {len(exclude)} (see {args.exclude})")
    investors |= exclude
    out, conflicts = build(labels, edges, uscis, investors)
    # Wikidata types some investment firms only as "business" (Bain Capital), so also catch
    # them by shape, then rebuild with them treated like the typed ones.
    suspects = investor_like(out)
    if suspects:
        print("treated as investment firms:", ", ".join(sorted(suspects.values())))
        out, conflicts = build(labels, edges, uscis, investors | set(suspects))

    doc = {
        "_comment": "Generated by pipeline/build_parents.py from Wikidata (CC0). "
                    "Normalized brand -> {k: USCIS employer keys of its parent, p: path brand..parent, q: Wikidata id}.",
        "_generated": time.strftime("%Y-%m-%d"),
        **{n: {k: v for k, v in e.items() if k != "pq"} for n, e in sorted(out.items())},
    }
    with gzip.open(args.out, "wt", encoding="utf-8", compresslevel=9) as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(out):,} brands mapped to a parent's USCIS record; {len(conflicts):,} names dropped as conflicting")
    print(f"wrote {args.out} ({args.out.stat().st_size / 1e3:.0f} kB)")


if __name__ == "__main__":
    main()
