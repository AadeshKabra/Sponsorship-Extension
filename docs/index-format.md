# H-1B index format (version 1)

`dist/h1b-index.json.gz` is gzipped JSON. The extension downloads it once and stores it in IndexedDB.
`dist/h1b-index.meta.json` is small, so the extension can check for a newer index cheaply.

```jsonc
{
  "version": 1,
  "generated": "2026-12-16T12:00:00Z",
  "years": [2019, 2020, 2021, 2022, 2023],
  "fields": { "y": ["initial_approval","initial_denial","continuing_approval","continuing_denial"],
              "l": ["city","state","approvals"], "i": "naics2" },
  "employers": [
    {
      "k": "STRIPE",                       // normalized key (see pipeline/normalize.py)
      "n": "STRIPE INC",                   // most common legal name as filed
      "a": ["STRIPE INC."],                // up to 3 other spellings (optional)
      "d": ["PROCOGIA"],                   // up to 3 "doing business as" names (optional)
      "y": { "2022": [210, 3, 540, 2] },   // per fiscal year, order = fields.y
      "l": [["SOUTH SAN FRANCISCO","CA",700]], // top 3 petitioner locations by approvals (optional)
      "i": "52"                            // most common 2-digit NAICS (optional)
    }
  ]
}
```

## What the counts mean
- **initial**: new H-1B employment, new concurrent employment, and change of employer (transfers in).
  This is the best signal for "do they sponsor new hires".
- **continuing**: extensions, amendments, and changes with the same employer.
- The counts are **workers (beneficiaries)** on USCIS's first decision, not job openings. Appeals and revocations are excluded.
- **Fiscal year** is the year USCIS made the decision (Oct 1 – Sep 30), not the year the petition was filed.
- **City/state** come from the petitioner's mailing address, not necessarily where the job is.

## Grouping
Rows are grouped by normalized name, so spelling variants of one legal entity get merged.
Separate legal entities (e.g. `AMAZON COM SERVICES` and `AMAZON WEB SERVICES`) stay separate.
Grouping them under one brand is the job of the alias/resolver layer (Phase 2+).
