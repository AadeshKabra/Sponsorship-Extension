// Popup UI. Talks to the background service worker; when opened as a plain
// web page (no extension APIs) it runs the lookup service in the page instead,
// so the UI can be previewed and tested without installing the extension.

const { CSS, render, h } = globalThis.H1BCard;
document.head.append(Object.assign(document.createElement("style"), { textContent: CSS }));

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
      parentsUrl: new URL("../data/parents.json.gz", import.meta.url).href,
      getPicks: async () => JSON.parse(localStorage.getItem("picks") || "{}"),
      setPicks: async (p) => localStorage.setItem("picks", JSON.stringify(p)),
    });
  }
  return localService.handle(msg);
}

const $result = document.getElementById("result");
const $q = document.getElementById("q");
const $detected = document.getElementById("detected");

let current = null;
let seq = 0;

async function run(msg) {
  const my = ++seq;
  if (!current) $result.replaceChildren(h("p", { class: "muted" }, "Loading H-1B data…"));
  try {
    const r = await send(msg);
    if (my !== seq) return; // a newer search started
    current = r;
    const cov = r.meta?.years?.length ? `FY${r.meta.years[0]}–FY${r.meta.years.at(-1)} data` : "";
    document.getElementById("coverage").textContent = cov;
    $result.replaceChildren(...render(r, {
      onPick: (keys) => run({ type: "pick", query: r.query, keys }),
      onUnpick: () => run({ type: "unpick", query: r.query }),
    }));
  } catch (e) {
    if (my === seq) $result.replaceChildren(h("p", { class: "error" }, `Something went wrong: ${e.message}`));
  }
}

function lookup(name) {
  name = name.trim();
  if (!name) { current = null; $result.replaceChildren(); return; }
  run({ type: "lookup", name });
}

/** Company on the active tab: ask our content script, else inject the extractor (activeTab). */
async function detectCompany() {
  if (!isExtension) return null;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return null;
  try {
    const r = await chrome.tabs.sendMessage(tab.id, { type: "h1b:getCompany" });
    if (r?.name) return r.name;
  } catch { /* no content script on this site */ }
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content/extract.js"] });
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => globalThis.H1BExtract?.company()?.name || null,
    });
    return res?.result || null;
  } catch {
    return null; // chrome:// pages, the Web Store, etc.
  }
}

// --- wiring ---
let timer;
$q.addEventListener("input", () => {
  $detected.hidden = true;
  clearTimeout(timer);
  timer = setTimeout(() => lookup($q.value), 250);
});
document.getElementById("search-form").addEventListener("submit", (e) => {
  e.preventDefault();
  clearTimeout(timer);
  lookup($q.value);
});

// Dev convenience: popup.html?q=Stripe runs a search on open.
const initial = new URLSearchParams(location.search).get("q");
if (initial) {
  $q.value = initial;
  lookup(initial);
} else {
  detectCompany().then((name) => {
    if (!name || $q.value) return;
    $q.value = name;
    $q.select();
    $detected.textContent = "Detected on this page. Type to search another company.";
    $detected.hidden = false;
    lookup(name);
  });
}
