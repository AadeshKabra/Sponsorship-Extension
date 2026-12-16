// Run: node --test tests/js
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalize, splitDba } from "../../extension/lib/normalize.js";

const cases = JSON.parse(readFileSync(new URL("../normalize_cases.json", import.meta.url), "utf8"));

test("JS normalizer matches shared cases (same as Python)", () => {
  for (const [raw, expected] of cases) {
    assert.equal(normalize(raw), expected, `normalize(${JSON.stringify(raw)})`);
  }
});

test("splitDba", () => {
  assert.deepEqual(splitDba("0965688 BC LTD DBA PROCOGIA"), ["0965688 BC LTD", "PROCOGIA"]);
  assert.deepEqual(splitDba("Stripe, Inc."), ["STRIPE, INC.", null]);
});
