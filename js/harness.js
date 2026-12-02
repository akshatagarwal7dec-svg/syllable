// Orchestrator. Stages S0, S1, S1b, S1c, S2 (Step 2). Every model call does one narrow job.
import { MODELS, LENSES, scopePrompt, researchPrompt, structurePrompt } from "./prompts.js";
import { buildEvidence } from "./ledger.js";
import { checkOption } from "./checker.js";

const MAX_IN_FLIGHT = 3;
const WEB_SEARCH = "web_search_20250305";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

// one narrow JSON call, no tools. On a parse failure retry once with "Return valid JSON only."
async function jsonCall({ model, system, user, max_tokens }, trace, label) {
  const messages = [{ role: "user", content: user }];
  const data = await withRetry(() => callClaude({ model, system, messages, max_tokens }), trace, label);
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
          messages: [...messages, { role: "assistant", content: text || "(empty)" }, { role: "user", content: "Return valid JSON only." }],
        }),
      trace,
      label
    );
    return parseJson(textOf(again));
  }
}

// web search call; continues if the API pauses a long turn (max 2 continuations)
async function searchCall({ system, user, maxUses }, trace, label) {
  const tools = [{ type: WEB_SEARCH, name: "web_search", max_uses: maxUses }];
  let messages = [{ role: "user", content: user }];
  const blocks = [];
  let searches = 0;
  for (let i = 0; i < 3; i++) {
    const data = await withRetry(
      () => callClaude({ model: MODELS.sonnet, system, messages, max_tokens: 4000, tools }),
      trace,
      label
    );
    searches += data.usage?.server_tool_use?.web_search_requests || 0;
    blocks.push(...(data.content || []));
    if (data.stop_reason !== "pause_turn") break;
    trace?.(`${label}: turn paused by API, continuing`);
    messages = [{ role: "user", content: user }, { role: "assistant", content: blocks }];
  }
  return { content: blocks, searches };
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

export function computeStats(run) {
  const s = { findings: 0, verified: 0, singleSource: 0, unverified: 0, beliefs: 0, conflicts: 0, loadBearing: 0, searches: run.stats.searches };
  for (const l of Object.values(run.lenses)) {
    for (const o of l.options || []) {
      for (const c of o.claims) {
        s.findings++;
        if (c.status === "VERIFIED") s.verified++;
        else if (c.status === "SINGLE-SOURCE") s.singleSource++;
        else s.unverified++;
        if (o.type === "BELIEF") s.beliefs++;
      }
    }
  }
  return s;
}

// hooks: { trace(msg), update(run) }
export async function runResearch(input, hooks = {}) {
  const trace = hooks.trace || (() => {});
  const update = hooks.update || (() => {});
  const run = {
    id: "run-" + Date.now().toString(36),
    createdAt: new Date().toISOString(),
    input,
    scope: null,
    ledger: [],
    lenses: {},
    sources: {},
    verdict: null,
    stats: { findings: 0, verified: 0, singleSource: 0, unverified: 0, beliefs: 0, conflicts: 0, loadBearing: 0, searches: 0 },
    graph: [],
  };
  for (const l of LENSES) run.lenses[l.id] = { options: [], devil: null, repair: null, status: "pending", notFound: [], note: "" };

  // S0 scope
  trace("S0 scope: asking Sonnet for assumptions and one question per lens");
  const p0 = scopePrompt(input);
  const scope = await jsonCall({ model: MODELS.sonnet, ...p0, max_tokens: 1500 }, trace, "S0");
  const missing = LENSES.filter((l) => !scope?.lensQuestions?.[l.id]);
  if (missing.length) throw new Error(`S0 scope did not return questions for: ${missing.map((l) => l.id).join(", ")}`);
  if (!Array.isArray(scope.assumptions)) scope.assumptions = [];
  run.scope = scope;
  trace(`S0 done: ${scope.assumptions.length} assumptions`);
  update(run);

  const lensTask = (lens) => async () => {
    const L = run.lenses[lens.id];
    const question = scope.lensQuestions[lens.id];
    try {
      L.status = "running";
      update(run);

      // S1 advocate research
      trace(`${lens.id} S1 research: web search (max 4)`);
      const p1 = researchPrompt(scope, lens, question);
      const { content, searches } = await searchCall({ ...p1, maxUses: 4 }, trace, `${lens.id} S1`);
      run.stats.searches += searches;
      trace(`${lens.id} S1 done: ${searches} searches`);

      // S1b ledger (code)
      const evidence = buildEvidence(content, lens.id, "advocate", run.ledger);
      run.ledger.push(...evidence);
      trace(`${lens.id} S1b ledger: ${evidence.length} evidence items with citations`);
      if (evidence.length === 0) {
        L.status = "failed";
        L.note = "No cited evidence was returned by web search, so nothing can be verified.";
        trace(`${lens.id} failed: no cited evidence`);
        update(run);
        return;
      }

      // S1c structure
      trace(`${lens.id} S1c structure: Sonnet structures the evidence`);
      const p2 = structurePrompt(scope, lens, question, evidence);
      const structured = await jsonCall({ model: MODELS.sonnet, ...p2, max_tokens: 3500 }, trace, `${lens.id} S1c`);
      const rawOptions = Array.isArray(structured?.options) ? structured.options : [];

      // S2 receipt check (code)
      L.options = rawOptions.map((o) => checkOption(o, run.ledger, lens.id));
      L.notFound = Array.isArray(structured?.notFound) ? structured.notFound.map(String) : [];
      L.status = L.options.length ? "ok" : "failed";
      if (!L.options.length) L.note = "The model returned no options for this lens.";
      const claims = L.options.flatMap((o) => o.claims);
      const count = (s) => claims.filter((c) => c.status === s).length;
      trace(
        `${lens.id} S2 check: ${L.options.length} options, ${claims.length} claims ` +
          `(${count("VERIFIED")} verified, ${count("SINGLE-SOURCE")} single-source, ${claims.length - count("VERIFIED") - count("SINGLE-SOURCE")} unverified)`
      );
    } catch (e) {
      L.status = "failed";
      L.note = e.message;
      trace(`${lens.id} FAILED: ${e.message}`);
    }
    run.stats = computeStats(run);
    update(run);
  };

  await pool(LENSES.map(lensTask), MAX_IN_FLIGHT);
  run.stats = computeStats(run);
  trace(`Done. ${run.stats.findings} claims, ${run.stats.searches} web searches used.`);
  update(run);
  return run;
}
