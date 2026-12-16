# H-1B Sponsor Check (Chrome extension)

Shows USCIS H-1B petition history for the company you're looking at on LinkedIn Jobs and other job sites.
Data source: [USCIS H-1B Employer Data Hub](https://www.uscis.gov/tools/reports-and-studies/h-1b-employer-data-hub).

<p>
  <img src="store/screenshots/1.png" alt="Pop-up showing Google's H-1B approvals by fiscal year" width="32%">
  <img src="store/screenshots/2.png" alt="Mailchimp matched to its parent company Intuit" width="32%">
  <img src="store/screenshots/3.png" alt="Choosing between two USCIS employers named OpenAI" width="32%">
</p>

## Status
- [x] **Phase 1: data pipeline** (USCIS files → compact index)
- [x] **Phase 2: core extension** (index loading, local name matching, popup search)
- [x] **Phase 3: job-site integration** (badges on LinkedIn, Indeed, Greenhouse, Lever, Workday, Ashby; popup detects the company on any page)
- [x] **Phase 4a: parent companies** (brand → parent's USCIS record, built offline from Wikidata)
- [ ] Phase 4b: search + AI resolver backend for names no table covers (needs a hosted service and API keys)
- [x] **Phase 5: Chrome Web Store release package** (icons, privacy policy, listing, screenshots, upload zip); v1.0.1 submitted for review

## Install the extension

**Easiest:** install it from the Chrome Web Store (link here once the listing is live).

**From this repo** (no build needed: the data files are already in `extension/data/`). Works in Chrome, Edge,
Brave and other Chromium browsers:

1. Get the code: on GitHub click **Code → Download ZIP** and unzip it, or
   `git clone https://github.com/AadeshKabra/Sponsorship-Extension.git`.
2. In Chrome, open `chrome://extensions` and switch on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `extension` folder inside it (the one that contains `manifest.json`).
4. Pin "H-1B Sponsor Check" from the puzzle-piece menu, click it, and type a company name. On job sites, badges
   appear next to company names; refresh any job tab that was already open.

Keep the folder where it is: Chrome loads the extension from it. To update, replace the folder with a newer
download (or `git pull`) and click the reload icon on the extension's card in `chrome://extensions`. Chrome may
show a "developer mode extensions" notice at startup; that's normal for extensions not installed from the store.

### For development
To rebuild the data yourself (new fiscal year, pipeline changes), see [Phase 1](#phase-1-build-the-index) below;
the raw USCIS files aren't in the repo.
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

## Release to the Chrome Web Store

```powershell
python store/package.py      # checks the manifest's files, writes dist/h1b-sponsor-check-<version>.zip
```
- **Listing text, permission justifications and privacy answers:** [store/LISTING.md](store/LISTING.md)
- **Privacy policy:** [PRIVACY.md](PRIVACY.md), linked from the listing by its GitHub URL
- **Graphics:** `extension/icons/icon128.png`, `store/promo-440x280.png`, `store/screenshots/*.png` (1280x800)

To publish an update (new data, a fix): bump `version` in [extension/manifest.json](extension/manifest.json),
run `python store/package.py`, and upload the zip under **Package** in the Developer Dashboard.

Regenerating the graphics: `python store/make_assets.py` redraws the icons and promo tile (needs Pillow).
The screenshots come from [store/screenshots.html](store/screenshots.html), which renders the real pop-up code:
serve the repo root (`python -m http.server 8765 --bind 127.0.0.1`), then for N in 1-3 run headless Chrome with
`--headless=new --window-size=1280,800 --virtual-time-budget=15000 --screenshot=store/screenshots/N.png
"http://127.0.0.1:8765/store/screenshots.html?shot=N"`.

## Phase 1: build the index

Requires Python 3.10+ and no extra packages.

```powershell
# 1. Download FY2009–FY2022 yearly CSVs into data/raw (FY2023's file is partial; see step 2)
python pipeline/download_data.py --since 2019

# 2. FY2023+: export each year from the Data Hub (below) into data/raw/

# 3. Build the index, then the parent-company table (it depends on the index)
python pipeline/build_index.py --input data/raw --out dist --since 2019 --copy-to extension/data
python pipeline/build_parents.py
```

**Exporting a year from the Data Hub.** The download button doesn't work in the dashboard embedded on
uscis.gov, and it may also fail in a Chrome profile with many extensions. What worked: open the dashboard
directly at https://bigdataanalyticspub-sb.uscis.dhs.gov/views/H1BEmployerDataHub-Final/H1B-EmployerDataHub,
go to **Crosstab View** (the table, not the charts), set Fiscal Year to one year, then **Download to Excel** →
**Employer Information** → **CSV**. One year is 13–16 MB (~60,000 rows), UTF-16 and tab-separated. To check
it's complete: the "Line by line" numbers run 1..N without gaps and the names reach "ZZ...". The "Top 100"
chart export (`Approvals_Receipts.csv`) is not the right file.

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
- **The FY2023 yearly file is partial.** It was last updated May 2023, mid fiscal year, and has 38,315 initial
  approvals against 194,800 in the full export. Only the first file per fiscal year (alphabetical) is used, so
  move `h1b_datahubexport-2023.csv` out of `data/raw/` when you add an FY2023 export.
- **Exports write a missing employer as the text "Null"** (a handful of rows a year). These are skipped.
- **Old entities stop filing.** OPENAI LLC filed through FY2022; OPENAI OPCO LLC files for OpenAI now. The
  matcher treats an exact name as ambiguous when a longer name dwarfs it in the last 3 years as well as overall,
  so "OpenAI" offers OpenAI OpCo first instead of a misleading "some".
- **DBA names** ("0965688 BC LTD DBA PROCOGIA") are kept as aliases in the `d` field. The legal name stays the key.
- USCIS data-entry typos exist (e.g. `0965688 BC` and `0956588 BC`, both DBA Procogia). Grouping those is left
  to the brand/alias layer.

### Current build (FY2019–2026)
483,003 rows → 175,353 employers, 4.7 MB gzipped. FY2019–2022 from the yearly files, FY2023–2026 from Data Hub
exports. "Recent" in verdicts = FY2024–FY2026. FY2024's total approvals (399,399) match USCIS's annual report
to Congress (399,402). Parent-company table: 19,128 brands, 619 kB.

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
pipeline/   normalize.py, build_index.py, download_data.py, build_parents.py, query.py
store/      Web Store listing, graphics, screenshot page, package.py
tests/      Python + JS tests, shared normalization cases
docs/       index format
data/raw/   downloaded USCIS files (git-ignored)
dist/       built index (git-ignored)
```
