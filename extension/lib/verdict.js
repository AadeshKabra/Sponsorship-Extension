// Turns one or more matched employer entries into per-year totals and a
// plain-language verdict.

/**
 * @param {object[]} entries  matched employers (several for brands like Amazon)
 * @param {{years: number[], partial?: number[]}} meta
 */
export function summarize(entries, meta) {
  const partial = new Set(meta.partial || []);
  const years = meta.years.map((y) => {
    const t = [0, 0, 0, 0];
    for (const e of entries) {
      const c = e.y[String(y)];
      if (c) for (let i = 0; i < 4; i++) t[i] += c[i];
    }
    return {
      year: y,
      partial: partial.has(y),
      initialApproved: t[0],
      initialDenied: t[1],
      continuingApproved: t[2],
      continuingDenied: t[3],
    };
  });

  const locations = new Map();
  for (const e of entries) {
    for (const [city, state, n] of e.l || []) {
      const k = `${city}, ${state}`;
      locations.set(k, (locations.get(k) || 0) + n);
    }
  }

  return {
    years,
    locations: [...locations.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5),
    verdict: verdict(years),
  };
}

/**
 * Looks at the 3 most recent complete fiscal years.
 * strong: 5+ new-hire (initial) approvals, in at least 2 of those years
 * some:   any approval (new or continuing) in those years
 * old:    approvals only before that window
 * none:   no approvals at all
 */
export function verdict(years) {
  const complete = years.filter((y) => !y.partial);
  const recent = complete.slice(-3);
  const window = recent.length ? `FY${recent[0].year}–FY${recent[recent.length - 1].year}` : "";
  const recentInitial = recent.reduce((a, y) => a + y.initialApproved, 0);
  const yearsWithInitial = recent.filter((y) => y.initialApproved > 0).length;
  const recentAny = recent.reduce((a, y) => a + y.initialApproved + y.continuingApproved, 0);
  const lastYear = [...years].reverse().find((y) => y.initialApproved + y.continuingApproved > 0);

  if (recentInitial >= 5 && yearsWithInitial >= 2) {
    return { level: "strong", label: "Sponsors regularly", detail: `${recentInitial.toLocaleString()} new H-1B approvals in ${window}` };
  }
  if (recentAny > 0) {
    return {
      level: "some",
      label: "Some recent sponsorship",
      detail: `${recentInitial} new and ${(recentAny - recentInitial).toLocaleString()} continuing approvals in ${window}`,
    };
  }
  if (lastYear) {
    return { level: "old", label: "No recent sponsorship", detail: `Last approval in FY${lastYear.year}` };
  }
  return { level: "none", label: "No H-1B approvals on record", detail: "" };
}
