// Lookup service shared by the background service worker (in Chrome) and the
// popup's standalone dev mode (opened as a plain web page for testing).
//
// Messages:
//   {type: "lookup", name}           -> match + summary
//   {type: "lookupMany", names}      -> compact verdicts for page badges
//   {type: "suggest", name}          -> candidate list for the picker
//   {type: "pick", query, keys}      -> remember the user's choice, then lookup
//   {type: "unpick", query}          -> forget it, then lookup
//   {type: "info"}                   -> index metadata

import { Matcher } from "./matcher.js";
import { normalize } from "./normalize.js";
import { summarize } from "./verdict.js";

export async function loadGzipJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: HTTP ${res.status}`);
  const text = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).text();
  return JSON.parse(text);
}

/**
 * @param {{indexUrl?: string, aliasesUrl?: string, parentsUrl?: string,
 *          loadIndex?: () => Promise<object>, loadAliases?: () => Promise<object>,
 *          loadParents?: () => Promise<object>,
 *          getPicks: () => Promise<object>, setPicks: (p: object) => Promise<void>}} env
 */
export function createService(env) {
  let ready = null;

  function init() {
    ready ??= (async () => {
      const t0 = Date.now();
      const [index, aliases, parents] = await Promise.all([
        env.loadIndex ? env.loadIndex() : loadGzipJson(env.indexUrl),
        env.loadAliases ? env.loadAliases() : fetch(env.aliasesUrl).then((r) => r.json()),
        // Optional: without the parents table, lookups work as before.
        (env.loadParents ? env.loadParents() : env.parentsUrl ? loadGzipJson(env.parentsUrl) : Promise.resolve({}))
          .catch(() => ({})),
      ]);
      const matcher = new Matcher(index, aliases, parents);
      const meta = {
        years: index.years,
        partial: index.partial || [],
        generated: index.generated,
        employers: index.employers.length,
        loadMs: Date.now() - t0,
      };
      return { matcher, meta };
    })();
    ready.catch(() => { ready = null; });
    return ready;
  }

  const slim = (e) => ({ k: e.k, n: e.n, d: e.d, l: e.l?.slice(0, 1), volume: e.volume });

  async function lookup(name) {
    const { matcher, meta } = await init();
    const picks = await env.getPicks();
    const r = matcher.match(name, picks);
    return {
      ...r,
      candidates: r.candidates.map(slim),
      summary: r.matches.length ? summarize(r.matches, meta) : null,
      meta,
    };
  }

  function compact(r) {
    if (r.summary) {
      const v = r.summary.verdict;
      return { level: v.level, label: v.label, detail: v.detail, names: r.matches.map((m) => m.n), status: r.status,
               via: r.via ? { parent: r.via.path.at(-1), path: r.via.path } : null };
    }
    return r.candidates.length
      ? { level: "ambiguous", label: "Check the company", detail: "Several USCIS employers could match", names: [], status: r.status }
      : { level: "none", label: "No H-1B record found", detail: "", names: [], status: r.status };
  }

  async function handle(msg) {
    switch (msg?.type) {
      case "lookup":
        return lookup(msg.name);
      case "lookupMany": {
        // Compact results for badges: {name: {level, label, detail, names, status, via}}
        const out = {};
        for (const name of new Set(msg.names || [])) out[name] = compact(await lookup(name));
        return out;
      }
      case "suggest": {
        const { matcher } = await init();
        return matcher.suggest(msg.name).map(slim);
      }
      case "pick": {
        const picks = await env.getPicks();
        const q = normalize(msg.query);
        if (q && msg.keys?.length) picks[q] = msg.keys;
        await env.setPicks(picks);
        return lookup(msg.query);
      }
      case "unpick": {
        const picks = await env.getPicks();
        delete picks[normalize(msg.query)];
        await env.setPicks(picks);
        return lookup(msg.query);
      }
      case "info":
        return (await init()).meta;
      default:
        throw new Error(`Unknown message type: ${msg?.type}`);
    }
  }

  return { handle, init };
}
