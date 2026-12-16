// Popup UI. Talks to the background service worker; when opened as a plain
// web page (no extension APIs) it runs the lookup service in the page instead,
// so the UI can be previewed and tested without installing the extension.

const isExtension = typeof chrome !== "undefined" && !!chrome.runtime?.id;
let localService = null;

async function send(msg) {
  if (isExtension) {
    const res = await chrome.runtime.sendMessage(msg);
    if (!res?.ok) throw new Error(res?.error || "No response from background");
    return res.result;
  }
  if (!localService) {
    const { createService } = await import("../lib/service.js");
    localService = createService({
      indexUrl: new URL("../data/h1b-index.json.gz", import.meta.url).href,
      aliasesUrl: new URL("../data/aliases.json", import.meta.url).href,
      getPicks: async () => JSON.parse(localStorage.getItem("picks") || "{}"),
      setPicks: async (p) => localStorage.setItem("picks", JSON.stringify(p)),
    });
  }
  return localService.handle(msg);
}

// --- tiny DOM helper: h("div", {class: "x"}, "text", child) ---
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const fmt = (n) => Number(n).toLocaleString();
const $result = document.getElementById("result");
const $q = document.getElementById("q");

const VIA = {
  picked: "your choice",
  alias: "built-in brand list",
  exact: "exact legal-name match",
  likely: "closest match. Check the name",
};

let current = null; // last lookup result
let seq = 0;

async function run(msg) {
  const my = ++seq;
  if (!current) $result.replaceChildren(h("p", { class: "muted" }, "Loading H-1B data…"));
  try {
    const r = await send(msg);
    if (my !== seq) return; // a newer search started
    current = r;
    render(r);
  } catch (e) {
    if (my === seq) $result.replaceChildren(h("p", { class: "error" }, `Something went wrong: ${e.message}`));
  }
}

function lookup(name) {
  name = name.trim();
  if (!name) { current = null; $result.replaceChildren(); return; }
  run({ type: "lookup", name });
}

function render(r) {
  const cov = r.meta?.years?.length ? `FY${r.meta.years[0]}–FY${r.meta.years.at(-1)} data` : "";
  document.getElementById("coverage").textContent = cov;

  if (r.status === "none" && !r.candidates.length) {
    $result.replaceChildren(
      verdictBox({ level: "none", label: "No H-1B record found", detail: `Nothing matches “${r.query}”.` }),
      h("p", { class: "note" },
        "USCIS lists the company's legal name, which can differ from its brand. ",
        "Try the legal name (often in the website footer or job posting), or the parent company."),
    );
    return;
  }

  if (!r.matches.length) {
    // ambiguous: ask the user to choose
    $result.replaceChildren(
      h("p", {}, h("strong", {}, `Which “${r.query}” did you mean?`)),
      h("p", { class: "note" }, "Your choice is remembered for this name."),
      candidateList(r.candidates, r.query, []),
    );
    return;
  }

  const s = r.summary;
  const names = r.matches.map((m) => m.n);
  const nodes = [
    verdictBox(s.verdict),
    h("div", { class: "matched" },
      h("div", { class: "names" }, names.length > 3 ? `${names.slice(0, 3).join(" · ")} + ${names.length - 3} more` : names.join(" · ")),
      h("div", { class: "via" },
        `Matched by ${VIA[r.status] || r.status}`,
        r.status === "picked" ? [" · ", h("button", { class: "link", onclick: () => run({ type: "unpick", query: r.query }) }, "undo")] : null),
    ),
    yearTable(s.years),
  ];
  if (s.years.some((y) => y.partial)) {
    nodes.push(h("p", { class: "note" }, "Italic years are partial: USCIS's file stops partway through that fiscal year."));
  }
  if (s.locations.length) {
    nodes.push(h("h2", {}, "Filed from"),
      h("ul", { class: "locs" }, s.locations.map(([loc, n]) => h("li", {}, `${loc} `, h("span", { class: "muted" }, `(${fmt(n)} approvals)`)))));
  }
  if (r.candidates.length) {
    const keys = r.matches.map((m) => m.k);
    nodes.push(h("details", {},
      h("summary", {}, "Not this company? / Add a related company"),
      candidateList(r.candidates, r.query, keys)));
  }
  $result.replaceChildren(...nodes);
}

function verdictBox(v) {
  return h("div", { class: `verdict ${v.level}` },
    h("div", { class: "label" }, v.label),
    v.detail ? h("div", {}, v.detail) : null);
}

function yearTable(years) {
  return h("table", {},
    h("thead", {}, h("tr", {}, h("th", {}, "Fiscal year"), h("th", {}, "New hires"), h("th", {}, "Continuing"))),
    h("tbody", {}, [...years].reverse().map((y) =>
      h("tr", { class: y.partial ? "partial" : null },
        h("td", {}, `FY${y.year}${y.partial ? "*" : ""}`),
        h("td", {}, fmt(y.initialApproved), y.initialDenied ? h("span", { class: "den" }, ` / ${fmt(y.initialDenied)} denied`) : null),
        h("td", {}, fmt(y.continuingApproved), y.continuingDenied ? h("span", { class: "den" }, ` / ${fmt(y.continuingDenied)} denied`) : null),
      ))),
  );
}

function candidateList(cands, query, currentKeys) {
  return h("ul", { class: "cands" }, cands.map((c) => {
    const loc = c.l?.[0] ? `${c.l[0][0]}, ${c.l[0][1]}` : "";
    const sub = [loc, `${fmt(c.volume)} approvals, all years`, c.d?.length ? `DBA ${c.d.join(", ")}` : ""].filter(Boolean).join(" · ");
    return h("li", {},
      h("div", { class: "info" }, h("div", { class: "name" }, c.n), h("div", { class: "sub" }, sub)),
      h("div", { class: "btns" },
        h("button", { onclick: () => run({ type: "pick", query, keys: [c.k] }), title: "Use only this employer" }, "Use"),
        currentKeys.length ? h("button", {
          onclick: () => run({ type: "pick", query, keys: [...currentKeys, c.k] }),
          title: "Count this employer together with the current match",
        }, "+ Add") : null,
      ));
  }));
}

// --- wiring ---
let timer;
$q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => lookup($q.value), 250); });
document.getElementById("search-form").addEventListener("submit", (e) => { e.preventDefault(); clearTimeout(timer); lookup($q.value); });

// Dev convenience: popup.html?q=Stripe runs a search on open.
const initial = new URLSearchParams(location.search).get("q");
if (initial) { $q.value = initial; lookup(initial); }
