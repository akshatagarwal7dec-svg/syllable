// UI wiring: input form, modal confirmations, tabs, trace log, save/load/download.
import { runResearch } from "./harness.js";
import { renderRun, renderReceipts, renderStrip } from "./dashboard.js";
import { renderGraph } from "./graph.js";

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
let tab = "dashboard";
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
  if (tab === "dashboard") renderRun(current, $("result"), label);
  else if (tab === "harness") renderGraph(current, $("graph"));
  else renderReceipts(current, $("receipts"));
}
function showTab(name) {
  tab = name;
  for (const b of document.querySelectorAll(".tabs button")) b.classList.toggle("on", b.dataset.tab === name);
  for (const p of document.querySelectorAll(".panel")) p.hidden = p.id !== "tab-" + name;
  renderActive();
}
for (const b of document.querySelectorAll(".tabs button")) b.onclick = () => showTab(b.dataset.tab);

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

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errEl.textContent = "";
  const input = readInput();
  if (input.mode === "question" ? !input.question : !input.name || !input.description) {
    errEl.textContent = input.mode === "question" ? "The question is required." : "Product name and description are required.";
    return;
  }
  // human-in-the-loop: nothing is spent until the user confirms
  const ok = await askModal({
    title: "Confirm live run",
    body: "This run makes real, paid API calls: up to ~50 web searches (hard cap 50; it asks before going further) plus up to ~70 model calls across up to 8 lenses, about $1–4. Nothing is spent until you confirm.",
    yes: "Spend and run",
    no: "Cancel",
  });
  if (ok) start(input);
});

async function start(input) {
  runBtn.disabled = true;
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
    showTab("dashboard");
  } catch (e) {
    errEl.textContent = "Run failed: " + e.message;
    trace("RUN FAILED: " + e.message);
  } finally {
    runBtn.disabled = false;
    running = false;
    stripEl.hidden = true;
  }
}

// empty state: two examples that fill the form
for (const b of document.querySelectorAll(".example")) {
  b.onclick = () => {
    if (b.dataset.example === "launch") {
      setMode("launch");
      $("name").value = "handmade soy candles";
      $("description").value = "Handmade soy candles";
      $("country").value = "India";
      $("price").value = "";
      $("budget").value = "";
      $("name").focus();
    } else {
      setMode("question");
      $("question").value = "What share of people in tier-3 Indian cities visit cafes regularly?";
      $("qcontext").value = "";
      $("qdecision").value = "Should I open a cafe in a tier-3 city?";
      $("question").focus();
    }
  };
}

loadSaved();
