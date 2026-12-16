// Finds the hiring company's name on a job page.
// Classic script: defines globalThis.H1BExtract. Used by the content script on
// known job sites and injected on demand (popup) into any other page.
(() => {
  const text = (el) => (el?.textContent || "").replace(/\s+/g, " ").trim();

  /** "Amazon Web Services (AWS)" -> "Amazon Web Services"; "Careers at Acme" -> "Acme". */
  function clean(name) {
    if (!name) return "";
    let s = String(name).replace(/\s+/g, " ").trim();
    s = s.replace(/\s*\([^)]*\)\s*$/, "");                 // trailing "(AWS)"
    s = s.replace(/^(careers|jobs|work)\s+(at|@)\s+/i, ""); // "Careers at X"
    s = s.replace(/\s*[|·•–—-]\s*(careers|jobs).*$/i, "");  // "X | Careers", "X - Jobs"
    s = s.replace(/\s+(careers|jobs|job board|careers page|hiring)$/i, ""); // "X Careers"
    return s.trim();
  }

  function firstText(selectors, root = document) {
    for (const sel of selectors) {
      const el = root.querySelector(sel);
      const t = text(el);
      if (t) return { name: t, el };
    }
    return null;
  }

  /** schema.org JobPosting -> hiringOrganization.name (many ATS pages embed this). */
  function fromJsonLd() {
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      let data;
      try { data = JSON.parse(s.textContent); } catch { continue; }
      const items = [];
      const walk = (x) => {
        if (!x || typeof x !== "object") return;
        if (Array.isArray(x)) return x.forEach(walk);
        items.push(x);
        if (x["@graph"]) walk(x["@graph"]);
      };
      walk(data);
      for (const it of items) {
        const type = [].concat(it["@type"] || []);
        if (!type.includes("JobPosting")) continue;
        const org = it.hiringOrganization;
        const name = typeof org === "string" ? org : org?.name;
        if (name) return { name: String(name), el: null, source: "jsonld" };
      }
    }
    return null;
  }

  const meta = (p) => document.querySelector(`meta[property="${p}"], meta[name="${p}"]`)?.content?.trim() || "";

  // ---------------- site adapters ----------------

  const LINKEDIN_DETAIL = [
    // signed-in job view / search detail pane (several generations of class names)
    ".job-details-jobs-unified-top-card__company-name a",
    ".job-details-jobs-unified-top-card__company-name",
    ".jobs-unified-top-card__company-name a",
    ".jobs-unified-top-card__company-name",
    ".jobs-details-top-card__company-url",
    // public (signed-out) job view and search detail pane
    ".topcard__org-name-link",
    ".top-card-layout__card .topcard__flavor a",
  ];

  const LINKEDIN_CARD = {
    // card container -> company element inside it
    cards: [
      "li[data-occludable-job-id]",
      ".job-card-container",
      ".jobs-search-results__list-item",
      ".base-search-card",
      ".job-search-card",
    ],
    company: [
      ".artdeco-entity-lockup__subtitle",
      ".job-card-container__primary-description",
      ".job-card-container__company-name",
      ".base-search-card__subtitle",
    ],
  };

  // ---- LinkedIn's newer layout (/jobs/search-results/, 2026) ----
  // Class names are generated and change with every LinkedIn release, so this relies on
  // stable markers instead:
  //   job cards:   [componentkey="job-card-component-ref-<jobId>"]
  //   open job:    <a aria-label="Company, Prucel."> wrapping <a href="/company/...">Prucel</a>

  const currentJobId = () => new URLSearchParams(location.search).get("currentJobId")
    || location.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d+)/)?.[1] || null;

  function linkedinNewDetail() {
    const labelled = [...document.querySelectorAll('a[aria-label^="Company, "]')];
    if (!labelled.length) return null;
    const id = currentJobId();
    const a = (id && labelled.find((x) => (x.getAttribute("componentkey") || "").endsWith(`-${id}`))) || labelled[0];
    const name = a.getAttribute("aria-label").replace(/^Company,\s*/, "").replace(/\.\s*$/, "").trim();
    if (!name) return null;
    // Put the badge after the visible name: the inner link (or text block) whose text is the name.
    const el = [...a.querySelectorAll('a[href*="/company/"], p, span')].find((x) => text(x) === name) || a;
    return { name, el, source: "linkedin-aria" };
  }

  // Lines that are never the company on a job card.
  const NOISE = /\bago$|applicant|alumni|connection|easy apply|promoted|viewed|actively|reposted|benefit|school|^\$|\$\d|\((remote|on-site|hybrid)\)|^(remote|on-site|hybrid)$|^united states|,\s*[A-Z]{2}\b/i;

  let cardLineClass = null; // learned: className of the company line in job cards

  function linkedinNewCards() {
    const byKey = new Map();
    for (const el of document.querySelectorAll('[componentkey^="job-card-component-ref-"]')) {
      const key = el.getAttribute("componentkey");
      const prev = byKey.get(key);
      // The same key sits on two nested elements; keep the inner one (role=button).
      if (!prev || prev.contains(el)) byKey.set(key, el);
    }
    if (!byKey.size) return null;
    const cards = [...byKey.values()];
    const lines = (card) => [...card.querySelectorAll("p")].filter((p) => text(p) && !p.querySelector("p"));

    // Learn which line is the company from the open job: its card has a line with that exact name.
    const detail = linkedinNewDetail();
    if (detail) {
      const id = currentJobId();
      const own = id && byKey.get(`job-card-component-ref-${id}`);
      for (const card of own ? [own, ...cards] : cards) {
        const p = lines(card).find((x) => text(x) === detail.name);
        if (p) { cardLineClass = p.className; break; }
      }
    }

    const out = [];
    for (const card of cards) {
      const ls = lines(card);
      let el = cardLineClass ? ls.find((p) => p.className === cardLineClass) : null;
      if (!el) {
        // Fallback: drop obvious non-company lines; the first remaining is the title.
        const rest = ls.filter((p) => !NOISE.test(text(p)));
        el = rest.length >= 2 ? rest[1] : null;
      }
      if (el) out.push({ card, el, name: clean(text(el)) });
    }
    return out;
  }

  function linkedinDetail() {
    const fresh = linkedinNewDetail();
    if (fresh) return fresh;
    const hit = firstText(LINKEDIN_DETAIL);
    if (hit) return { ...hit, source: "linkedin" };
    // Fallback: a /company/ link inside anything that looks like the job's top card.
    const top = document.querySelector('[class*="top-card"], [class*="job-details"], .jobs-search__job-details');
    const link = top?.querySelector('a[href*="/company/"]');
    if (text(link)) return { name: text(link), el: link, source: "linkedin-link" };
    const ld = fromJsonLd();
    if (ld) return ld;
    // Job view title: "Software Engineer | Stripe | LinkedIn"
    if (/\/jobs\/view\//.test(location.pathname)) {
      const parts = document.title.split(" | ");
      if (parts.length >= 3 && parts.at(-1).trim() === "LinkedIn") return { name: parts.at(-2), el: null, source: "title" };
    }
    return null;
  }

  function linkedinCards() {
    const fresh = linkedinNewCards();
    if (fresh) return fresh;
    const out = [];
    const seen = new Set();
    for (const sel of LINKEDIN_CARD.cards) {
      for (const card of document.querySelectorAll(sel)) {
        if (seen.has(card) || [...seen].some((s) => s.contains(card) || card.contains(s))) continue;
        const hit = firstText(LINKEDIN_CARD.company, card);
        if (!hit) continue;
        seen.add(card);
        out.push({ card, el: hit.el, name: clean(hit.name) });
      }
    }
    return out;
  }

  function indeedDetail() {
    return firstText([
      '[data-testid="inlineHeader-companyName"] a',
      '[data-testid="inlineHeader-companyName"]',
      '[data-company-name="true"]',
      ".jobsearch-CompanyInfoContainer a",
      ".jobsearch-InlineCompanyRating div:first-child",
    ]) || fromJsonLd();
  }

  function indeedCards() {
    return [...document.querySelectorAll(".job_seen_beacon, .result, [data-testid='slider_item']")]
      .map((card) => {
        const el = card.querySelector('[data-testid="company-name"], .companyName');
        return el && text(el) ? { card, el, name: clean(text(el)) } : null;
      })
      .filter(Boolean);
  }

  function greenhouse() {
    const ld = fromJsonLd();
    if (ld) return ld;
    // "Job Application for Software Engineer at Acme"
    const m = document.title.match(/\bat\s+(.+?)\s*$/);
    if (m) return { name: m[1], el: null, source: "title" };
    const logo = document.querySelector(".company-name, #header .company-name, img[alt$='logo']");
    if (logo) return { name: text(logo) || logo.getAttribute("alt").replace(/\s*logo$/i, ""), el: null, source: "greenhouse" };
    return null;
  }

  function lever() {
    const ld = fromJsonLd();
    if (ld) return ld;
    // "Acme - Software Engineer"
    const parts = document.title.split(" - ");
    if (parts.length >= 2) return { name: parts[0], el: null, source: "title" };
    const logo = document.querySelector(".main-header-logo img");
    if (logo?.alt) return { name: logo.alt.replace(/\s*logo$/i, ""), el: null, source: "lever" };
    return null;
  }

  function workday() {
    const ld = fromJsonLd();
    if (ld) return ld;
    // nvidia.wd5.myworkdayjobs.com -> "nvidia"
    const sub = location.hostname.split(".")[0];
    return sub ? { name: sub, el: null, source: "subdomain" } : null;
  }

  function generic() {
    const ld = fromJsonLd();
    if (ld) return ld;
    const site = meta("og:site_name") || meta("application-name");
    if (site) return { name: site, el: null, source: "og:site_name" };
    // careers.acme.com / acme.com/careers -> "acme"
    const labels = location.hostname.replace(/^www\./, "").split(".");
    const skip = new Set(["careers", "jobs", "apply", "boards", "job-boards", "recruiting", "talent", "work"]);
    const label = labels.slice(0, -1).reverse().find((l) => !skip.has(l) && l.length > 1) || labels[0];
    return label ? { name: label, el: null, source: "domain" } : null;
  }

  const ADAPTERS = [
    { test: (h) => /(^|\.)linkedin\.com$/.test(h), id: "linkedin", detail: linkedinDetail, cards: linkedinCards },
    { test: (h) => /(^|\.)indeed\.com$/.test(h), id: "indeed", detail: indeedDetail, cards: indeedCards },
    { test: (h) => /greenhouse\.io$/.test(h), id: "greenhouse", detail: greenhouse },
    { test: (h) => /^jobs\.lever\.co$/.test(h), id: "lever", detail: lever },
    { test: (h) => /myworkdayjobs\.com$/.test(h), id: "workday", detail: workday },
    { test: (h) => /^jobs\.ashbyhq\.com$/.test(h), id: "ashby", detail: generic },
  ];

  function adapter() {
    return ADAPTERS.find((a) => a.test(location.hostname)) || { id: "generic", detail: generic };
  }

  /** The company of the job currently shown: {name, el, source, site} or null. */
  function company() {
    const a = adapter();
    const hit = a.detail();
    if (!hit?.name) return null;
    const name = clean(hit.name);
    return name ? { ...hit, name, site: a.id } : null;
  }

  /** Job cards in a results list: [{card, el, name}] (LinkedIn, Indeed). */
  function cards() {
    const a = adapter();
    return a.cards ? a.cards() : [];
  }

  globalThis.H1BExtract = { company, cards, clean, adapter };
})();
