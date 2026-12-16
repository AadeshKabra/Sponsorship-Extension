// Extractors and the content script, run in jsdom against page fixtures that copy the
// structure of real job pages. The content-script tests use the real built index.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { JSDOM } from "jsdom";
import { createService } from "../../extension/lib/service.js";

const src = (p) => readFileSync(new URL(`../../extension/${p}`, import.meta.url), "utf8");
const CARD_JS = src("ui/card.js");
const EXTRACT_JS = src("content/extract.js");
const CONTENT_JS = src("content/content.js");

function page(url, html) {
  const dom = new JSDOM(html, { url, runScripts: "outside-only", pretendToBeVisual: true });
  dom.window.eval(CARD_JS);
  dom.window.eval(EXTRACT_JS);
  return dom.window;
}

// Values made inside the jsdom window come from another JS realm; copy before deepEqual.
const plain = (v) => JSON.parse(JSON.stringify(v));

const waitFor = async (fn, ms = 4000) => {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 50));
  }
};

// ---------------- fixtures ----------------

// LinkedIn signed-out search page (structure recorded from linkedin.com/jobs/search).
const LINKEDIN_GUEST_SEARCH = `
<title>Software Engineer Jobs in United States | LinkedIn</title>
<ul class="jobs-search__results-list">
  <li><div class="base-card base-search-card job-search-card">
    <h3 class="base-search-card__title">Software Engineer II</h3>
    <h4 class="base-search-card__subtitle"><a class="hidden-nested-link" href="https://www.linkedin.com/company/affirm">Affirm</a></h4>
  </div></li>
  <li><div class="base-card base-search-card job-search-card">
    <h3 class="base-search-card__title">SDE</h3>
    <h4 class="base-search-card__subtitle"><a class="hidden-nested-link" href="https://www.linkedin.com/company/amazon-web-services">
      Amazon Web Services (AWS)
    </a></h4>
  </div></li>
</ul>
<div class="details-pane__content"><section class="top-card-layout">
  <h2 class="top-card-layout__title">Software Engineer II</h2>
  <h4 class="top-card-layout__second-subline"><span class="topcard__flavor">
    <a class="topcard__org-name-link topcard__flavor--black-link" href="https://www.linkedin.com/company/affirm">Affirm</a>
  </span></h4>
</section></div>`;

// LinkedIn signed-in search page with the job detail pane.
const LINKEDIN_SIGNED_IN = `
<ul>
  <li data-occludable-job-id="1"><div class="job-card-container">
    <div class="artdeco-entity-lockup__title">Backend Engineer</div>
    <div class="artdeco-entity-lockup__subtitle"><span>Stripe</span></div>
  </div></li>
</ul>
<div class="jobs-search__job-details">
  <div class="job-details-jobs-unified-top-card__company-name"><a href="/company/stripe/life">Stripe</a></div>
</div>`;

// LinkedIn's newer signed-in layout (/jobs/search-results/), structure taken from a real page:
// generated class names, cards marked by componentkey, the open job's company link by aria-label.
const CO = "cvajr9 cvajxv cvajrn cvaewa cvajr7 cvaj0u"; // company line class on cards
const newCard = (id, lines) => `
  <div class="cvakhj cvag4m" componentkey="job-card-component-ref-${id}">
    <div role="button" class="cvagjm cvajex" componentkey="job-card-component-ref-${id}">
      <div class="cvaayy"><div class="cvakhj">
        ${lines.map(([cls, t]) => `<div class="cvajk5"><p class="${cls}">${t}</p></div>`).join("")}
      </div></div>
    </div>
  </div>`;
const LINKEDIN_NEW_CARDS = [
  newCard("4503042983", [["cvajr9 cvajx1 title", "Junior Software Engineer"], [CO, "Prucel"],
    ["cvajr9 loc", "United States (Remote)"], ["cvajr9 t", "9 hours ago"]]),
  newCard("4480516578", [["cvajr9 cvajx1 title", "Software Engineer 1<svg></svg>"], [CO, "Intuit"],
    ["cvajr9 loc", "Charlotte, NC (On-site)"], ["cvajr9 a", "12 company alumni work here"], ["cvajr9 t", "2 weeks ago"]]),
].join("");
const LINKEDIN_NEW_DETAIL = `
  <div class="cvaayq" data-display-contents="true">
    <a class="cvakq1" href="https://www.linkedin.com/company/prucel/life/" aria-label="Company, Prucel."
       componentkey="auto-binding-4ed7099c-9164-48be-82ed-2022ba5fb075-4503042983">
      <div class="cvag4m"><p class="cvajr9 cvajx6"><a class="cvaewa" href="https://www.linkedin.com/company/prucel/life/">Prucel</a></p></div>
    </a>
    <h1>Junior Software Engineer</h1>
  </div>`;
const NEW_URL = "https://www.linkedin.com/jobs/search-results/?currentJobId=4503042983&keywords=software";

// ---------------- extractor tests ----------------

test("LinkedIn new layout: open job from aria-label, cards learned from it", () => {
  const w = page(NEW_URL, `<main><section>${LINKEDIN_NEW_CARDS}</section><section>${LINKEDIN_NEW_DETAIL}</section></main>`);
  const c = w.H1BExtract.company();
  assert.equal(c.name, "Prucel");
  assert.equal(c.el.tagName, "A"); // badge goes after the visible name, not the whole header link
  assert.deepEqual(plain(w.H1BExtract.cards().map((x) => x.name)), ["Prucel", "Intuit"]);
});

test("LinkedIn new layout: cards without an open job (fallback skips title, location, dates)", () => {
  const w = page(NEW_URL, `<main>${LINKEDIN_NEW_CARDS}</main>`);
  assert.equal(w.H1BExtract.company(), null);
  assert.deepEqual(plain(w.H1BExtract.cards().map((x) => x.name)), ["Prucel", "Intuit"]);
});

test("LinkedIn signed-out search: cards and detail pane", () => {
  const w = page("https://www.linkedin.com/jobs/search/?keywords=x", LINKEDIN_GUEST_SEARCH);
  assert.deepEqual(plain(w.H1BExtract.cards().map((c) => c.name)), ["Affirm", "Amazon Web Services"]);
  assert.equal(w.H1BExtract.company().name, "Affirm");
});

test("LinkedIn signed-in: cards and detail pane", () => {
  const w = page("https://www.linkedin.com/jobs/search/?currentJobId=1", LINKEDIN_SIGNED_IN);
  assert.deepEqual(plain(w.H1BExtract.cards().map((c) => c.name)), ["Stripe"]);
  const c = w.H1BExtract.company();
  assert.equal(c.name, "Stripe");
  assert.equal(c.site, "linkedin");
});

test("LinkedIn job view: page title fallback", () => {
  const w = page("https://www.linkedin.com/jobs/view/123/", "<title>Software Engineer | Databricks | LinkedIn</title><p>x</p>");
  assert.equal(w.H1BExtract.company().name, "Databricks");
});

test("Greenhouse: JSON-LD JobPosting (inside @graph)", () => {
  const ld = JSON.stringify({ "@context": "https://schema.org", "@graph": [
    { "@type": "WebPage" },
    { "@type": "JobPosting", title: "SWE", hiringOrganization: { "@type": "Organization", name: "Databricks" } },
  ] });
  const w = page("https://job-boards.greenhouse.io/databricks/jobs/1", `<script type="application/ld+json">${ld}</script>`);
  assert.equal(w.H1BExtract.company().name, "Databricks");
});

test("Greenhouse: title fallback", () => {
  const w = page("https://boards.greenhouse.io/stripe/jobs/1", "<title>Job Application for Software Engineer at Stripe</title>");
  assert.equal(w.H1BExtract.company().name, "Stripe");
});

test("Lever: title fallback", () => {
  const w = page("https://jobs.lever.co/acme/1", "<title>Plaid - Software Engineer</title>");
  assert.equal(w.H1BExtract.company().name, "Plaid");
});

test("Workday: subdomain fallback", () => {
  const w = page("https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/1", "<p>x</p>");
  assert.equal(w.H1BExtract.company().name, "nvidia");
});

test("Indeed: job detail header", () => {
  const w = page("https://www.indeed.com/viewjob?jk=1",
    `<div data-testid="inlineHeader-companyName"><span><a href="/cmp/Capital-One">Capital One</a></span></div>`);
  assert.equal(w.H1BExtract.company().name, "Capital One");
});

test("Any careers site: og:site_name, then domain", () => {
  let w = page("https://careers.acme.com/job/1", `<meta property="og:site_name" content="Acme Careers">`);
  assert.equal(w.H1BExtract.company().name, "Acme");
  w = page("https://careers.globex.com/job/1", "<p>x</p>");
  assert.equal(w.H1BExtract.company().name, "globex");
});

test("clean()", () => {
  const w = page("https://example.com/", "");
  const c = w.H1BExtract.clean;
  assert.equal(c("Amazon Web Services (AWS)"), "Amazon Web Services");
  assert.equal(c("Careers at Stripe"), "Stripe");
  assert.equal(c("Stripe | Careers"), "Stripe");
  assert.equal(c("Hewlett-Packard"), "Hewlett-Packard");
});

// ---------------- content script (real index) ----------------

const indexUrl = new URL("../../extension/data/h1b-index.json.gz", import.meta.url);
const haveIndex = existsSync(indexUrl);
let service;
if (haveIndex) {
  const picks = {};
  service = createService({
    loadIndex: async () => JSON.parse(gunzipSync(readFileSync(indexUrl)).toString("utf8")),
    loadAliases: async () => JSON.parse(src("data/aliases.json")),
    loadParents: async () => {
      const p = new URL("../../extension/data/parents.json.gz", import.meta.url);
      return existsSync(p) ? JSON.parse(gunzipSync(readFileSync(p)).toString("utf8")) : {};
    },
    getPicks: async () => picks,
    setPicks: async () => {},
  });
  await service.init();
}

const openWindows = new Set();
afterEach(() => { for (const w of openWindows) w.close(); openWindows.clear(); });

function withContentScript(url, html) {
  const w = page(url, html);
  openWindows.add(w); // closed after each test, even a failed one (stops the page's timers)
  const listeners = [];
  w.chrome = {
    runtime: {
      sendMessage: async (msg) => {
        try { return { ok: true, result: await service.handle(msg) }; } catch (e) { return { ok: false, error: String(e) }; }
      },
      onMessage: { addListener: (fn) => listeners.push(fn) },
    },
  };
  w.eval(CONTENT_JS);
  return { w, listeners };
}

const badgesIn = (w) => [...w.document.querySelectorAll('[data-h1b-host="badge"]')];
const badgeClass = (host) => host.shadowRoot.querySelector("button").className;

test("content script badges every card and the open job", { skip: !haveIndex && "index not built" }, async () => {
  const { w } = withContentScript("https://www.linkedin.com/jobs/search/?keywords=x", LINKEDIN_GUEST_SEARCH);
  const hosts = await waitFor(() => {
    const b = badgesIn(w);
    return b.length === 3 && b.every((h) => badgeClass(h) !== "loading") && b;
  });
  const byName = Object.groupBy(hosts, (h) => h.dataset.name);
  assert.deepEqual(Object.keys(byName).sort(), ["Affirm", "Amazon Web Services"]);
  assert.equal(badgeClass(byName["Amazon Web Services"][0]), "strong");
  // The badge sits next to the name, so the page's own text is unchanged.
  assert.equal(w.document.querySelector(".base-search-card__subtitle a").textContent.trim(), "Affirm");
  w.close();
});

test("content script on LinkedIn's new layout: badge inline after each name", { skip: !haveIndex && "index not built" }, async () => {
  const { w } = withContentScript(NEW_URL, `<main><section>${LINKEDIN_NEW_CARDS}</section><section>${LINKEDIN_NEW_DETAIL}</section></main>`);
  const hosts = await waitFor(() => {
    const b = badgesIn(w);
    return b.length === 3 && b.every((h) => badgeClass(h) !== "loading") && b;
  });
  const intuit = hosts.find((h) => h.dataset.name === "Intuit");
  assert.equal(badgeClass(intuit), "strong");
  assert.equal(intuit.parentElement.tagName, "P"); // inside the company line, same row as the name
  assert.equal(intuit.parentElement.textContent, "Intuit"); // page text unchanged
  // A rescan doesn't duplicate badges.
  w.document.body.append(w.document.createElement("div"));
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(badgesIn(w).length, 3);
});

const haveParents = haveIndex && existsSync(new URL("../../extension/data/parents.json.gz", import.meta.url));
test("a brand's badge names the parent company that files", { skip: !haveParents && "parents table not built" }, async () => {
  const html = `<main>${newCard("1", [["cvajr9 cvajx1 title", "Software Engineer"], [CO, "Mailchimp"], ["cvajr9 loc", "Atlanta, GA"]])}</main>`;
  const { w } = withContentScript("https://www.linkedin.com/jobs/search-results/?keywords=x", html);
  const host = await waitFor(() => badgesIn(w).find((h) => badgeClass(h) !== "loading"));
  assert.equal(badgeClass(host), "strong");
  assert.match(host.shadowRoot.textContent, /H-1B: sponsors · Intuit/);
  assert.match(host.shadowRoot.querySelector("button").title, /Mailchimp → Intuit \(Wikidata\)/);
  host.shadowRoot.querySelector("button").click();
  const panel = await waitFor(() => {
    const p = w.document.querySelector('[data-h1b-host="panel"]');
    return p && /INTUIT/.test(p.shadowRoot.textContent) && p;
  });
  assert.match(panel.shadowRoot.textContent, /Matched via parent company: Mailchimp → Intuit/);
  assert.ok(panel.shadowRoot.querySelector('a[href^="https://www.wikidata.org/wiki/Q"]'));
});

test("clicking a badge opens the panel with the full record", { skip: !haveIndex && "index not built" }, async () => {
  const { w } = withContentScript("https://www.linkedin.com/jobs/search/?keywords=x", LINKEDIN_GUEST_SEARCH);
  const aws = await waitFor(() => badgesIn(w).find((h) => h.dataset.name === "Amazon Web Services" && badgeClass(h) !== "loading"));
  aws.shadowRoot.querySelector("button").click();
  const panel = await waitFor(() => {
    const p = w.document.querySelector('[data-h1b-host="panel"]');
    return p && /AMAZON WEB SERVICES/.test(p.shadowRoot.textContent) && p;
  });
  assert.match(panel.shadowRoot.textContent, /Fiscal year/);
  w.close();
});

test("recycled cards (single-page navigation) get a new badge", { skip: !haveIndex && "index not built" }, async () => {
  const { w } = withContentScript("https://www.linkedin.com/jobs/search/?keywords=x", LINKEDIN_GUEST_SEARCH);
  await waitFor(() => badgesIn(w).length === 3);
  // LinkedIn reuses list items: the same card now shows another company.
  w.document.querySelector(".base-search-card__subtitle a").textContent = "Stripe";
  w.document.body.append(w.document.createElement("div")); // a page mutation, as LinkedIn would make
  await waitFor(() => badgesIn(w).some((h) => h.dataset.name === "Stripe" && badgeClass(h) === "strong"));
  w.close();
});

test("popup can ask the page which company it shows", { skip: !haveIndex && "index not built" }, async () => {
  const { w, listeners } = withContentScript("https://www.linkedin.com/jobs/search/?currentJobId=1", LINKEDIN_SIGNED_IN);
  let reply;
  listeners[0]({ type: "h1b:getCompany" }, {}, (r) => { reply = r; });
  assert.deepEqual(plain(reply), { name: "Stripe" });
  w.close();
});
