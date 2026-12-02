// UI wiring: smart intake, (hidden) manual form, modal confirmations, tabs, trace log, save/load/download.
import { runResearch, parseJson } from "./harness.js";
import { MODELS, intakePrompt } from "./prompts.js";
import { scrubIdentity } from "./checker.js";
import { animate, initMotion } from "./motion.js";
import { renderOverview, renderLenses, renderEvidence, renderReceipts, renderStrip } from "./dashboard.js";

const KEY = "launchReceipts.lastRun";
const $ = (id) => document.getElementById(id);
const form = $("form");
const runBtn = $("run");
const traceEl = $("trace");
const errEl = $("error");
const dlBtn = $("download");
const stripEl = $("run-strip");
let running = false;

let current = null; // the Run being shown
let label = "Live run";
let tab = "overview";
let mode = "launch";

// ----- modal (in-page, never window.confirm) -----
function askModal({ title, body, yes, no }) {
  return new Promise((resolve) => {
    $("modal-title").textContent = title;
    $("modal-body").textContent = body;
    $("confirm").textContent = yes;
    $("cancel").textContent = no;
    $("modal").hidden = false;
    const done = (v) => {
      $("modal").hidden = true;
      resolve(v);
    };
    $("confirm").onclick = () => done(true);
    $("cancel").onclick = () => done(false);
  });
}

// ----- tabs -----
function renderActive() {
  if (!current) return;
  const motion = (id) => animate($(id), `${current.id}:${tab}`);
  if (tab === "overview") {
    renderOverview(current, $("result"), label);
    motion("result");
  } else if (tab === "lenses") {
    renderLenses(current, $("lenses"));
    motion("lenses");
  } else if (tab === "evidence") {
    renderEvidence(current, $("evidence"));
    motion("evidence");
  } else if (tab === "harness") import("./graph.js").then((g) => g.renderGraph(current, $("graph")));
  else renderReceipts(current, $("receipts"));
}
function showTab(name) {
  tab = name;
  for (const b of document.querySelectorAll(".tabs button[data-tab]")) b.classList.toggle("on", b.dataset.tab === name);
  for (const p of document.querySelectorAll(".panel")) p.hidden = p.id !== "tab-" + name;
  renderActive();
}
for (const b of document.querySelectorAll(".tabs button[data-tab]")) b.onclick = () => showTab(b.dataset.tab);

function trace(msg) {
  const line = document.createElement("div");
  line.textContent = `${new Date().toLocaleTimeString()}  ${msg}`;
  traceEl.append(line);
  traceEl.scrollTop = traceEl.scrollHeight;
}

// ----- save / load / download -----
function save(run) {
  try {
    localStorage.setItem(KEY, JSON.stringify(run));
  } catch (e) {
    trace("Could not save the run to localStorage: " + e.message);
  }
}
dlBtn.onclick = () => {
  if (!current) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(current, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `launch-receipts-${current.id}.json`;
  a.click();
  URL.revokeObjectURL(url);
};

const looksLikeRun = (j) => j && typeof j === "object" && j.input && j.lenses && Array.isArray(j.ledger);

// On open: show data/demo-run.json if it exists (a real saved run), else the last run saved in this browser.
async function loadSaved() {
  try {
    const r = await fetch("/data/demo-run.json", { cache: "no-store" });
    if (r.ok) {
      const j = await r.json();
      if (looksLikeRun(j)) {
        current = j;
        label = "Saved run";
        dlBtn.hidden = false;
        renderActive();
        return;
      }
    }
  } catch {
    /* no demo run file: fall through */
  }
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return;
    const j = JSON.parse(raw);
    if (!looksLikeRun(j)) return;
    current = j;
    label = "Saved run";
    dlBtn.hidden = false;
    renderActive();
  } catch {
    /* unreadable saved run: ignore */
  }
}

// ----- manual form (kept as a fallback, hidden by default) -----
function setMode(m) {
  mode = m;
  for (const b of document.querySelectorAll(".modes button")) b.classList.toggle("on", b.dataset.mode === m);
  $("fields-launch").hidden = m !== "launch";
  $("fields-question").hidden = m !== "question";
}
for (const b of document.querySelectorAll(".modes button")) b.onclick = () => setMode(b.dataset.mode);

function readInput() {
  const v = (id) => $(id).value.trim();
  if (mode === "question") return { mode: "question", question: v("question"), context: v("qcontext"), decision: v("qdecision") };
  return { mode: "launch", name: v("name"), description: v("description"), country: v("country") || "India", price: v("price"), budget: v("budget") };
}

function showManual(prefill) {
  form.hidden = false;
  if (prefill) {
    setMode(prefill.mode);
    if (prefill.mode === "question") {
      $("question").value = prefill.question || "";
      $("qcontext").value = prefill.context || "";
      $("qdecision").value = prefill.decision || "";
    } else {
      $("name").value = prefill.name || "";
      $("description").value = prefill.description || "";
      $("country").value = prefill.country || "India";
      $("price").value = prefill.price || "";
      $("budget").value = prefill.budget || "";
    }
  }
}
$("manual-toggle").onclick = () => {
  if (form.hidden) showManual(null);
  else form.hidden = true;
};

// human-in-the-loop: nothing is spent until the user confirms
async function confirmAndStart(input) {
  errEl.textContent = "";
  if (input.mode === "question" ? !input.question : !input.name || !input.description) {
    errEl.textContent = input.mode === "question" ? "The question is required." : "Product name and description are required.";
    return;
  }
  const ok = await askModal({
    title: "Confirm live run",
    body: "This run makes real, paid API calls: up to ~50 web searches (hard cap 50; it asks before going further) plus up to ~70 model calls across up to 8 lenses, about $1–4. Nothing is spent until you confirm.",
    yes: "Spend and run",
    no: "Cancel",
  });
  if (ok) start(input);
}
form.addEventListener("submit", (e) => {
  e.preventDefault();
  confirmAndStart(readInput());
});

// ----- smart intake -----
let intake = null;
const answers = {}; // id -> {q, answer}

for (const c of document.querySelectorAll(".ichip")) c.onclick = () => ($("intake-box").value = c.dataset.text);

async function callHaiku(system, user, max_tokens) {
  const r = await fetch("/api/claude", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: MODELS.haiku, system, max_tokens, messages: [{ role: "user", content: user }] }),
  });
  const data = await r.json().catch(() => ({ error: `non-JSON response (HTTP ${r.status})` }));
  if (!r.ok || data.error) throw new Error(typeof data.error === "string" ? data.error : JSON.stringify(data.error));
  if (data.stop_reason === "max_tokens") throw new Error("the intake answer was cut off");
  return (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
}

$("intake-go").onclick = async () => {
  const rawText = $("intake-box").value.trim();
  // identity firewall: the intake model never sees descriptions of a person's identity
  const fw = scrubIdentity(rawText);
  const text = fw.text;
  if (!rawText || !text) {
    $("intake-status").textContent = "Type what you want to research first.";
    return;
  }
  $("intake-go").disabled = true;
  $("intake-review").hidden = true;
  $("intake-status").textContent = `${fw.removed.length ? `Identity firewall: removed ${fw.removed.length} item(s). ` : ""}Reading your request...`;
  for (const k of Object.keys(answers)) delete answers[k];
  try {
    const p = intakePrompt(text);
    const out = parseJson(await callHaiku(p.system, p.user, 1200));
    if (!["launch", "question"].includes(out?.mode) || !out.fields || typeof out.fields !== "object") throw new Error("the intake answer had the wrong shape");
    if (out.mode === "launch" ? !out.fields.product : !out.fields.question) throw new Error("the intake answer was missing the core field");
    out.questions = (Array.isArray(out.questions) ? out.questions : [])
      .filter((q) => q && q.q && Array.isArray(q.options) && q.options.length)
      .slice(0, 3)
      .map((q, i) => ({ id: String(q.id || `q${i}`), q: String(q.q), options: q.options.slice(0, 4).map(String) }));
    intake = out;
    $("intake-status").textContent = fw.removed.length ? `Identity firewall: removed ${fw.removed.length} item(s).` : "";
    renderReview();
  } catch (e) {
    intake = null;
    $("intake-status").textContent = `I could not read that automatically (${e.message}). Please fill in the details below.`;
    showManual(null);
    if (text) {
      setMode("question");
      $("question").value = text;
    }
  } finally {
    $("intake-go").disabled = false;
  }
};

function renderReview() {
  $("intake-understood").value = intake.understood || "";
  const box = $("intake-questions");
  box.replaceChildren();
  for (const q of intake.questions) {
    const g = document.createElement("div");
    g.className = "mcq";
    const t = document.createElement("div");
    t.className = "mcq-q";
    t.textContent = q.q;
    const opts = document.createElement("div");
    opts.className = "opts";
    const other = document.createElement("input");
    other.className = "other";
    other.placeholder = "Type your own answer";
    other.hidden = true;
    const pick = (btn, value) => {
      for (const b of opts.querySelectorAll("button")) b.classList.remove("on");
      btn.classList.add("on");
      other.hidden = value !== null;
      if (value === null) {
        other.focus();
        answers[q.id] = { q: q.q, answer: other.value.trim() };
      } else answers[q.id] = { q: q.q, answer: value };
    };
    for (const o of q.options) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "opt";
      b.textContent = o;
      b.onclick = () => pick(b, o);
      opts.append(b);
    }
    const ob = document.createElement("button");
    ob.type = "button";
    ob.className = "opt";
    ob.textContent = "Other";
    ob.onclick = () => pick(ob, null);
    opts.append(ob);
    other.oninput = () => (answers[q.id] = { q: q.q, answer: other.value.trim() });
    g.append(t, opts, other);
    box.append(g);
  }
  $("intake-review").hidden = false;
}

// fields + answers merged into the input the existing pipeline expects
function buildInput() {
  const f = intake.fields || {};
  const ans = Object.entries(answers).filter(([, a]) => a.answer).map(([id, a]) => ({ id, ...a }));
  const edited = $("intake-understood").value.trim();
  const changed = edited && edited !== (intake.understood || "");
  if (intake.mode === "question") {
    let decision = f.decision || "";
    const ctx = [f.context || ""];
    for (const a of ans) {
      if (a.id === "decision") decision = a.answer;
      else ctx.push(a.id === "country" ? a.answer : `${a.q} ${a.answer}`);
    }
    return { mode: "question", question: changed ? edited : f.question || edited, context: ctx.filter(Boolean).join("; "), decision };
  }
  let country = f.country || "India";
  let price = f.price || "";
  let budget = f.budget || "";
  const extra = [];
  for (const a of ans) {
    if (a.id === "country") country = a.answer;
    else if (a.id === "price") price = a.answer;
    else if (a.id === "budget") budget = a.answer;
    else extra.push(`${a.q} ${a.answer}`);
  }
  const description = [changed ? edited : f.description || edited, ...extra].filter(Boolean).join(". ");
  return { mode: "launch", name: f.product, description, country, price, budget };
}

$("intake-run").onclick = () => {
  if (intake) confirmAndStart(buildInput());
};

async function start(input) {
  runBtn.disabled = true;
  $("intake-run").disabled = true;
  running = true;
  dlBtn.hidden = true;
  traceEl.replaceChildren();
  errEl.textContent = "";
  label = "Live run";
  showTab("harness");
  trace("Run started");
  try {
    const run = await runResearch(input, {
      trace,
      update: (r) => {
        current = r;
        renderActive();
        if (running) {
          stripEl.hidden = false;
          renderStrip(r, stripEl);
        }
      },
      confirmMore: (used) =>
        askModal({
          title: "Search budget reached",
          body: `Search budget reached (${used} web searches used). Continue with 20 more?`,
          yes: "Continue with 20 more",
          no: "Stop here",
        }),
    });
    current = run;
    save(run);
    dlBtn.hidden = false;
    showTab("overview");
  } catch (e) {
    errEl.textContent = "Run failed: " + e.message;
    trace("RUN FAILED: " + e.message);
  } finally {
    runBtn.disabled = false;
    $("intake-run").disabled = false;
    running = false;
    stripEl.hidden = true;
  }
}

initMotion();
loadSaved();
