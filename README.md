# H-1B Sponsorship Lookup (Chrome extension)

Shows USCIS H-1B petition history for the company you're looking at on LinkedIn Jobs and other job sites.
Data source: [USCIS H-1B Employer Data Hub](https://www.uscis.gov/tools/reports-and-studies/h-1b-employer-data-hub).

## Status
- [x] **Phase 1: data pipeline** (USCIS files → compact index)
- [x] **Phase 2: core extension** (index loading, local name matching, popup search)
- [x] **Phase 3: job-site integration** (badges on LinkedIn, Indeed, Greenhouse, Lever, Workday, Ashby; popup detects the company on any page)
- [x] **Phase 4a: parent companies** (brand → parent's USCIS record, built offline from Wikidata)
- [ ] Phase 4b: search + AI resolver backend for names no table covers (needs a hosted service and API keys)
- [ ] Phase 5: Chrome Web Store release

## Install the extension (development)

1. Build the index into the extension (once, and again after a data update):
   ```powershell
   python pipeline/build_index.py --input data/raw --out dist --since 2019 --partial 2023 --copy-to extension/data
   ```
2. In Chrome, open `chrome://extensions` and switch on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `extension` folder.
4. Pin "H-1B Sponsor Check" from the puzzle-piece menu, click it, and type a company name.

After changing extension code, click the reload icon on the extension's card in `chrome://extensions`.

### On job sites
- **LinkedIn, Indeed:** a colored badge appears next to the company name on the open job *and on every job card in
  the results list*: green "sponsors", yellow "some", grey "not recent", red "no record", blue "check" (several
  possible employers). Click a badge for the full record in a side panel (Esc closes it).
- **Greenhouse, Lever, Workday, Ashby job pages:** a badge appears in the bottom-right corner.
- **Any other page** (e.g. a company's own careers site): click the toolbar icon. The popup detects the company
  from the page (job-posting metadata, site name, or domain) and looks it up. This uses Chrome's `activeTab`
  permission, so the extension can only read a page you click it on.

Company names are read by [extension/content/extract.js](extension/content/extract.js), which has one adapter per
site. If a site changes its layout and badges stop appearing, that file is the one to update.

### How a company name is matched (all local, no network)
1. **Your choice**: if you picked an employer for this name before ("Use" / "+ Add"), that wins.
2. **Brand list**: [extension/data/aliases.json](extension/data/aliases.json) maps brands to legal entities (Meta → META PLATFORMS + FACEBOOK).
3. **Exact**: the normalized name equals a USCIS name, its spacing variant, or a DBA name. If a much bigger employer
   starts with the same words (a tiny "META" vs META PLATFORMS), it asks you instead.
4. **Parent company**: brands and subsidiaries whose parent files the petitions (Mailchimp → Intuit,
   YouTube → Google), from [extension/data/parents.json.gz](extension/data/parents.json.gz). The badge names the
   parent ("H-1B: sponsors · Intuit") and the card links the Wikidata page the link came from.
5. **Fuzzy**: word overlap weighted by how rare each word is, ranked with H-1B volume. Confident → "closest match",
   otherwise "Which one did you mean?".

### Preview the popup without installing
Serve the `extension` folder (`python -m http.server 8765 --bind 127.0.0.1 --directory extension`) and open
`http://127.0.0.1:8765/popup/popup.html?q=Stripe`. Outside Chrome the popup runs the lookup in the page itself.

## Phase 1: build the index

Requires Python 3.10+ and no extra packages.

```powershell
# 1. Download FY2009–FY2023 yearly CSVs into data/raw
python pipeline/download_data.py --since 2019

# 2. (Optional) FY2024+: on the Data Hub, open Crosstab View, select the year(s),
#    click Download, choose CSV, and save the file into data/raw/

# 3. Build the index
python pipeline/build_index.py --input data/raw --out dist --since 2019
```

Output:
- `dist/h1b-index.json.gz` is the index the extension loads (format: [docs/index-format.md](docs/index-format.md))
- `dist/h1b-index.meta.json` holds the version, years and size, for update checks

`build_index.py` reads both the older yearly CSV layout (Initial/Continuing columns) and the newer
6-category layout (New Employment, Change of Employer, ...), in UTF-8 or UTF-16, comma- or tab-separated.
If a fiscal year appears in two files, only the first file (alphabetical) is used.
If USCIS changes the headers again, the script stops and prints the headers it found.

### Parent companies (Phase 4a)
```powershell
python pipeline/build_parents.py            # reuses data/wikidata/*.csv if present
python pipeline/build_parents.py --refresh  # re-download from Wikidata (a few minutes)
```
Pulls every "parent organization", "has subsidiary" and single-owner "owned by" link from Wikidata through the
QLever mirror (qlever.dev; Wikidata's own query service times out on queries this large), then keeps a brand
only if its parent is a USCIS employer and the brand doesn't file under its own name. Rules that keep it honest:
- Only items that look like companies (official website, headquarters, industry or employee count). This drops
  the patents and artworks Wikidata also lists as "owned by" companies.
- Never walks up through an investment firm: DoubleTree → Hilton → Blackstone must not show Blackstone's record.
  Firms are found by their Wikidata type, and also by shape, because Wikidata types Bain Capital only as a
  "business": an investor-style name, 15+ brands, and brands that mostly don't carry the parent's name.
- Ignores relationships Wikidata marks as ended (past owners).
- [pipeline/parents_exclude.json](pipeline/parents_exclude.json) lists items the walk must never pass through, with the
  reason, for stale links no rule catches (Lincoln Financial Media, sold in 2015). Add one and rerun the build.
- "Owned by" counts only when there's exactly one owner. Several owners usually means shareholders or a joint venture.
- A brand that starts a real employer's name (Twitch → TWITCH INTERACTIVE) is left to the normal matching.
- If two Wikidata items share a name but lead to different employers, the name is dropped.

The table is built offline so the extension makes no network calls. Wikidata's live API also rate-limits
quickly, which ruled out looking names up from each user's browser.

### Check the data by hand
```powershell
python pipeline/query.py --stats "Stripe" "Meta Platforms, Inc." "Procogia"
```

### Known quirks in the USCIS files (handled by the pipeline)
- **uscis.gov returns 403 to Python's HTTP client**, so `download_data.py` uses `curl`.
- **FY2019–2021 cut employer names at 34 characters** (about 10% of rows). Cut-off names are merged into
  the full-name employer when there's exactly one match in the same state (~1,400 merged).
- **The FY2023 yearly file is partial.** It was last updated May 2023, mid fiscal year. For complete FY2023 and
  FY2024+, export from the hub's Crosstab view into `data/raw/`. Exports are matched by fiscal year,
  so remove `h1b_datahubexport-2023.csv` if your export also covers FY2023.
- **DBA names** ("0965688 BC LTD DBA PROCOGIA") are kept as aliases in the `d` field. The legal name stays the key.
- USCIS data-entry typos exist (e.g. `0965688 BC` and `0956588 BC`, both DBA Procogia). Grouping those is left
  to the brand/alias layer.

### Current build (FY2019–2023)
268,788 rows → 119,685 employers (72,372 with at least one initial approval), 3.0 MB gzipped.

## Tests
```powershell
python -m unittest discover -s tests -v   # pipeline
npm install                               # once: installs jsdom for the page tests
npm test                                  # JS: normalizer, matcher, extractors, content script
```
`tests/normalize_cases.json` holds the name-normalization cases. The extension's JavaScript normalizer
must pass the same cases, so names from job pages produce the same keys as the USCIS data.

## Layout
```
extension/  the Chrome extension (manifest, background worker, popup/, content/, ui/, lib/, data/)
pipeline/   normalize.py, build_index.py, download_data.py, query.py
tests/      Python + JS tests, shared normalization cases
docs/       index format
data/raw/   downloaded USCIS files (git-ignored)
dist/       built index (git-ignored)
```
