// Orchestrator. S0 scope, S1 research, S1b ledger, S1c structure, S2 check, S2b support, S3 source tags,
// S4 devil's advocate, S4b repair, S5 scoring, S6 verdict. Every model call does one narrow job.
import {
  MODELS, LENSES, COVERAGE_DIMENSIONS, coveragePrompt, scopePrompt, scopeQuestionPrompt, verdictQuestionPrompt, researchPrompt, structurePrompt, supportPrompt, tagPrompt,
  devilSearchPrompt, devilStructurePrompt, verdictPrompt,
} from "./prompts.js";
import { buildEvidence } from "./ledger.js";
import { checkOption, checkClaim, scrubInput } from "./checker.js";
import { scoreLens, provisionalTop, activeOptions } from "./scoring.js";

const MAX_IN_FLIGHT = 3;
const WEB_SEARCH = "web_search_20250305";
const SEARCH_CAP = 50;
const SEARCH_EXTRA = 20;
const REPAIR_MIN_CONFIDENCE = 50;
const SUPPORT_BATCH = 8; // claims per S2b call
const TAG_BATCH = 15; // domains per S3 call
const RETRY_NUDGE = "Your previous answer contained no cited statements. Search again, and report only what the pages say, with each point cited.\n";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = () => new Date().toISOString();

async function callClaude(body) {
  const r = await fetch("/api/claude", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({ error: `non-JSON response (HTTP ${r.status})` }));
  if (!r.ok || data.error) {
    throw new Error(typeof data.error === "string" ? data.error : JSON.stringify(data.error || data));
  }
  return data;
}

// retry a failed call once after 2 s
async function withRetry(fn, trace, label) {
  try {
    return await fn();
  } catch (e) {
    trace?.(`${label}: failed (${e.message}); retrying in 2 s`);
    await sleep(2000);
    return fn();
  }
}

export function parseJson(text) {
  const cleaned = String(text ?? "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    const a = cleaned.indexOf("{");
    const b = cleaned.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(cleaned.slice(a, b + 1));
    throw new Error("response was not valid JSON");
  }
}

const textOf = (data) => (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");

const COMPACT_HINT = "\n\nIMPORTANT: your last attempt was cut off because it was too long. Return the same JSON in a much more compact form: shorter strings, fewer items.";
const truncatedError = (text, msg) => Object.assign(new Error(msg), { truncated: true, partial: text });

// one narrow JSON call, no tools.
// - output cut off at max_tokens: retry once in a compact form (or throw at once with onTruncate "throw" so the caller can split its batch)
// - invalid JSON: retry once with "Return valid JSON only."
async function jsonCall({ model, system, user, max_tokens }, trace, label, { onTruncate = "compact" } = {}) {
  const ask = (content) => withRetry(() => callClaude({ model, system, max_tokens, messages: [{ role: "user", content }] }), trace, label);
  let data = await ask(user);
  if (data.stop_reason === "max_tokens") {
    if (onTruncate === "throw") throw truncatedError(textOf(data), `${label}: output cut off at max_tokens`);
    trace?.(`${label}: output cut off at max_tokens, retrying once in compact form`);
    data = await ask(user + COMPACT_HINT);
    if (data.stop_reason === "max_tokens") throw truncatedError(textOf(data), `${label}: output cut off at max_tokens twice`);
  }
  const text = textOf(data);
  try {
    return parseJson(text);
  } catch {
    trace?.(`${label}: invalid JSON, retrying once`);
    const again = await withRetry(
      () =>
        callClaude({
          model,
          system,
          max_tokens,
          messages: [{ role: "user", content: user }, { role: "assistant", content: text || "(empty)" }, { role: "user", content: "Return valid JSON only." }],
        }),
      trace,
      label
    );
    if (again.stop_reason === "max_tokens") throw truncatedError(textOf(again), `${label}: output cut off at max_tokens`);
    return parseJson(textOf(again));
  }
}

// complete option objects from a cut-off S1c answer (brace matching, string-aware). Incomplete trailing objects are dropped.
export function salvageOptions(text) {
  const s = String(text || "");
  const k = s.search(/"options"\s*:\s*\[/);
  if (k < 0) return [];
  let i = s.indexOf("[", k) + 1;
  const out = [];
  while (i < s.length) {
    while (i < s.length && /[\s,]/.test(s[i])) i++;
    if (s[i] !== "{") break;
    let depth = 0, inStr = false, esc = false, j = i;
    for (; j < s.length; j++) {
      const ch = s[j];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === "\\") esc = true;
        else if (ch === '"') inStr = false;
      } else if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) { j++; break; }
    }
    if (depth !== 0) break;
    try {
      out.push(JSON.parse(s.slice(i, j)));
    } catch {
      break;
    }
    i = j;
  }
  return out;
}

// run fn(chunk) over items in chunks; a chunk whose output was cut off is split in two and retried.
// One failed chunk never loses the others. Returns { results: [...raw results], failed: [items] }.
async function batched(items, size, fn, trace, label) {
  const results = [];
  const failed = [];
  const go = async (chunk) => {
    try {
      results.push(...(await fn(chunk)));
    } catch (e) {
      if (e.truncated && chunk.length > 1) {
        trace?.(`${label}: output truncated at ${chunk.length} items, splitting in two`);
        const m = Math.ceil(chunk.length / 2);
        await go(chunk.slice(0, m));
        await go(chunk.slice(m));
      } else {
        trace?.(`${label}: batch of ${chunk.length} failed (${e.message})`);
        failed.push(...chunk);
      }
    }
  };
  for (let i = 0; i < items.length; i += size) await go(items.slice(i, i + size));
  return { results, failed };
}

// what a search response actually contained (stored in the lens note when a lens finds nothing)
export function diagnose(content, stopReason) {
  let text = 0, cited = 0, results = 0;
  const errs = [];
  for (const b of content || []) {
    if (b.type === "text") {
      text++;
      if (Array.isArray(b.citations) && b.citations.length) cited++;
    } else if (b.type === "web_search_tool_result") {
      if (Array.isArray(b.content)) results += b.content.length;
      else if (b.content?.error_code) errs.push(b.content.error_code);
    }
  }
  return `stop_reason ${stopReason || "unknown"}, ${text} text blocks (${cited} with citations), ${results} search results${errs.length ? `, search errors: ${errs.join(", ")}` : ""}`;
}

// run tasks with at most `limit` in flight
async function pool(tasks, limit) {
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const t = tasks[next++];
      await t();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}

// ---------- source tags (S3, code part) ----------
const OFFICIAL_TLD = /(\.gov|\.gov\.in|\.nic\.in|\.edu|\.ac\.in)$/;
const OFFICIAL_SELLER_DOCS = /^(sell|seller|sellers|help|support|partners|supplier|suppliers)\./;
export function codeTag(domain) {
  if (OFFICIAL_TLD.test(domain)) return { tag: "official", reason: "Government or academic domain (rule-based)." };
  if (OFFICIAL_SELLER_DOCS.test(domain)) return { tag: "official", reason: "Marketplace seller/help documentation about its own terms (rule-based)." };
  return null;
}

export function computeStats(run) {
  const s = { findings: 0, verified: 0, singleSource: 0, unverified: 0, beliefs: 0, conflicts: 0, loadBearing: 0, searches: run.stats.searches };
  const lb = new Set();
  for (const L of Object.values(run.lenses)) {
    for (const o of activeOptions(L)) {
      for (const c of o.claims) {
        s.findings++;
        if (c.status === "VERIFIED") s.verified++;
        else if (c.status === "SINGLE-SOURCE") s.singleSource++;
        else s.unverified++;
        if (o.type === "BELIEF") s.beliefs++;
      }
      (o.loadBearing || []).forEach((d) => lb.add(d));
    }
    if (L.devil && !L.devil.error && (L.devil.verdict === "weakened" || L.devil.verdict === "falls")) s.conflicts++;
  }
  s.loadBearing = lb.size;
  return s;
}

// hooks: { trace(msg), update(run), confirmMore(searchesUsed) -> Promise<boolean> }
export async function runResearch(rawInput, hooks = {}) {
  const trace = hooks.trace || (() => {});
  // identity firewall: every user-supplied text is scrubbed BEFORE any model call
  const { input, removed: scrubbed } = scrubInput(rawInput);
  const notify = hooks.update || (() => {});
  const run = {
    id: "run-" + Date.now().toString(36),
    createdAt: iso(),
    mode: input.mode === "question" ? "question" : "launch",
    input,
    firewall: { removed: scrubbed.length },
    lensList: [],
    scope: null,
    ledger: [],
    lenses: {},
    sources: {},
    verdict: null,
    stats: { findings: 0, verified: 0, singleSource: 0, unverified: 0, beliefs: 0, conflicts: 0, loadBearing: 0, searches: 0 },
    graph: [],
  };
  const update = () => notify(run);
  let lensList = [];

  // ----- graph -----
  const addNode = (id, stage, lens, status = "queued") => {
    run.graph.push({ id, stage, lens, status, startedAt: null, endedAt: null });
  };
  const setNode = (id, status, end = false) => {
    const n = run.graph.find((x) => x.id === id);
    if (!n) return;
    if (!n.startedAt && status !== "queued") n.startedAt = iso();
    if (end) n.endedAt = iso();
    n.status = status;
    update();
  };
  const failRest = (lensId) => {
    for (const n of run.graph) if (n.lens === lensId && n.status === "queued") { n.status = "failed"; n.endedAt = iso(); }
  };
  addNode("scope", "Scope", "");
  addNode("coverage", "Coverage", "");
  addNode("verdict", "Verdict", "");

  // ----- search budget guardrail (hard cap, asks a human before going further) -----
  const budget = { cap: SEARCH_CAP, reserved: 0, asking: null, stopped: false };
  async function reserve(n) {
    for (;;) {
      if (budget.stopped) throw new Error("Stopped: search budget reached and not extended");
      if (run.stats.searches + budget.reserved + n <= budget.cap) {
        budget.reserved += n;
        return;
      }
      if (!budget.asking) {
        trace(`Search budget reached (${run.stats.searches} used of ${budget.cap}). Waiting for a human.`);
        budget.asking = Promise.resolve(hooks.confirmMore ? hooks.confirmMore(run.stats.searches) : false).then((ok) => {
          budget.asking = null;
          if (ok) {
            budget.cap += SEARCH_EXTRA;
            trace(`Budget extended by ${SEARCH_EXTRA} searches`);
          } else budget.stopped = true;
        });
      }
      await budget.asking;
    }
  }

  // web search call; continues if the API pauses a long turn (max 2 continuations)
  async function searchCall({ system, user, maxUses }, label) {
    await reserve(maxUses);
    const tools = [{ type: WEB_SEARCH, name: "web_search", max_uses: maxUses }];
    let messages = [{ role: "user", content: user }];
    const blocks = [];
    let searches = 0;
    let stopReason = null;
    try {
      for (let i = 0; i < 3; i++) {
        const data = await withRetry(() => callClaude({ model: MODELS.sonnet, system, messages, max_tokens: 4000, tools }), trace, label);
        searches += data.usage?.server_tool_use?.web_search_requests || 0;
        blocks.push(...(data.content || []));
        stopReason = data.stop_reason;
        if (data.stop_reason !== "pause_turn") break;
        trace(`${label}: turn paused by API, continuing`);
        messages = [{ role: "user", content: user }, { role: "assistant", content: blocks }];
      }
    } finally {
      budget.reserved -= maxUses;
      run.stats.searches += searches;
    }
    return { content: blocks, searches, stopReason };
  }

  // ----- S2b support check (Haiku, one call per lens set of options) -----
  async function supportCheck(lensId, options, label) {
    const byId = new Map(run.ledger.filter((e) => e.lens === lensId).map((e) => [e.id, e]));
    const items = [];
    options.forEach((o, oi) =>
      o.claims.forEach((c, ci) => {
        if (c.status.startsWith("UNVERIFIED")) {
          c.support = "unsupported";
          c.supportReason = "No valid receipt, so nothing to check.";
          return;
        }
        const quotes = c.evidenceIds.flatMap((id) => (byId.get(id)?.citations || []).map((x) => x.cited_text));
        items.push({ key: `${oi}.${ci}`, claim: c.text, cited_texts: quotes });
      })
    );
    if (!items.length) return;
    const { results, failed } = await batched(
      items,
      SUPPORT_BATCH,
      async (chunk) => {
        const out = await jsonCall({ model: MODELS.haiku, ...supportPrompt(chunk), max_tokens: 4000 }, trace, label, { onTruncate: "throw" });
        return Array.isArray(out?.results) ? out.results : [];
      },
      trace,
      label
    );
    const res = new Map(results.map((r) => [String(r.k ?? r.key), r]));
    const failedKeys = new Set(failed.map((i) => i.key));
    for (const it of items) {
      const [oi, ci] = it.key.split(".").map(Number);
      const c = options[oi].claims[ci];
      const r = res.get(it.key);
      const verdict = r?.s ?? r?.support;
      if (failedKeys.has(it.key)) {
        c.support = "unchecked";
        c.supportReason = "Support check failed; not checked.";
      } else if (["supported", "partial", "unsupported"].includes(verdict)) {
        c.support = verdict;
        c.supportReason = String(r.r ?? r.reason ?? "");
      } else {
        c.support = "unchecked";
        c.supportReason = "Support check returned no verdict for this claim.";
      }
    }
    const unchecked = items.filter((it) => {
      const [oi, ci] = it.key.split(".").map(Number);
      return options[oi].claims[ci].support === "unchecked";
    }).length;
    if (unchecked) trace(`${label}: support check failed for ${unchecked} claims; marked unchecked, the lens continues`);
  }

  // ----- S3 source tags: code first, Haiku for the rest (one batched call) -----
  async function tagSources(label) {
    const seen = new Map();
    for (const e of run.ledger) for (const c of e.citations) if (!seen.has(c.domain)) seen.set(c.domain, c);
    const todo = [];
    for (const [domain, c] of seen) {
      if (run.sources[domain]) continue;
      const t = codeTag(domain);
      if (t) run.sources[domain] = t;
      else todo.push({ domain, sample_title: c.title, sample_url: c.url });
    }
    if (!todo.length) return;
    const ok = ["independent", "vendor", "affiliate", "forum", "unknown"];
    const { results, failed } = await batched(
      todo,
      TAG_BATCH,
      async (chunk) => {
        const out = await jsonCall({ model: MODELS.haiku, ...tagPrompt(chunk), max_tokens: 4000 }, trace, label, { onTruncate: "throw" });
        return Array.isArray(out?.results) ? out.results : [];
      },
      trace,
      label
    );
    const res = new Map(results.map((r) => [r.d ?? r.domain, r]));
    const failedSet = new Set(failed.map((f) => f.domain));
    for (const t of todo) {
      const r = res.get(t.domain);
      const tag = r?.t ?? r?.tag;
      if (failedSet.has(t.domain)) run.sources[t.domain] = { tag: "unknown", reason: "Tagging failed." };
      else run.sources[t.domain] = ok.includes(tag) ? { tag, reason: String(r.r ?? r.reason ?? "") } : { tag: "unknown", reason: "Not tagged." };
    }
    if (failed.length) trace(`${label}: tagging failed for ${failed.length} domains (shown as unknown); the run continues`);
    trace(`${label}: ${todo.length - failed.length} of ${todo.length} domains tagged`);
  }

  trace(`Identity firewall: removed ${scrubbed.length} item(s)`);

  // ===== S0 scope =====
  const isQuestion = run.mode === "question";
  trace(isQuestion ? "S0 scope: asking Sonnet to split the question into 3-5 lenses" : "S0 scope: asking Sonnet for assumptions and one question per lens");
  setNode("scope", "running");
  let scope;
  try {
    if (isQuestion) {
      const out = await jsonCall({ model: MODELS.sonnet, ...scopeQuestionPrompt(input), max_tokens: 1500 }, trace, "S0");
      const raw = (Array.isArray(out?.lenses) ? out.lenses : []).filter((l) => l && String(l.question || "").trim());
      if (raw.length < 3) throw new Error(`S0 scope returned ${raw.length} usable lenses; 3 to 5 are required`);
      // ids are assigned by code (Q1..Qn), never by the model; max 5 lenses
      lensList = raw.slice(0, 5).map((l, i) => ({ id: `Q${i + 1}`, name: String(l.title || `Lens ${i + 1}`), asks: String(l.question), question: String(l.question) }));
      scope = { mode: "question", question: input.question, context: input.context || "", decision: input.decision || "", assumptions: out?.assumptions };
    } else {
      scope = await jsonCall({ model: MODELS.sonnet, ...scopePrompt(input), max_tokens: 1500 }, trace, "S0");
      const missing = LENSES.filter((l) => !scope?.lensQuestions?.[l.id]);
      if (missing.length) throw new Error(`S0 scope did not return questions for: ${missing.map((l) => l.id).join(", ")}`);
      scope.mode = "launch";
      lensList = LENSES.map((l) => ({ ...l, question: scope.lensQuestions[l.id] }));
    }
  } catch (e) {
    setNode("scope", "failed", true);
    throw e;
  }
  if (!Array.isArray(scope.assumptions)) scope.assumptions = [];
  run.scope = scope;
  run.lensList = lensList;
  const registerLens = (l) => {
    run.lenses[l.id] = { options: [], devil: null, repair: null, status: "pending", notFound: [], note: "" };
    addNode(`${l.id}-research`, "Research", l.id);
    addNode(`${l.id}-ledger`, "Ledger", l.id);
    addNode(`${l.id}-check`, "Check", l.id);
    addNode(`${l.id}-devil`, "Devil", l.id);
    addNode(`${l.id}-score`, "Score", l.id);
  };
  lensList.forEach(registerLens);
  setNode("scope", "done", true);
  trace(`S0 done: ${scope.assumptions.length} assumptions, ${lensList.length} lenses`);

  // ===== S0b coverage check (Sonnet, no tools): add lenses for uncovered decision dimensions =====
  const maxAdd = isQuestion ? 8 - lensList.length : 1; // question mode max 8 lenses in total; launch keeps 7 and may add 1
  run.coverage = { covered: [], added: [] };
  setNode("coverage", "running");
  if (maxAdd <= 0) {
    trace("S0b coverage check skipped: the lens limit is already reached");
    setNode("coverage", "done", true);
  } else {
    try {
      trace("S0b coverage check: does the lens list cover the whole decision?");
      const out = await jsonCall({ model: MODELS.sonnet, ...coveragePrompt(input, scope, lensList, maxAdd), max_tokens: 1500 }, trace, "S0b");
      run.coverage.covered = (Array.isArray(out?.covered) ? out.covered : []).map(String).filter((d) => COVERAGE_DIMENSIONS.includes(d));
      const raw = (Array.isArray(out?.added) ? out.added : []).filter((a) => a && String(a.question || "").trim() && COVERAGE_DIMENSIONS.includes(a.dimension));
      if (raw.length > maxAdd) trace(`S0b: ${raw.length - maxAdd} extra lenses dropped (limit)`);
      const prefix = isQuestion ? "Q" : "L";
      for (const a of raw.slice(0, maxAdd)) {
        // ids are assigned by code, never by the model
        const id = `${prefix}${lensList.length + 1}`;
        const lens = { id, name: String(a.title || a.dimension), asks: String(a.question), question: String(a.question), addedBy: "coverage", dimension: a.dimension };
        lensList.push(lens);
        registerLens(lens);
        run.coverage.added.push(id);
      }
      run.lensList = lensList;
      trace(`S0b done: ${run.coverage.covered.length} dimensions covered, ${run.coverage.added.length} lenses added`);
      setNode("coverage", "done", true);
    } catch (e) {
      run.coverage.error = e.message;
      trace(`S0b coverage check FAILED (${e.message}); continuing with the existing lenses`);
      setNode("coverage", "failed", true);
    }
  }

  // S1c with truncation handling: compact retry, then keep the complete options that were returned
  async function structureLens(lens, question, evidence, label) {
    try {
      const s = await jsonCall({ model: MODELS.sonnet, ...structurePrompt(scope, lens, question, evidence), max_tokens: 4000 }, trace, label);
      return { options: Array.isArray(s?.options) ? s.options : [], notFound: Array.isArray(s?.notFound) ? s.notFound.map(String) : [] };
    } catch (e) {
      if (!e.truncated) throw e;
      const rec = salvageOptions(e.partial);
      if (!rec.length) throw e;
      trace(`${label}: output cut off twice; recovered ${rec.length} complete option(s)`);
      return { options: rec, notFound: [`The model's answer was cut off; only ${rec.length} complete option(s) were recovered.`] };
    }
  }

  // ===== Phase A: S1, S1b, S1c, S2, S2b per lens =====
  const phaseA = (lens) => async () => {
    const L = run.lenses[lens.id];
    const question = lens.question;
    try {
      L.status = "running";
      setNode(`${lens.id}-research`, "running");
      trace(`${lens.id} S1 research: web search (max 4)`);
      let r1 = await searchCall({ ...researchPrompt(scope, lens, question), maxUses: 4 }, `${lens.id} S1`);
      trace(`${lens.id} S1 done: ${r1.searches} searches`);
      setNode(`${lens.id}-research`, "done", true);

      setNode(`${lens.id}-ledger`, "running");
      let evidence = buildEvidence(r1.content, lens.id, "advocate", run.ledger);
      let diag = diagnose(r1.content, r1.stopReason);
      if (evidence.length === 0) {
        trace(`${lens.id} S1b ledger: 0 cited evidence items (${diag}); retrying the research once`);
        r1 = await searchCall({ ...researchPrompt(scope, lens, question, RETRY_NUDGE), maxUses: 4 }, `${lens.id} S1 retry`);
        trace(`${lens.id} S1 retry done: ${r1.searches} searches`);
        evidence = buildEvidence(r1.content, lens.id, "advocate", run.ledger);
        diag = diagnose(r1.content, r1.stopReason);
      }
      run.ledger.push(...evidence);
      trace(`${lens.id} S1b ledger: ${evidence.length} evidence items with citations`);
      if (evidence.length === 0) {
        setNode(`${lens.id}-ledger`, "failed", true);
        L.status = "failed";
        L.note = `No cited evidence was returned by web search, even after one retry, so nothing can be verified. Diagnostic: ${diag}.`;
        trace(`${lens.id} failed: no cited evidence (${diag})`);
        failRest(lens.id);
        return;
      }
      setNode(`${lens.id}-ledger`, "done", true);

      setNode(`${lens.id}-check`, "running");
      trace(`${lens.id} S1c structure: Sonnet structures the evidence`);
      const structured = await structureLens(lens, question, evidence, `${lens.id} S1c`);
      L.options = structured.options.map((o) => checkOption(o, run.ledger, lens.id));
      L.notFound = structured.notFound;
      const claims = L.options.flatMap((o) => o.claims);
      const n = (s) => claims.filter((c) => c.status === s).length;
      trace(`${lens.id} S2 check: ${L.options.length} options, ${claims.length} claims (${n("VERIFIED")} verified, ${n("SINGLE-SOURCE")} single-source, ${claims.length - n("VERIFIED") - n("SINGLE-SOURCE")} unverified)`);
      if (!L.options.length) {
        L.status = "failed";
        L.note = "The model returned no options for this lens.";
        setNode(`${lens.id}-check`, "failed", true);
        failRest(lens.id);
        return;
      }
      await supportCheck(lens.id, L.options, `${lens.id} S2b`);
      trace(`${lens.id} S2b support check done`);
      L.status = "ok";
      setNode(`${lens.id}-check`, "done", true);
    } catch (e) {
      L.status = "failed";
      L.note = e.message;
      trace(`${lens.id} FAILED: ${e.message}`);
      for (const n of run.graph) if (n.lens === lens.id && n.status === "running") { n.status = "failed"; n.endedAt = iso(); }
      failRest(lens.id);
    }
    run.stats = computeStats(run);
    update();
  };
  await pool(lensList.map(phaseA), MAX_IN_FLIGHT);

  // ===== S3 source tags =====
  trace("S3 source tags");
  await tagSources("S3");
  update();

  // ===== Phase C: S4 devil's advocate, S4b repair =====
  const phaseC = (lens) => async () => {
    const L = run.lenses[lens.id];
    if (L.status !== "ok") return;
    const question = lens.question;
    const ledgerOf = () => run.ledger.filter((e) => e.lens === lens.id);
    setNode(`${lens.id}-devil`, "running");
    try {
      const top = provisionalTop(L.options, ledgerOf(), run.sources);
      const option = L.options[top.index];
      trace(`${lens.id} S4 devil's advocate: attacking "${option.title}"`);
      const { content, searches } = await searchCall({ ...devilSearchPrompt(scope, lens, option), maxUses: 2 }, `${lens.id} S4`);
      const devilEv = buildEvidence(content, lens.id, "devil", run.ledger);
      run.ledger.push(...devilEv);
      trace(`${lens.id} S4 done: ${searches} searches, ${devilEv.length} counter-evidence items`);

      let verdict = "holds";
      let reasons = [];
      let note = "";
      let modelVerdict = null;
      if (devilEv.length === 0) {
        note = "No cited counter-evidence was found, so the pick stands on the receipts it has.";
      } else {
        const s = await jsonCall({ model: MODELS.sonnet, ...devilStructurePrompt(scope, lens, option, devilEv), max_tokens: 2000 }, trace, `${lens.id} S4b-structure`);
        modelVerdict = s?.verdict;
        const byId = new Map(ledgerOf().map((e) => [e.id, e]));
        reasons = (Array.isArray(s?.reasons) ? s.reasons : []).map((r) => checkClaim(r, byId));
        const valid = reasons.filter((r) => r.status === "VERIFIED" || r.status === "SINGLE-SOURCE");
        // a devil's claim without receipts does not count: code downgrades the model's verdict
        if (!valid.length) {
          verdict = "holds";
          note = "The counter-arguments had no valid receipts, so they do not count.";
        } else verdict = ["holds", "weakened", "falls"].includes(modelVerdict) ? modelVerdict : "weakened";
      }
      L.devil = { optionTitle: option.title, verdict, modelVerdict, reasons, note };
      trace(`${lens.id} devil's advocate verdict: ${verdict}`);
      setNode(`${lens.id}-devil`, "done", true);
      await tagSources(`${lens.id} S3`);

      // S4b repair branch (max 1)
      if (verdict === "falls") {
        run.graph.push({ id: `${lens.id}-repair`, stage: "Repair", lens: lens.id, status: "repair", startedAt: iso(), endedAt: null });
        update();
        trace(`${lens.id} S4b repair: the pick fell, re-researching`);
        L.repair = { options: [], notFound: [], status: "contested", note: "" };
        try {
          const extra = `A devil's advocate found these problems with the option "${option.title}":\n${reasons.filter((r) => !r.status.startsWith("UNVERIFIED")).map((r) => "- " + r.text).join("\n")}\nFind better-supported alternatives, or evidence that resolves these problems.\n`;
          const r1 = await searchCall({ ...researchPrompt(scope, lens, question, extra), maxUses: 2 }, `${lens.id} repair`);
          const repEv = buildEvidence(r1.content, lens.id, "repair", run.ledger);
          run.ledger.push(...repEv);
          trace(`${lens.id} repair: ${r1.searches} searches, ${repEv.length} evidence items`);
          if (!repEv.length) {
            L.repair.note = "The repair search returned no cited evidence.";
          } else {
            const usable = ledgerOf().filter((e) => e.role !== "devil");
            const s = await structureLens(lens, question, usable, `${lens.id} repair-S1c`);
            const opts = s.options.map((o) => checkOption(o, run.ledger, lens.id));
            L.repair.options = opts;
            L.repair.notFound = s.notFound;
            await supportCheck(lens.id, opts, `${lens.id} repair-S2b`);
            await tagSources(`${lens.id} repair-S3`);
          }
        } catch (e) {
          L.repair.note = `Repair failed: ${e.message}`;
          trace(`${lens.id} repair FAILED: ${e.message}`);
        }
        // the repair holds only if its best option reaches a sane confidence (see DECISIONS.md)
        if (L.repair.options.length) {
          scoreLens(run, lens.id);
          const best = L.repair.options[0];
          L.repair.status = best.confidence >= REPAIR_MIN_CONFIDENCE ? "repaired" : "contested";
          if (L.repair.status === "contested") L.repair.note = `Best repaired option scored ${best.confidence}/100, below ${REPAIR_MIN_CONFIDENCE}.`;
        }
        L.status = L.repair.status === "repaired" ? "ok" : "contested";
        const rn = run.graph.find((x) => x.id === `${lens.id}-repair`);
        rn.endedAt = iso();
        rn.status = L.repair.options.length || L.repair.status === "repaired" ? "repair" : "failed";
        trace(`${lens.id} repair result: ${L.status}`);
      }
    } catch (e) {
      L.devil = { error: e.message, verdict: null, reasons: [], note: `Devil's advocate did not complete: ${e.message}` };
      trace(`${lens.id} devil's advocate FAILED: ${e.message}`);
      setNode(`${lens.id}-devil`, "failed", true);
    }
    run.stats = computeStats(run);
    update();
  };
  await pool(lensList.map(phaseC), MAX_IN_FLIGHT);

  // ===== S5 scoring + single-point-of-failure (code) =====
  trace("S5 scoring (code)");
  for (const lens of lensList) {
    const L = run.lenses[lens.id];
    if (L.options.length) {
      setNode(`${lens.id}-score`, "running");
      scoreLens(run, lens.id);
      setNode(`${lens.id}-score`, "done", true);
    } else failRest(lens.id);
  }
  run.stats = computeStats(run);
  trace(`S5 done: ${run.stats.loadBearing} load-bearing sources flagged`);
  update();

  // ===== S6 verdict (scored findings only, no raw web text) =====
  setNode("verdict", "running");
  try {
    const findings = {};
    const refs = new Set();
    const refType = new Map();
    for (const lens of lensList) {
      const L = run.lenses[lens.id];
      findings[lens.id] = {
        lens: lens.name,
        status: L.status,
        note: L.note || L.repair?.note || "",
        devilsAdvocate: L.devil && !L.devil.error ? { verdict: L.devil.verdict, attackedOption: L.devil.optionTitle } : "not completed",
        notFound: L.notFound,
        options: activeOptions(L).map((o, i) => {
          const ref = `${lens.id}-O${i + 1}`;
          refs.add(ref);
          refType.set(ref, o.type);
          const count = (s) => o.claims.filter((c) => c.status === s).length;
          return {
            ref,
            title: o.title,
            summary: o.summary,
            type: o.type,
            confidence: o.confidence,
            holdsIf: o.conditions,
            breaksIf: o.breaksIf,
            claims: { verified: count("VERIFIED"), singleSource: count("SINGLE-SOURCE"), unverified: o.claims.length - count("VERIFIED") - count("SINGLE-SOURCE") },
            flags: o.flags,
            loadBearingSources: o.loadBearing || [],
            ...(isQuestion ? { estimate: o.estimate } : {}),
          };
        }),
      };
    }
    const calls = isQuestion ? ["ANSWERED", "PARTIAL", "NOT FOUND"] : ["GO", "WAIT", "PIVOT"];
    const vp = isQuestion ? verdictQuestionPrompt(input, scope, findings, [...refs]) : verdictPrompt(input, scope, findings, [...refs]);
    const v = await jsonCall({ model: MODELS.sonnet, ...vp, max_tokens: 2000 }, trace, "S6");
    if (!calls.includes(v?.call)) throw new Error(`verdict call was not ${calls.join(", ")}`);
    const clean = (arr) =>
      (Array.isArray(arr) ? arr : []).map((x) => {
        const given = Array.isArray(x?.findingRefs) ? x.findingRefs.map(String) : [];
        const kept = given.filter((r) => refs.has(r));
        if (kept.length !== given.length) trace(`S6: dropped invalid findingRefs: ${given.filter((r) => !refs.has(r)).join(", ")}`);
        return { text: String(x?.text ?? ""), findingRefs: kept };
      });
    run.verdict = {
      call: v.call,
      headline: String(v.headline ?? ""),
      nextActions: clean(v.nextActions),
      tripwires: clean(v.tripwires),
      unverified: Array.isArray(v.unverified) ? v.unverified.map(String) : [],
    };
    if (isQuestion) {
      // an estimate survives only if it states a method and is backed by at least one INFERENCE finding
      let est = null;
      const e = v.estimate;
      if (e && typeof e === "object" && String(e.value ?? "").trim()) {
        const given = Array.isArray(e.findingRefs) ? e.findingRefs.map(String) : [];
        const kept = given.filter((r) => refs.has(r));
        const hasMethod = String(e.method ?? "").trim();
        const backed = kept.some((r) => refType.get(r) === "INFERENCE");
        if (hasMethod && backed) est = { value: String(e.value), range: String(e.range ?? ""), method: String(e.method), findingRefs: kept };
        else trace("S6: dropped the estimate (no method, or not backed by an INFERENCE finding)");
      }
      run.verdict.estimate = est;
    }
    setNode("verdict", "done", true);
    trace(`S6 verdict: ${run.verdict.call}`);
  } catch (e) {
    run.verdict = null;
    run.verdictError = e.message;
    setNode("verdict", "failed", true);
    trace(`S6 FAILED: ${e.message}`);
  }

  run.stats = computeStats(run);
  trace(`Done. ${run.stats.findings} claims, ${run.stats.searches} web searches used.`);
  update();
  return run;
}
