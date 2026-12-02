// UI wiring: input form, cost-confirm modal, trace log, rendering.
import { runResearch } from "./harness.js";
import { renderRun } from "./dashboard.js";

const form = document.getElementById("form");
const runBtn = document.getElementById("run");
const modal = document.getElementById("modal");
const traceEl = document.getElementById("trace");
const resultEl = document.getElementById("result");
const errEl = document.getElementById("error");

function trace(msg) {
  const line = document.createElement("div");
  line.textContent = `${new Date().toLocaleTimeString()}  ${msg}`;
  traceEl.append(line);
  traceEl.scrollTop = traceEl.scrollHeight;
}

function readInput() {
  const v = (id) => document.getElementById(id).value.trim();
  return { name: v("name"), description: v("description"), country: v("country") || "India", price: v("price"), budget: v("budget") };
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  errEl.textContent = "";
  const input = readInput();
  if (!input.name || !input.description) {
    errEl.textContent = "Product name and description are required.";
    return;
  }
  // human-in-the-loop: nothing is spent until the user confirms in this modal
  modal.hidden = false;
  document.getElementById("confirm").onclick = () => {
    modal.hidden = true;
    start(input);
  };
  document.getElementById("cancel").onclick = () => {
    modal.hidden = true;
  };
});

async function start(input) {
  runBtn.disabled = true;
  traceEl.replaceChildren();
  resultEl.replaceChildren();
  errEl.textContent = "";
  trace("Run started");
  try {
    await runResearch(input, { trace, update: (run) => renderRun(run, resultEl) });
  } catch (e) {
    errEl.textContent = "Run failed: " + e.message;
    trace("RUN FAILED: " + e.message);
  } finally {
    runBtn.disabled = false;
  }
}
