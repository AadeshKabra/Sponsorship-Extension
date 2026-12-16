// Runs the matcher against the real built index (extension/data/h1b-index.json.gz).
// Skipped if the index hasn't been built.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { Matcher } from "../../extension/lib/matcher.js";
import { summarize } from "../../extension/lib/verdict.js";

const indexUrl = new URL("../../extension/data/h1b-index.json.gz", import.meta.url);
const aliases = JSON.parse(readFileSync(new URL("../../extension/data/aliases.json", import.meta.url), "utf8"));
const have = existsSync(indexUrl);
let index, m;
if (have) {
  const t0 = performance.now();
  index = JSON.parse(gunzipSync(readFileSync(indexUrl)).toString("utf8"));
  const t1 = performance.now();
  m = new Matcher(index, aliases);
  console.log(`# load ${(t1 - t0).toFixed(0)} ms, build ${(performance.now() - t1).toFixed(0)} ms, ${index.employers.length} employers`);
}
const opts = { skip: !have && "index not built" };
const keys = (arr) => arr.map((e) => e.k);

test("every alias points at an existing employer", opts, () => {
  for (const [brand, ks] of Object.entries(aliases)) {
    if (brand.startsWith("_")) continue;
    for (const k of ks) assert.ok(m.byKey.has(k), `alias ${brand} -> missing key ${k}`);
  }
});

test("exact legal names", opts, () => {
  for (const [q, k] of [["Stripe", "STRIPE"], ["Google LLC", "GOOGLE"], ["Databricks, Inc.", "DATABRICKS"],
    ["Microsoft Corporation", "MICROSOFT"], ["JPMorgan Chase & Co.", "JPMORGAN CHASE"]]) {
    const r = m.match(q);
    assert.equal(r.status, "exact", q);
    assert.deepEqual(keys(r.matches), [k], q);
  }
});

test("brands via aliases", opts, () => {
  const r = m.match("Meta");
  assert.equal(r.status, "alias");
  assert.deepEqual(keys(r.matches), ["META PLATFORMS", "FACEBOOK"]);
  assert.ok(m.match("Amazon").matches.length >= 3);
});

test("tiny exact match dominated by a big employer is ambiguous", opts, () => {
  const local = new Matcher(index, {}); // without the alias list
  const r = local.match("Meta");
  assert.equal(r.status, "ambiguous");
  assert.equal(r.candidates[0].k, "META PLATFORMS");
});

test("DBA names", opts, () => {
  const r = m.match("Procogia");
  assert.equal(r.status, "exact");
  assert.ok(r.matches.every((e) => (e.d || []).includes("PROCOGIA")));
});

test("spacing differences (compact match)", opts, () => {
  const r = m.match("JP Morgan Chase");
  assert.deepEqual(keys(r.matches), ["JPMORGAN CHASE"]);
});

test("fuzzy: typed prefix and extra words", opts, () => {
  assert.equal(m.suggest("strip")[0].k, "STRIPE");
  const r = m.match("Capital One Financial");
  assert.ok(["likely", "ambiguous"].includes(r.status));
  // The real Capital One entities should fill the top of the list, not 1-approval lookalikes.
  const top4 = keys([...r.matches, ...r.candidates]).slice(0, 4);
  assert.ok(top4.every((k) => k.startsWith("CAPITAL ONE")), `top 4: ${top4}`);
  assert.ok(top4.includes("CAPITAL ONE NATIONAL ASSOCIATION"), `top 4: ${top4}`);
});

test("user pick wins", opts, () => {
  const r = m.match("Stripe", { STRIPE: ["DATABRICKS"] });
  assert.equal(r.status, "picked");
  assert.deepEqual(keys(r.matches), ["DATABRICKS"]);
});

test("unknown company", opts, () => {
  const r = m.match("Zzqx Nonexistent Widgets");
  assert.equal(r.matches.length, 0);
});

test("verdicts", opts, () => {
  const meta = { years: index.years, partial: index.partial };
  assert.equal(summarize(m.match("Google").matches, meta).verdict.level, "strong");
  const proc = summarize(m.match("Procogia").matches, meta);
  assert.ok(["some", "strong"].includes(proc.verdict.level));
  assert.equal(summarize([], meta).verdict.level, "none");
});

test("lookups are fast", opts, () => {
  const t0 = performance.now();
  for (const q of ["Stripe", "Capital One Financial", "Acme Robotics", "Infosys", "strip", "Meta"]) m.match(q);
  assert.ok(performance.now() - t0 < 300, "6 lookups took over 300 ms");
});
