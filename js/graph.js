// Live harness step graph. Columns = stages, rows = lenses. Square status cells, thin connector lines,
// repair nodes as an offset dashed branch. Hover shows the model and the real duration. Presentation only.
import { lensesOf } from "./prompts.js";

const STAGES = ["Scope", "Coverage", "Research", "Ledger", "Check", "Devil", "Repair", "Score", "Verdict"];
const STAGE_LABEL = { Devil: "Devil's advocate", Coverage: "Coverage check" };
const STAGE_MODEL = {
  Scope: "claude-sonnet-5-5",
  Coverage: "claude-sonnet-5-5",
  Research: "claude-sonnet-5-5 with web search",
  Ledger: "code (no model)",
  Check: "claude-sonnet-5-5 structures, code checks receipts, claude-haiku-5-5 checks support",
  Devil: "claude-sonnet-5-5 with web search",
  Repair: "claude-sonnet-5-5 with web search",
  Score: "code (no model)",
  Verdict: "claude-sonnet-5-5",
};

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function duration(n) {
  if (!n.startedAt) return "not started";
  if (!n.endedAt) return "running";
  return `${((new Date(n.endedAt) - new Date(n.startedAt)) / 1000).toFixed(1)} s`;
}

const seenDone = new Set(); // cells that already settled, so only newly finished cells animate

export function renderGraph(run, root) {
  root.replaceChildren();
  const lenses = lensesOf(run);
  const grid = el("div", "graph");
  STAGES.forEach((s, i) => {
    const h = el("div", "g-head", STAGE_LABEL[s] || s);
    h.style.gridColumn = String(i + 2);
    h.style.gridRow = "1";
    grid.append(h);
  });
  lenses.forEach((l, i) => {
    const row = String(i + 2);
    const line = el("div", "g-line");
    line.style.gridColumn = `2 / span ${STAGES.length}`;
    line.style.gridRow = row;
    grid.append(line);
    const lab = el("div", "g-lens", l.id);
    lab.title = l.name;
    lab.style.gridColumn = "1";
    lab.style.gridRow = row;
    grid.append(lab);
  });
  const mid = Math.ceil(Math.max(lenses.length, 1) / 2) + 1;
  for (const n of run.graph) {
    const col = STAGES.indexOf(n.stage) + 2;
    const row = n.lens ? lenses.findIndex((l) => l.id === n.lens) + 2 : mid;
    if (col < 2 || row < 2) continue;
    const label = STAGE_LABEL[n.stage] || n.stage;
    const fresh = n.status === "done" && !seenDone.has(run.id + n.id);
    if (fresh) seenDone.add(run.id + n.id);
    const box = el("div", `g-node ${n.status}${n.stage === "Repair" ? " branch" : ""}${fresh ? " fresh" : ""}`, n.status);
    box.title = `${label}${n.lens ? " · " + n.lens : ""}\nModel: ${STAGE_MODEL[n.stage] || "unknown"}\nDuration: ${duration(n)}`;
    box.style.gridColumn = String(col);
    box.style.gridRow = String(row);
    grid.append(box);
  }
  root.append(grid);
}
