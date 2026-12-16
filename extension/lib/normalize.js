// Employer-name normalization. Must match pipeline/normalize.py exactly;
// both are checked against tests/normalize_cases.json.

export const SUFFIXES = new Set([
  "INC", "INCORPORATED", "LLC", "LLP", "LP", "PLLC", "PLC", "PC", "PA",
  "CORP", "CORPORATION", "CO", "COMPANY", "LTD", "LIMITED", "NA",
  "GMBH", "AG", "SA", "BV", "NV", "SRL", "PVT", "PTE",
]);

const DBA_RE = /\s+(?:DBA|D\/B\/A|D B A)\s+/;
const APOS_RE = /['’]/g;
const NON_ALNUM_RE = /[^A-Z0-9]+/g;

/** "ACME LTD DBA PROCOGIA" -> ["ACME LTD", "PROCOGIA"]. Uppercases. */
export function splitDba(name) {
  if (!name) return ["", null];
  const s = name.toUpperCase().replaceAll("&", " AND ").replaceAll("+", " AND ").trim();
  const m = DBA_RE.exec(s);
  if (m) {
    const legal = s.slice(0, m.index).trim();
    const dba = s.slice(m.index + m[0].length).trim();
    if (dba) return [legal, dba];
    return [legal, null];
  }
  return [s, null];
}

function tokens(s) {
  const parts = s.replace(APOS_RE, "").replace(NON_ALNUM_RE, " ").split(" ").filter(Boolean);
  const out = [];
  let run = "";
  for (const t of parts) {
    if (t.length === 1 && t >= "A" && t <= "Z") {
      run += t;
      continue;
    }
    if (run) { out.push(run); run = ""; }
    out.push(t);
  }
  if (run) out.push(run);
  return out;
}

export function normalize(name) {
  const [legal] = splitDba(name);
  let t = tokens(legal);
  if (t.length > 1 && t[0] === "THE") t = t.slice(1);
  // Strip suffixes and a dangling AND left by "& CO" ("JPMORGAN CHASE & CO").
  while (t.length > 1 && (SUFFIXES.has(t[t.length - 1]) || t[t.length - 1] === "AND")) t = t.slice(0, -1);
  return t.join(" ");
}
