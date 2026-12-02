// Deterministic receipt checks (S2). No model involved.
const UNIT_MS = { minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5, month: 2629800000, year: 31557600000 };
const TWO_YEARS_MS = 2 * UNIT_MS.year;

export function parseAge(pageAge, now = Date.now()) {
  if (!pageAge) return null;
  const t = Date.parse(pageAge);
  if (!Number.isNaN(t)) return t;
  const m = /(\d+)\s*(minute|hour|day|week|month|year)s?\s+ago/i.exec(String(pageAge));
  if (m) return now - Number(m[1]) * UNIT_MS[m[2].toLowerCase()];
  return null;
}

export function ageFlag(pageAge, now = Date.now()) {
  const t = parseAge(pageAge, now);
  if (t === null) return "DATE UNKNOWN";
  return now - t > TWO_YEARS_MS ? "STALE" : null;
}

const strList = (a) => (Array.isArray(a) ? a.map((s) => String(s ?? "").trim()).filter(Boolean) : []);

function numberTokens(s) {
  const text = String(s ?? "").replace(/(\d),(?=\d)/g, "$1");
  return text.match(/\d+(?:\.\d+)?/g) || [];
}

function textHasNumber(text, token) {
  const normalized = String(text ?? "").replace(/(\d),(?=\d)/g, "$1");
  const re = new RegExp(`(?<![\\d.])${token.replace(".", "\\.")}(?!\\d)`);
  return re.test(normalized);
}

export function checkClaim(claim, byId, now = Date.now()) {
  const ids = Array.isArray(claim?.evidenceIds) ? claim.evidenceIds.map(String) : [];
  const text = String(claim?.text ?? "");
  const base = { text, evidenceIds: ids, flags: [] };

  if (ids.length === 0) return { ...base, status: "UNVERIFIED (no receipt)" };
  if (ids.some((id) => !byId.has(id))) return { ...base, status: "UNVERIFIED (bad reference)" };

  const evs = ids.map((id) => byId.get(id));
  const quotes = evs.flatMap((e) => e.citations.filter((c) => c.cited_text && c.cited_text.trim()));
  if (evs.some((e) => !e.citations.some((c) => c.cited_text && c.cited_text.trim()))) {
    return { ...base, status: "UNVERIFIED (no receipt)" };
  }

  const domains = new Set(quotes.map((c) => c.domain));
  const flags = new Set();
  for (const c of evs.flatMap((e) => e.citations)) {
    const f = ageFlag(c.page_age, now);
    if (f) flags.add(f);
  }
  return {
    ...base,
    status: domains.size >= 2 ? "VERIFIED" : "SINGLE-SOURCE",
    domains: [...domains],
    flags: [...flags],
  };
}

// option -> option with checked claims and flags
export function checkOption(option, ledger, lens, now = Date.now()) {
  const byId = new Map(ledger.filter((e) => e.lens === lens).map((e) => [e.id, e]));
  const rawClaims = Array.isArray(option?.claims) ? option.claims : [];
  const claims = rawClaims.map((c) => checkClaim(c, byId, now));
  const conditions = strList(option?.conditions);
  const breaksIf = strList(option?.breaksIf);
  const type = String(option?.type ?? "").toUpperCase();

  const flags = new Set();
  for (const c of claims) c.flags.forEach((f) => flags.add(f));

  // every number must appear in at least one referenced cited_text
  const refCited = [];
  for (const c of claims) {
    for (const id of c.evidenceIds) {
      const ev = byId.get(id);
      if (ev) ev.citations.forEach((x) => refCited.push(x.cited_text));
    }
  }
  const numberFlags = [];
  const numbers = option?.numbers && typeof option.numbers === "object" ? option.numbers : {};
  for (const [key, value] of Object.entries(numbers)) {
    const tokens = numberTokens(value);
    if (tokens.length === 0 || tokens.some((t) => !refCited.some((q) => textHasNumber(q, t)))) {
      numberFlags.push(`NUMBER NOT IN SOURCE: ${key}`);
    }
  }
  numberFlags.forEach((f) => flags.add(f));

  // question mode: an estimate must be INFERENCE and must state its method (never present an estimate as FACT)
  let estimate = null;
  if (option?.estimate && typeof option.estimate === "object") {
    estimate = {
      value: String(option.estimate.value ?? "").trim(),
      range: String(option.estimate.range ?? "").trim(),
      method: String(option.estimate.method ?? "").trim(),
    };
    if (!estimate.value) estimate = null;
    else {
      if (type !== "INFERENCE") flags.add("ESTIMATE NOT MARKED INFERENCE");
      if (!estimate.method) flags.add("ESTIMATE WITHOUT METHOD");
    }
  }

  const incomplete = conditions.length === 0 || breaksIf.length === 0;
  if (incomplete) flags.add("INCOMPLETE");

  return {
    title: String(option?.title ?? ""),
    summary: String(option?.summary ?? ""),
    type: ["FACT", "BELIEF", "INFERENCE"].includes(type) ? type : "UNKNOWN",
    claims,
    conditions,
    breaksIf,
    numbers,
    numberFlags,
    estimate,
    incomplete,
    flags: [...flags],
  };
}
