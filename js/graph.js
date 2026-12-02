// Live harness step graph. Columns = stages, rows = lenses. Repair nodes show up as dashed branches.
import { lensesOf } from "./prompts.js";

const STAGES = ["Scope", "Coverage", "Research", "Ledger", "Check", "Devil", "Repair", "Score", "Verdict"];
const STAGE_LABEL = { Devil: "Devil's advocate", Coverage: "Coverage check" };

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function renderGraph(run, root) {
  root.replaceChildren();
  const grid = el("div", "graph");
  STAGES.forEach((s, i) => {
    const h = el("div", "g-head", STAGE_LABEL[s] || s);
    h.style.gridColumn = String(i + 2);
    h.style.gridRow = "1";
    grid.append(h);
  });
  const LENSES = lensesOf(run);
  LENSES.forEach((l, i) => {
    const lab = el("div", "g-lens", l.id);
    lab.title = l.name;
    lab.style.gridColumn = "1";
    lab.style.gridRow = String(i + 2);
    grid.append(lab);
  });
  const mid = Math.ceil(LENSES.length / 2) + 1;
  for (const n of run.graph) {
    const col = STAGES.indexOf(n.stage) + 2;
    const row = n.lens ? LENSES.findIndex((l) => l.id === n.lens) + 2 : mid;
    const box = el("div", `g-node ${n.status}${n.stage === "Repair" ? " branch" : ""}`, n.status);
    box.title = `${n.id}: ${n.status}${n.startedAt ? " · started " + new Date(n.startedAt).toLocaleTimeString() : ""}${n.endedAt ? " · ended " + new Date(n.endedAt).toLocaleTimeString() : ""}`;
    box.style.gridColumn = String(col);
    box.style.gridRow = String(row);
    grid.append(box);
  }
  root.append(grid);
}
