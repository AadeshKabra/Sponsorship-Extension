# Privacy Policy: H-1B Sponsor Check

Last updated: December 16, 2026

H-1B Sponsor Check is a Chrome extension that shows a company's past H-1B petition history,
from the public USCIS H-1B Employer Data Hub, while you browse job sites. This policy explains
what the extension does with your data. The short version: **nothing leaves your browser.**

## What the extension reads
- **Company names on job pages.** On LinkedIn, Indeed, Greenhouse, Lever, Workday and Ashby job
  pages, the extension reads the employer's name shown on the page, so it can look it up. When you
  open the extension's pop-up on another site, it reads that page's company name in the same way,
  only for that tab and only when you click the extension's icon.
- **What you type** into the pop-up's search box.

It does not read anything else on the page: not your profile, messages, applications, resume,
browsing history, or any form you fill in.

## Where the lookup happens
All the USCIS data is packaged inside the extension. Every lookup runs on your computer. The
extension makes **no network requests**: it has no server, no analytics, no tracking, no ads, and
no third-party code.

## What the extension stores
If you correct a match ("Not this company?") the extension saves that choice, the company name
and the USCIS employer you picked, in your browser's local extension storage
(`chrome.storage.local`), so it remembers it next time. This stays on your computer, is not
synced, and is deleted when you uninstall the extension.

## Sharing and selling
The extension collects no personal data, so it has none to share, sell or transfer. It is not used
for credit decisions, lending, or any purpose other than showing you public H-1B data.

## Links
Results may link to public pages, such as a Wikidata page that explains a parent-company match.
Those open only when you click them, and that website's own privacy policy then applies.

## Permissions
- `storage`: remembers the corrections described above.
- `activeTab` and `scripting`: when you click the extension's icon, read the company name from the
  current tab (on sites the extension doesn't run on automatically).
- Access to the listed job sites: show the H-1B badge next to company names there.

## Changes and contact
If this policy changes, the new version will be posted here with a new date. Questions or
problems: open an issue at https://github.com/AadeshKabra/Sponsorship-Extension/issues.

The extension is not affiliated with or endorsed by USCIS, the U.S. government, LinkedIn or any
job site. Its data is a summary of public records and may be incomplete; it is not legal advice.
