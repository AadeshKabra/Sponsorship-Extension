// Result card shared by the popup and the in-page panel on job sites.
// Classic script (content scripts can't be ES modules): defines globalThis.H1BCard.
(() => {
  const CSS = `
.h1b-root {
  --fg: #1d2330; --muted: #667085; --line: #e4e7ec; --bg: #ffffff; --soft: #f6f7f9; --accent: #2759d4;
  --strong-bg: #e7f6ec; --strong-fg: #13703a;
  --some-bg: #fff6e0;   --some-fg: #8a5a00;
  --old-bg: #f1f2f4;    --old-fg: #4a5160;
  --none-bg: #fdecec;   --none-fg: #a12a2a;
  --amb-bg: #e9efff;    --amb-fg: #2342a0;
  color: var(--fg); background: var(--bg);
  font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
  text-align: left;
}
@media (prefers-color-scheme: dark) {
  .h1b-root {
    --fg: #e6e8ee; --muted: #9aa3b2; --line: #2e3442; --bg: #171a21; --soft: #20242d; --accent: #7aa2ff;
    --strong-bg: #143a25; --strong-fg: #8fe0ad;
    --some-bg: #3a2f12;   --some-fg: #f3cf7a;
    --old-bg: #272b35;    --old-fg: #c3c9d4;
    --none-bg: #3d1c1c;   --none-fg: #f2a3a3;
    --amb-bg: #1d2a4d;    --amb-fg: #a9c1ff;
  }
}
.h1b-root * { box-sizing: border-box; }
.h1b-root .muted { color: var(--muted); font-size: 11.5px; }
.h1b-root .verdict { border-radius: 10px; padding: 10px 12px; margin-bottom: 10px; }
.h1b-root .verdict .label { font-weight: 650; font-size: 14px; }
.h1b-root .verdict.strong { background: var(--strong-bg); color: var(--strong-fg); }
.h1b-root .verdict.some   { background: var(--some-bg);   color: var(--some-fg); }
.h1b-root .verdict.old    { background: var(--old-bg);    color: var(--old-fg); }
.h1b-root .verdict.none   { background: var(--none-bg);   color: var(--none-fg); }
.h1b-root .matched { margin-bottom: 8px; }
.h1b-root .matched .names { font-weight: 600; }
.h1b-root .via { color: var(--muted); font-size: 11.5px; }
.h1b-root table { width: 100%; border-collapse: collapse; margin: 6px 0 8px; font-variant-numeric: tabular-nums; }
.h1b-root th, .h1b-root td { padding: 3px 4px; text-align: right; border-bottom: 1px solid var(--line); }
.h1b-root th:first-child, .h1b-root td:first-child { text-align: left; }
.h1b-root th { font-weight: 600; color: var(--muted); font-size: 11.5px; }
.h1b-root td .den { color: var(--muted); }
.h1b-root tr.partial td { color: var(--muted); font-style: italic; }
.h1b-root h2 { font-size: 12px; margin: 10px 0 4px; color: var(--muted); font-weight: 600; text-transform: uppercase; letter-spacing: .03em; }
.h1b-root ul.locs { margin: 0; padding-left: 16px; }
.h1b-root .cands { list-style: none; margin: 0; padding: 0; }
.h1b-root .cands li { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 0; border-bottom: 1px solid var(--line); }
.h1b-root .cands .info { min-width: 0; }
.h1b-root .cands .name { font-weight: 550; overflow-wrap: anywhere; }
.h1b-root .cands .sub { color: var(--muted); font-size: 11.5px; }
.h1b-root .cands .btns { display: flex; gap: 4px; flex: none; }
.h1b-root button { font: inherit; font-size: 12px; padding: 3px 8px; border-radius: 6px; border: 1px solid var(--line); background: var(--soft); color: var(--fg); cursor: pointer; }
.h1b-root button:hover { border-color: var(--accent); }
.h1b-root a { color: var(--accent); }
.h1b-root button.link { border: none; background: none; color: var(--accent); padding: 0; }
.h1b-root details { margin-top: 8px; }
.h1b-root summary { cursor: pointer; color: var(--accent); font-size: 12px; }
.h1b-root .note { font-size: 11.5px; color: var(--muted); margin: 4px 0; }
.h1b-root .error { color: var(--none-fg); }
.h1b-root p { margin: 0 0 6px; }
`;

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
  const approvals = (n) => `${fmt(n)} approval${Number(n) === 1 ? "" : "s"}`;

  const VIA = {
    picked: "your choice",
    alias: "built-in brand list",
    exact: "exact legal-name match",
    likely: "closest match. Check the name",
  };

  /**
   * Render a lookup result (from the background "lookup" message).
   * @param {object} r
   * @param {{onPick: (keys: string[]) => void, onUnpick: () => void}} actions
   * @returns {Node[]}
   */
  function render(r, actions) {
    if (r.status === "none" && !r.candidates.length) {
      return [
        verdictBox({ level: "none", label: "No H-1B record found", detail: `Nothing matches “${r.query}”.` }),
        h("p", { class: "note" },
          "USCIS lists the company's legal name, which can differ from its brand. ",
          "Try the legal name (often in the website footer or job posting), or the parent company."),
      ];
    }

    if (!r.matches.length) {
      return [
        h("p", {}, h("strong", {}, `Which “${r.query}” did you mean?`)),
        h("p", { class: "note" }, "Your choice is remembered for this name."),
        candidateList(r.candidates, [], actions),
      ];
    }

    const s = r.summary;
    const names = r.matches.map((m) => m.n);
    const nodes = [
      verdictBox(s.verdict),
      h("div", { class: "matched" },
        h("div", { class: "names" }, names.length > 3 ? `${names.slice(0, 3).join(" · ")} + ${names.length - 3} more` : names.join(" · ")),
        h("div", { class: "via" },
          r.via
            ? [`Matched via parent company: ${r.via.path.join(" → ")} · source: `,
               h("a", { href: r.via.url, target: "_blank", rel: "noopener noreferrer" }, "Wikidata")]
            : `Matched by ${VIA[r.status] || r.status}`,
          r.status === "picked" ? [" · ", h("button", { class: "link", onclick: () => actions.onUnpick() }, "undo")] : null),
      ),
      r.via
        ? h("p", { class: "note" }, `These are ${r.via.path.at(-1)}'s petitions. Jobs at ${r.via.path[0]} may be filed under this parent, or under another entity. If you know the right one, use “Not this company?” below.`)
        : null,
      yearTable(s.years),
    ];
    if (s.years.some((y) => y.partial)) {
      nodes.push(h("p", { class: "note" }, "Italic years are partial: USCIS's file stops partway through that fiscal year."));
    }
    if (s.locations.length) {
      nodes.push(h("h2", {}, "Filed from"),
        h("ul", { class: "locs" }, s.locations.map(([loc, n]) => h("li", {}, `${loc} `, h("span", { class: "muted" }, `(${approvals(n)})`)))));
    }
    if (r.candidates.length) {
      nodes.push(h("details", {},
        h("summary", {}, "Not this company? / Add a related company"),
        candidateList(r.candidates, r.matches.map((m) => m.k), actions)));
    }
    return nodes.filter(Boolean);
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

  function candidateList(cands, currentKeys, actions) {
    return h("ul", { class: "cands" }, cands.map((c) => {
      const loc = c.l?.[0] ? `${c.l[0][0]}, ${c.l[0][1]}` : "";
      const sub = [loc, `${approvals(c.volume)}, all years`, c.d?.length ? `DBA ${c.d.join(", ")}` : ""].filter(Boolean).join(" · ");
      return h("li", {},
        h("div", { class: "info" }, h("div", { class: "name" }, c.n), h("div", { class: "sub" }, sub)),
        h("div", { class: "btns" },
          h("button", { onclick: () => actions.onPick([c.k]), title: "Use only this employer" }, "Use"),
          currentKeys.length ? h("button", {
            onclick: () => actions.onPick([...currentKeys, c.k]),
            title: "Count this employer together with the current match",
          }, "+ Add") : null,
        ));
    }));
  }

  globalThis.H1BCard = { CSS, render, h };
})();
