// Finds the USCIS employer(s) for a company name, entirely locally.
//
// Tiers, in order (the first that hits wins):
//   1. picked  - the user chose an employer for this name before
//   2. alias   - built-in brand list (aliases.json), e.g. META -> META PLATFORMS + FACEBOOK
//   3. exact   - normalized name equals an employer key (or equals it with spaces removed,
//                or equals a DBA name)
//   4. parent  - brand/subsidiary whose parent company files (parents.json.gz, built from
//                Wikidata by pipeline/build_parents.py), e.g. MAILCHIMP -> INTUIT
//   5. fuzzy   - token overlap weighted by rarity, ranked by score then H-1B volume
//
// An exact hit is downgraded to "ambiguous" when a much bigger employer starts with the
// same words (query "Meta" exactly matches a tiny "META" but META PLATFORMS is the one
// people mean).

import { normalize } from "./normalize.js";

const MAX_CANDIDATES = 8;
const COMMON_TOKEN_DF = 4000; // tokens in more employers than this don't generate candidates alone
const DOMINANCE_RATIO = 20; // a prefix-extended employer this many times bigger makes an exact hit ambiguous

/** Approvals (initial + continuing), over all years or only the given ones. */
export function volume(e, years = null) {
  let v = 0;
  for (const [y, c] of Object.entries(e.y)) if (!years || years.has(y)) v += c[0] + c[2];
  return v;
}

/** The last 3 complete fiscal years in the index, the same window the verdict uses. */
function recentWindow(index) {
  const partial = new Set((index.partial || []).map(String));
  return new Set((index.years || []).map(String).filter((y) => !partial.has(y)).slice(-3));
}

export class Matcher {
  /**
   * @param {{employers: object[]}} index  parsed h1b-index.json
   * @param {Record<string,string[]>} aliases  normalized brand -> employer keys
   * @param {Record<string,{k: string[], p: string[], q: string}>} parents  normalized brand ->
   *   parent's employer keys, display path (brand ... parent), Wikidata id
   */
  constructor(index, aliases = {}, parents = {}) {
    this.index = index;
    this.employers = index.employers;
    this.byKey = new Map();
    this.byCompact = new Map();
    this.byDba = new Map();
    this.postings = new Map(); // token -> employer positions
    this.vol = new Float64Array(this.employers.length);
    this.recentVol = new Float64Array(this.employers.length);
    const recentYears = recentWindow(index);

    this.employers.forEach((e, i) => {
      this.byKey.set(e.k, i);
      pushMap(this.byCompact, e.k.replaceAll(" ", ""), i);
      this.vol[i] = volume(e);
      this.recentVol[i] = volume(e, recentYears);
      const toks = new Set(e.k.split(" "));
      for (const d of e.d || []) {
        const dk = normalize(d);
        if (!dk) continue;
        pushMap(this.byDba, dk, i);
        for (const t of dk.split(" ")) toks.add(t);
      }
      for (const t of toks) pushMap(this.postings, t, i);
    });
    this.sortedKeys = [...this.byKey.keys()].sort();
    this.sortedTokens = [...this.postings.keys()].sort();
    this.N = this.employers.length;

    this.aliases = new Map();
    for (const [brand, keys] of Object.entries(aliases)) {
      if (brand.startsWith("_")) continue;
      const idxs = keys.map((k) => this.byKey.get(k)).filter((i) => i !== undefined);
      if (idxs.length) this.aliases.set(normalize(brand), idxs);
    }

    this.parents = new Map();
    for (const [brand, e] of Object.entries(parents)) {
      if (brand.startsWith("_")) continue;
      const idxs = e.k.map((k) => this.byKey.get(k)).filter((i) => i !== undefined);
      if (idxs.length) this.parents.set(brand, { idxs, path: e.p, wikidata: e.q });
    }
  }

  idf(token) {
    const df = this.postings.get(token)?.length || 0;
    return Math.log((this.N + 1) / (df + 1)) + 1;
  }

  /**
   * @param {string} query  company name as shown on a page or typed by the user
   * @param {Record<string,string[]>} picks  normalized query -> employer keys the user chose
   * @returns {{query, normalized, status, matches: object[], candidates: object[]}}
   *   status: picked | alias | exact | parent | likely | ambiguous | none
   *   via (status "parent" only): {path: ["Mailchimp", "Intuit"], url: Wikidata page}
   *   matches: the employer entries to show (several for brands with many entities)
   *   candidates: other plausible employers, for "not this company?"
   */
  match(query, picks = {}) {
    const q = normalize(query);
    const result = { query, normalized: q, status: "none", matches: [], candidates: [] };
    if (!q) return result;

    const picked = picks[q]?.map((k) => this.byKey.get(k)).filter((i) => i !== undefined);
    if (picked?.length) return this.#finish(result, "picked", picked, q);

    const alias = this.aliases.get(q);
    if (alias) return this.#finish(result, "alias", alias, q);

    let exact = [];
    if (this.byKey.has(q)) exact = [this.byKey.get(q)];
    else if (this.byCompact.has(q.replaceAll(" ", ""))) exact = this.byCompact.get(q.replaceAll(" ", ""));
    else if (this.byDba.has(q)) exact = this.byDba.get(q);
    if (exact.length) {
      const bigger = this.#dominatingExtensions(q, exact);
      if (bigger.length) {
        result.status = "ambiguous";
        result.candidates = this.#entries([...bigger, ...exact]).slice(0, MAX_CANDIDATES);
        return result;
      }
      return this.#finish(result, "exact", exact, q);
    }

    const parent = this.parents.get(q);
    if (parent) {
      this.#finish(result, "parent", parent.idxs, q);
      result.via = { path: parent.path, url: `https://www.wikidata.org/wiki/${parent.wikidata}` };
      return result;
    }

    const scored = this.#fuzzy(q);
    if (!scored.length) return result;
    const [top, second] = scored;
    const confident = top.score >= 0.8 && (!second || top.score - second.score >= 0.15);
    if (confident) {
      result.status = "likely";
      result.matches = this.#entries([top.i]);
      result.candidates = this.#entries(scored.slice(1, MAX_CANDIDATES + 1).map((s) => s.i));
    } else {
      result.status = "ambiguous";
      result.candidates = this.#entries(scored.slice(0, MAX_CANDIDATES).map((s) => s.i));
    }
    return result;
  }

  /** Search for the "not this company?" picker and the popup's live suggestions. */
  suggest(query, limit = MAX_CANDIDATES) {
    const q = normalize(query);
    if (!q) return [];
    return this.#entries(this.#fuzzy(q).slice(0, limit).map((s) => s.i));
  }

  getByKeys(keys) {
    return this.#entries(keys.map((k) => this.byKey.get(k)).filter((i) => i !== undefined));
  }

  #finish(result, status, idxs, q) {
    result.status = status;
    result.matches = this.#entries(idxs);
    const shown = new Set(idxs);
    result.candidates = this.#entries(
      this.#fuzzy(q).map((s) => s.i).filter((i) => !shown.has(i)).slice(0, MAX_CANDIDATES),
    );
    return result;
  }

  #entries(idxs) {
    return idxs.map((i) => ({ ...this.employers[i], volume: this.vol[i] }));
  }

  /** Employers whose key starts with "q " and dwarf every exact hit, overall or in recent
   *  years (OPENAI LLC is nearly idle; OPENAI OPCO LLC now files for OpenAI). */
  #dominatingExtensions(q, exactIdxs) {
    const exactVol = Math.max(...exactIdxs.map((i) => this.vol[i]));
    const exactRecent = Math.max(...exactIdxs.map((i) => this.recentVol[i]));
    const out = [];
    const prefix = q + " ";
    let lo = lowerBound(this.sortedKeys, prefix);
    for (; lo < this.sortedKeys.length && this.sortedKeys[lo].startsWith(prefix); lo++) {
      const i = this.byKey.get(this.sortedKeys[lo]);
      if (this.vol[i] >= Math.max(DOMINANCE_RATIO * exactVol, 20) ||
          this.recentVol[i] >= Math.max(DOMINANCE_RATIO * exactRecent, 20)) out.push(i);
    }
    return out.sort((a, b) => this.vol[b] - this.vol[a]);
  }

  /** Token-overlap search. Returns [{i, score}] sorted by score, then volume. */
  #fuzzy(q) {
    const qTokens = [...new Set(q.split(" "))];
    const qWeight = new Map(qTokens.map((t) => [t, this.idf(t)]));
    // A token may be a typed prefix ("strip" -> STRIPE): always try the last one (still being
    // typed), and any other that isn't a whole word anywhere.
    const expansions = new Map(); // indexed token -> query token it stands in for
    const last = qTokens[qTokens.length - 1];
    for (const t of qTokens) {
      if (t.length < 3 || (this.postings.has(t) && t !== last)) continue;
      let lo = lowerBound(this.sortedTokens, t);
      for (let n = 0; lo < this.sortedTokens.length && this.sortedTokens[lo].startsWith(t) && n < 50; lo++, n++) {
        if (this.sortedTokens[lo] !== t) expansions.set(this.sortedTokens[lo], t);
      }
    }

    const hits = new Map(); // employer -> Map(queryToken -> credit 0..1)
    const credit = (i, qt, c) => {
      let m = hits.get(i);
      if (!m) hits.set(i, (m = new Map()));
      if ((m.get(qt) || 0) < c) m.set(qt, c);
    };
    const rare = qTokens.filter((t) => (this.postings.get(t)?.length || 0) <= COMMON_TOKEN_DF);
    const generators = rare.length || expansions.size ? rare : qTokens;
    for (const t of generators) for (const i of this.postings.get(t) || []) credit(i, t, 1);
    for (const [tok, qt] of expansions) for (const i of this.postings.get(tok) || []) credit(i, qt, 0.8);
    // Common tokens only add credit to employers already found.
    for (const t of qTokens) {
      if (generators.includes(t)) continue;
      const set = new Set(this.postings.get(t) || []);
      for (const i of hits.keys()) if (set.has(i)) credit(i, t, 1);
    }

    const qTotal = [...qWeight.values()].reduce((a, b) => a + b, 0);
    const scored = [];
    for (const [i, m] of hits) {
      let matched = 0;
      for (const [qt, c] of m) matched += c * qWeight.get(qt);
      // Weighted Jaccard: penalize employer tokens the query didn't mention.
      let extra = 0;
      const eTokens = this.employers[i].k.split(" ");
      for (const et of eTokens) {
        if (!qWeight.has(et) && !(expansions.has(et) && m.has(expansions.get(et)))) extra += this.idf(et);
      }
      const score = matched / (qTotal + extra);
      // Ranking (not confidence) also favors names that start like the query and employers
      // with real H-1B volume, so "CAPITAL ONE SERVICES II" beats "WEST ONE CAPITAL".
      const sameStart = eTokens[0] === qTokens[0] || (expansions.get(eTokens[0]) === qTokens[0]);
      const rank = score + (sameStart ? 0.1 : 0) + 0.06 * Math.log10(1 + this.vol[i]);
      scored.push({ i, score, rank });
    }
    scored.sort((a, b) => b.rank - a.rank || this.vol[b.i] - this.vol[a.i]);
    return scored.slice(0, 50);
  }
}

function pushMap(map, key, val) {
  const arr = map.get(key);
  if (arr) arr.push(val);
  else map.set(key, [val]);
}

function lowerBound(arr, x) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
