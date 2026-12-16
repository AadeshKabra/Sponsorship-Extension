# Chrome Web Store listing

Copy these into the Developer Dashboard. Everything here matches what the extension does; keep it
that way, since the store rejects listings that overstate. Don't list other companies' or sites'
names in the description or summary: v1.0.0 was rejected as "keyword spam" for naming the job
sites it works on.

## Store listing tab

**Name** (from the manifest): H-1B Sponsor Check

**Summary** (from the manifest, 132 characters max):
See a company's H-1B sponsorship history, from public USCIS data, right on job listings and career sites. Unofficial.

**Category:** Tools (alternative: Productivity)

**Language:** English

**Description:**

Job hunting on a visa? Before you spend an hour on an application, see whether the company has
actually sponsored H-1B workers.

H-1B Sponsor Check adds a small badge next to the company name on job listings and job pages:

• Sponsors: regular new-hire H-1B approvals in the last 3 fiscal years
• Some: a few approvals recently
• Not recent: approvals only in earlier years
• No record: no H-1B petitions found under that name
• Check: several USCIS employers match the name; click to choose the right one

On any other careers page, click the extension icon to look up the company, or type any company
name into the search box.

Click the badge, or the extension icon, for the details:
• New-hire and continuing H-1B approvals and denials, by fiscal year (FY2019–FY2026)
• The cities and states the company files from
• The exact USCIS legal name that was matched, and how it was matched

It finds the company's USCIS legal name for you. Job listings show brand names, while USCIS
records legal names (for example "INC" or "LLC" entities, or a parent company). The extension
matches legal names, "doing business as" names, brand names and parent companies, and lets you
correct a match if it picked the wrong one. It remembers your correction.

Private by design: all the data is inside the extension and every lookup happens on your computer.
No account, no tracking, no analytics, and no network requests.

Data source: USCIS H-1B Employer Data Hub (public data). Counts are petitions approved or denied on
USCIS's first decision, not job openings, and past sponsorship doesn't guarantee a company will
sponsor a particular role. Unofficial; not affiliated with USCIS or the U.S. government. Not legal
advice.

Open source: https://github.com/AadeshKabra/Sponsorship-Extension

**Graphics:**
- Store icon: `extension/icons/icon128.png`
- Small promo tile (440x280): `store/promo-440x280.png`
- Screenshots (1280x800): `store/screenshots/*.png`

## Privacy practices tab

**Single purpose:**
Show job seekers a company's public H-1B sponsorship history (from USCIS data) next to company
names on job sites and in a pop-up search.

**Permission justifications:**
- `storage`: Saves the user's corrections when they choose the right USCIS employer for a company
  name ("Not this company?"), so the extension remembers them. Stored locally only.
- `activeTab`: When the user clicks the extension icon on a careers page the extension doesn't run
  on automatically, lets the pop-up read that tab's company name to look it up.
- `scripting`: Used together with activeTab to run the company-name extractor in the current tab,
  only after the user clicks the extension icon.
- Host permissions (content scripts on linkedin.com, indeed.com, greenhouse.io, lever.co,
  myworkdayjobs.com, ashbyhq.com): Reads the employer name on job pages and shows the H-1B badge
  next to it.

**Remote code:** No, I am not using remote code. (All JavaScript is packaged in the extension.)

**Data usage:** tick nothing in the data-type list. The extension reads the company name on job
pages to look it up locally, but no data is collected, sent or stored off the device.
Then certify all three statements:
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:**
https://github.com/AadeshKabra/Sponsorship-Extension/blob/main/PRIVACY.md

## Distribution tab
- Visibility: Public (or Unlisted to test with a link first)
- Regions: All regions
- Pricing: Free
