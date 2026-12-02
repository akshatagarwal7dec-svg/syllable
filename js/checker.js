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

// ---------- Identity firewall ----------
// Removes descriptions of a person's gender, religion, caste, race/ethnicity, age or disability from user-supplied text
// BEFORE any model call. The market country or city stays. Deterministic, no model.
const WORDS = [
  // gender
  "woman", "women", "man", "men", "male", "female", "girl", "girls", "boy", "boys", "lady", "ladies", "gentleman", "gentlemen", "mother", "mothers", "father", "fathers", "housewife", "housewives", "wife", "husband", "gender",
  // religion
  "hindu", "hindus", "muslim", "muslims", "islam", "islamic", "christian", "christians", "sikh", "sikhs", "buddhist", "buddhists", "jain", "jains", "parsi", "parsis", "jewish", "jew", "jews", "atheist", "religion", "religious",
  // caste
  "dalit", "dalits", "brahmin", "brahmins", "kshatriya", "vaishya", "shudra", "obc", "caste", "castes", "scheduled caste", "scheduled castes", "scheduled tribe", "scheduled tribes",
  // race and ethnicity
  "race", "racial", "ethnic", "ethnicity", "caucasian", "latino", "hispanic",
  // disability
  "disabled", "disability", "disabilities", "handicapped", "wheelchair", "blind", "deaf", "autistic", "visually impaired", "hearing impaired",
  // age
  "elderly", "senior citizen", "senior citizens", "seniors", "teen", "teens", "teenager", "teenagers", "millennial", "millennials", "gen z", "gen-z", "boomer", "boomers", "middle-aged",
];
const esc = (w) => w.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&").replace(/\s+/g, "\\s+");
const POSS = "(?:['’]s|s['’])?";
const ID_RE = new RegExp(String.raw`(?:\b(?:a|an|the)\s+)?(?<![\w])(?:${[...WORDS].sort((a, b) => b.length - a.length).map(esc).join("|")})${POSS}(?![\w])`, "gi");
const EXTRA_RES = [
  /(?:\b(?:a|an|the)\s+)?\b(?:black|white|brown|asian|african|european)\s+(?=(?:people|person|man|men|woman|women|founder|customers?|buyers?|girl|boy|famil(?:y|ies))\b)/gi,
  /\b\d{1,2}[-\s]?(?:years?|yrs?)[-\s]?old\b/gi,
  /\baged?\s+\d{1,2}(?:\s*(?:-|–|to)\s*\d{1,2})?\b/gi,
  /\bin\s+(?:my|his|her|their)\s+(?:\d0s|twenties|thirties|forties|fifties|sixties|seventies)\b/gi,
  /\byoung(?=\s+(?:women|woman|men|man|people|adults?|professionals?|founders?|girls?|boys?|mothers?|couples?)\b)/gi,
];
// the person's origin that directly follows a removed phrase ("... from Gujarat") is removed with it
const ORIGIN_RE = /\s+(?:from|of|born\s+in|based\s+in|belonging\s+to)\s+[A-Z][\w'’-]*(?:\s+[A-Z][\w'’-]*){0,2}/y;
const LABEL_RE = /\b(?:founder|owner|entrepreneur|about\s+me|about\s+the\s+founder)\s*:\s*(?=$|\n|[.;,])/gi;

function removeAll(text, re, removed) {
  re.lastIndex = 0;
  let out = "";
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    let end = m.index + m[0].length;
    ORIGIN_RE.lastIndex = end;
    const o = ORIGIN_RE.exec(text);
    if (o) end += o[0].length;
    out += text.slice(last, m.index);
    removed.push(text.slice(m.index, end).trim());
    last = end;
    re.lastIndex = end;
  }
  return out + text.slice(last);
}

// returns { text, removed: [removed phrases] }
export function scrubIdentity(text) {
  const removed = [];
  let t = String(text ?? "");
  t = removeAll(t, ID_RE, removed);
  for (const re of EXTRA_RES) t = removeAll(t, re, removed);
  if (removed.length) {
    t = t.replace(LABEL_RE, "");
    t = t
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\s+([,.;:])/g, "$1")
      .replace(/([,;])\s*(?=[,;.])/g, "")
      .replace(/(?:^|\s)(?:and|or|&)\s*$/i, "")
      .replace(/^\s*(?:and|or|&)\s+/i, "")
      .replace(/[\s,;:]+$/, "")
      .replace(/^[\s,;:]+/, "")
      .trim();
  }
  return { text: t, removed };
}

// scrub every string field of a run input (the "mode" flag is not user text)
export function scrubInput(input) {
  const out = {};
  const removed = [];
  for (const [k, v] of Object.entries(input || {})) {
    if (typeof v === "string" && k !== "mode") {
      const r = scrubIdentity(v);
      out[k] = r.text;
      removed.push(...r.removed);
    } else out[k] = v;
  }
  return { input: out, removed };
}
