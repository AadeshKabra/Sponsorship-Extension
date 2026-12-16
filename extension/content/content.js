// Content script for job sites: badges next to company names, and a panel with
// the full result. Depends on ui/card.js (H1BCard) and content/extract.js (H1BExtract),
// loaded before this file.
(() => {
  if (globalThis.__h1bContentLoaded) return;
  globalThis.__h1bContentLoaded = true;

  const { CSS, render, h } = globalThis.H1BCard;
  const X = globalThis.H1BExtract;
  const HOST_ATTR = "data-h1b-host";

  // ---------- messaging ----------
  let dead = false;
  async function send(msg) {
    if (dead) throw new Error("extension reloaded");
    try {
      const res = await chrome.runtime.sendMessage(msg);
      if (!res?.ok) throw new Error(res?.error || "no response");
      return res.result;
    } catch (e) {
      if (/context invalidated|Receiving end does not exist/i.test(String(e?.message))) {
        dead = true; // extension was reloaded or removed: stop quietly
        observer.disconnect();
      }
      throw e;
    }
  }

  const verdictCache = new Map(); // name -> compact verdict
  async function verdicts(names) {
    const missing = [...new Set(names)].filter((n) => !verdictCache.has(n));
    if (missing.length) {
      const res = await send({ type: "lookupMany", names: missing });
      for (const [n, v] of Object.entries(res)) verdictCache.set(n, v);
    }
    return Object.fromEntries(names.map((n) => [n, verdictCache.get(n)]));
  }

  function updateBadges(name, v) {
    for (const host of document.querySelectorAll(`[${HOST_ATTR}="badge"]`)) {
      if (host.dataset.name === name) setBadge(host, v);
    }
  }

  // ---------- badge ----------
  const BADGE_CSS = `
    :host { all: initial; display: inline-block; vertical-align: middle; }
    button {
      /* The gap from the name lives here: the page's own CSS can override margins on :host. */
      all: unset; margin-left: 10px; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;
      font: 600 11px/1 system-ui, -apple-system, "Segoe UI", sans-serif;
      padding: 3px 7px; border-radius: 999px; white-space: nowrap;
      border: 1px solid transparent;
    }
    button:focus-visible { outline: 2px solid #2759d4; outline-offset: 1px; }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
    .strong    { background: #e7f6ec; color: #13703a; border-color: #b9e3c7; }
    .some      { background: #fff6e0; color: #8a5a00; border-color: #f0d9a0; }
    .old       { background: #f1f2f4; color: #4a5160; border-color: #d9dce2; }
    .none      { background: #fdecec; color: #a12a2a; border-color: #f2c4c4; }
    .ambiguous { background: #e9efff; color: #2342a0; border-color: #c4d2fb; }
    .loading   { background: #f1f2f4; color: #667085; }
  `;
  const SHORT = {
    strong: "H-1B: sponsors",
    some: "H-1B: some",
    old: "H-1B: not recent",
    none: "H-1B: no record",
    ambiguous: "H-1B: check",
    loading: "H-1B…",
  };

  function makeBadge(name) {
    const host = document.createElement("span");
    host.setAttribute(HOST_ATTR, "badge");
    const root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = BADGE_CSS;
    const btn = document.createElement("button");
    btn.className = "loading";
    btn.append(Object.assign(document.createElement("span"), { className: "dot" }), SHORT.loading);
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation(); // don't open the job card underneath
      openPanel(host.dataset.name);
    });
    root.append(style, btn);
    host.dataset.name = name;
    host._btn = btn;
    return host;
  }

  function setBadge(host, v) {
    if (!v) return;
    const btn = host._btn;
    btn.className = v.level;
    const parent = v.via?.parent;
    const short = parent && parent.length > 18 ? `${parent.slice(0, 17)}…` : parent;
    btn.lastChild.textContent = (SHORT[v.level] || "H-1B") + (short ? ` · ${short}` : "");
    btn.title = [
      v.label, v.detail,
      v.via ? `Via parent company: ${v.via.path.join(" → ")} (Wikidata)` : "",
      v.names?.length ? `USCIS: ${v.names.join(", ")}` : "",
    ].filter(Boolean).join("\n") + "\nClick for details";
  }

  // ---------- panel ----------
  let panelHost = null;
  function ensurePanel() {
    if (panelHost?.isConnected) return panelHost;
    panelHost = document.createElement("div");
    panelHost.setAttribute(HOST_ATTR, "panel");
    const root = panelHost.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = CSS + `
      :host { all: initial; position: fixed; z-index: 2147483646; top: 72px; right: 16px; }
      .panel {
        width: 380px; max-height: calc(100vh - 96px); overflow: auto;
        border-radius: 12px; padding: 12px 14px 10px;
        box-shadow: 0 10px 30px rgba(0,0,0,.25), 0 0 0 1px rgba(0,0,0,.08);
      }
      .bar { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; margin-bottom: 8px; }
      .bar .title { font-weight: 650; font-size: 14px; overflow-wrap: anywhere; }
      .close { border: none !important; background: none !important; font-size: 18px !important; line-height: 1; padding: 0 2px !important; }
      .foot { margin-top: 8px; padding-top: 6px; border-top: 1px solid var(--line); }
    `;
    const panel = h("div", { class: "panel h1b-root" });
    root.append(style, panel);
    panelHost._panel = panel;
    document.documentElement.append(panelHost);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePanel(); });
    return panelHost;
  }
  function closePanel() { panelHost?.remove(); panelHost = null; }

  async function openPanel(name, msg = { type: "lookup", name }) {
    const panel = ensurePanel()._panel;
    const header = h("div", { class: "bar" },
      h("div", { class: "title" }, `H-1B record: ${name}`),
      h("button", { class: "close", title: "Close (Esc)", onclick: closePanel }, "×"));
    const foot = h("div", { class: "foot muted" }, "Unofficial. Data: USCIS H-1B Employer Data Hub. Counts are workers, not job openings.");
    panel.replaceChildren(header, h("p", { class: "muted" }, "Loading…"));
    try {
      const r = await send(msg);
      const actions = {
        onPick: (keys) => refreshAfterChoice(name, { type: "pick", query: name, keys }),
        onUnpick: () => refreshAfterChoice(name, { type: "unpick", query: name }),
      };
      panel.replaceChildren(header, ...render(r, actions), foot);
    } catch (e) {
      panel.replaceChildren(header, h("p", { class: "error" }, `Couldn't look this up: ${e.message}`), foot);
    }
  }

  async function refreshAfterChoice(name, msg) {
    await openPanel(name, msg);
    verdictCache.delete(name);
    updateBadges(name, (await verdicts([name]))[name]);
  }

  // ---------- scanning ----------
  // company-name element -> badge host
  const badges = new WeakMap();

  function placeBadge(nameEl, name) {
    let host = badges.get(nameEl);
    if (host?.isConnected && host.parentNode === nameEl && host.dataset.name === name) return null; // already right
    host?.remove();
    host = makeBadge(name);
    // Inside the name's element, so it sits on the same line right after the name. The badge
    // lives in a shadow root, so the element's own text (what we read the name from) is unchanged.
    nameEl.append(host);
    badges.set(nameEl, host);
    return host;
  }

  let floating = null;
  function placeFloating(name) {
    if (floating?.isConnected && floating.dataset.name === name) return null;
    floating?.remove();
    floating = makeBadge(name);
    floating.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483645;margin:0;";
    document.documentElement.append(floating);
    return floating;
  }

  async function scan() {
    if (dead) return;
    const fresh = []; // [host, name]

    for (const c of X.cards()) {
      if (!c.name) continue;
      const host = placeBadge(c.el, c.name);
      if (host) fresh.push([host, c.name]);
    }

    const main = X.company();
    if (main?.name) {
      // Next to the company name when we found its element, otherwise a corner chip.
      const host = main.el ? placeBadge(main.el, main.name) : placeFloating(main.name);
      if (host) fresh.push([host, main.name]);
      if (floating && main.el) { floating.remove(); floating = null; }
    } else if (floating) {
      floating.remove();
      floating = null;
    }

    if (!fresh.length) return;
    try {
      const vs = await verdicts(fresh.map(([, n]) => n));
      for (const [host, n] of fresh) setBadge(host, vs[n]);
    } catch {
      for (const [host] of fresh) host.remove();
    }
  }

  // Throttle, not debounce: LinkedIn mutates the page constantly, so a debounce might never fire.
  let timer = null;
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => { timer = null; scan(); }, 400);
  };
  const ours = (n) => n.nodeType === 1 && n.hasAttribute?.(HOST_ATTR);
  const observer = new MutationObserver((muts) => {
    if (muts.every((m) => [...m.addedNodes, ...m.removedNodes].every(ours))) return;
    schedule();
  });
  observer.observe(document.body, { childList: true, subtree: true });

  // Single-page apps (LinkedIn) change jobs without a page load.
  let lastUrl = location.href;
  setInterval(() => {
    if (location.href !== lastUrl) { lastUrl = location.href; schedule(); }
  }, 800);

  // The popup asks which company this page is about.
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "h1b:getCompany") {
      sendResponse({ name: X.company()?.name || null });
    }
  });

  schedule();
})();
