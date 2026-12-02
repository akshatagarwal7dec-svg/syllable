// S5: confidence score + single-point-of-failure test. Pure code, no model.
export const TIER_WEIGHT = { official: 1.0, independent: 0.8, vendor: 0.4, affiliate: 0.4, forum: 0.3, unknown: 0.3 };

// options shown on the dashboard for a lens: the repaired set only if the repair held
export function activeOptions(L) {
  return L.repair && L.repair.status === "repaired" && L.repair.options?.length ? L.repair.options : L.options;
}

const supportValue = (claim) => {
  if (claim.status.startsWith("UNVERIFIED")) return 0;
  return claim.support === "supported" ? 1 : claim.support === "partial" ? 0.5 : 0;
};

function weightOf(domain, sources, type) {
  const tag = sources[domain]?.tag || "unknown";
  if (type === "BELIEF" && tag === "forum") return 0.8;
  return TIER_WEIGHT[tag] ?? 0.3;
}

// excludeDomain: drop that domain's citations (single-point-of-failure test)
export function scoreOption(option, { ledger, sources, devilPoints, excludeDomain = null }) {
  const byId = new Map(ledger.map((e) => [e.id, e]));
  let supportSum = 0;
  let lostReceipts = false;
  let stale = 0;
  const domains = new Set();
  for (const c of option.claims) {
    const cits = c.status.startsWith("UNVERIFIED") ? [] : c.evidenceIds.flatMap((id) => byId.get(id)?.citations || []);
    const kept = excludeDomain ? cits.filter((x) => x.domain !== excludeDomain) : cits;
    if (cits.length && !kept.length) lostReceipts = true;
    supportSum += kept.length ? supportValue(c) : 0;
    kept.forEach((x) => domains.add(x.domain));
    if (c.flags.includes("STALE")) stale++;
  }
  const n = option.claims.length;
  const support = n ? (supportSum / n) * 45 : 0;
  const spread = (Math.min(domains.size, 3) / 3) * 20;
  const ds = [...domains];
  const quality = ds.length ? (ds.reduce((a, d) => a + weightOf(d, sources, option.type), 0) / ds.length) * 15 : 0;
  const penalty = (option.incomplete ? 10 : 0) + Math.min(stale * 5, 10);
  const total = Math.max(0, Math.min(100, Math.round(support + spread + quality + devilPoints - penalty)));
  return { total, lostReceipts, domains: ds, parts: { support: Math.round(support), spread: Math.round(spread), quality: Math.round(quality), devil: devilPoints, penalty } };
}

export function devilPointsFor(verdict) {
  return verdict === "holds" ? 20 : verdict === "weakened" ? 10 : verdict === "falls" ? 0 : 7;
}

// provisional score (no devil result yet) used to pick the top option to attack
export function provisionalTop(options, ledger, sources) {
  let best = -1;
  let bestScore = -1;
  options.forEach((o, i) => {
    const s = scoreOption(o, { ledger, sources, devilPoints: 7 }).total;
    if (s > bestScore) {
      bestScore = s;
      best = i;
    }
  });
  return { index: best, score: bestScore };
}

// Scores every option of a lens, runs the single-point-of-failure test on the tested option(s), sorts by confidence.
export function scoreLens(run, lensId) {
  const L = run.lenses[lensId];
  const ledger = run.ledger.filter((e) => e.lens === lensId);
  const sources = run.sources;

  const apply = (options, testedTitle, testedPoints) => {
    options.forEach((o) => {
      const tested = o.title === testedTitle;
      const devilPoints = tested ? testedPoints : 7;
      const r = scoreOption(o, { ledger, sources, devilPoints });
      o.confidence = r.total;
      o.scoreParts = r.parts;
      o.tested = tested;
      o.loadBearing = [];
      if (tested) {
        for (const d of r.domains) {
          const w = scoreOption(o, { ledger, sources, devilPoints, excludeDomain: d });
          if (r.total - w.total >= 25 || w.lostReceipts) o.loadBearing.push(d);
        }
      }
    });
    options.sort((a, b) => b.confidence - a.confidence);
  };

  const devil = L.devil && !L.devil.error ? L.devil : null;
  apply(L.options, devil?.optionTitle, devilPointsFor(devil?.verdict));
  if (L.repair?.options?.length) {
    const top = provisionalTop(L.repair.options, ledger, sources);
    apply(L.repair.options, L.repair.options[top.index]?.title, 10);
  }
}
