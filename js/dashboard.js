// Renders a Run object. DOM nodes only (no innerHTML), so model text can never inject markup.
import { lensesOf } from "./prompts.js";
import { activeOptions } from "./scoring.js";

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const statusClass = (s) => (s.startsWith("VERIFIED") ? "verified" : s.startsWith("SINGLE") ? "single" : "unverified");
const chip = (text, cls) => el("span", "chip " + (cls || ""), text);

function list(title, items, cls) {
  const box = el("div", "cond " + cls);
  box.append(el("h5", "", title));
  const ul = el("ul");
  for (const i of items) ul.append(el("li", "", i));
  if (!items.length) ul.append(el("li", "muted", "missing"));
  box.append(ul);
  return box;
}

function sourceChip(cit, sources) {
  const a = el("a", "chip src", cit.domain);
  a.href = cit.url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  const tag = sources[cit.domain]?.tag;
  const wrap = el("span");
  wrap.append(a);
  if (tag) {
    const t = chip(tag === "unknown" ? "tag unknown" : "possible " + tag + " incentive", "tag " + tag);
    if (tag === "official" || tag === "independent") t.textContent = tag;
    t.title = sources[cit.domain].reason || "";
    wrap.append(t);
  }
  return wrap;
}

function claimBox(c, byId, sources) {
  const box = el("div", "claim");
  const head = el("div", "claim-head");
  head.append(chip(c.status, statusClass(c.status)), el("span", "", c.text));
  box.append(head);
  for (const f of c.flags) box.append(chip(f, "warn"));
  if (c.support !== undefined) {
    const s = c.support === null || c.support === "unchecked" ? "unchecked (support check failed)" : c.support;
    box.append(el("div", "small", `Support check: ${s}${c.supportReason ? " · " + c.supportReason : ""}`));
  }
  if (c.evidenceIds.length) box.append(el("div", "muted small", "Evidence: " + c.evidenceIds.join(", ")));
  for (const id of c.evidenceIds) {
    const ev = byId.get(id);
    if (!ev) {
      box.append(el("div", "quote unverified-q", `${id}: no such evidence in this lens`));
      continue;
    }
    for (const cit of ev.citations) {
      const q = el("div", "quote");
      q.append(el("div", "", "“" + cit.cited_text + "”"));
      const src = el("div", "small");
      src.append(sourceChip(cit, sources), el("span", "muted", cit.page_age ? ` · ${cit.page_age}` : " · date unknown"));
      q.append(src);
      box.append(q);
    }
  }
  return box;
}

function receiptsFor(option, byId, sources) {
  const d = el("details", "acc");
  d.append(el("summary", "", `Receipts (${option.claims.length} claims)`));
  for (const c of option.claims) d.append(claimBox(c, byId, sources));
  if (!option.claims.length) d.append(el("div", "muted", "This option has no claims, so it has no receipts."));
  return d;
}

function devilAcc(L, byId, sources) {
  const dv = L.devil;
  const d = el("details", "acc devil");
  const label = dv.error ? "did not complete" : dv.verdict;
  d.append(el("summary", "", `Devil's advocate: ${label}`));
  if (dv.optionTitle) d.append(el("p", "muted small", `Attacked option: ${dv.optionTitle}`));
  if (dv.note) d.append(el("p", "small", dv.note));
  for (const r of dv.reasons || []) d.append(claimBox(r, byId, sources));
  return d;
}

function meter(option) {
  const wrap = el("div", "meter");
  const bar = el("div", "bar");
  const fill = el("div", "fill");
  fill.style.width = `${option.confidence ?? 0}%`;
  bar.append(fill);
  const p = option.scoreParts;
  wrap.title = p ? `support ${p.support}/45 · source spread ${p.spread}/20 · source quality ${p.quality}/15 · devil's advocate ${p.devil}/20 · penalties −${p.penalty}` : "";
  wrap.append(bar, el("span", "mnum", String(option.confidence ?? "?")), el("span", "muted small", " confidence"));
  return wrap;
}

function optionCard(option, ctx, rank, isRepair) {
  const { L, byId, sources } = ctx;
  const card = el("article", "card");
  const top = el("div", "card-top");
  top.append(chip(option.type, "type"), el("h4", "", option.title || "(untitled)"));
  card.append(top, el("p", "", option.summary), meter(option));

  const chips = el("div", "chips");
  if (rank === 0 && !isRepair) chips.append(chip("Top pick", "type"));
  const n = (s) => option.claims.filter((c) => c.status === s).length;
  const unv = option.claims.filter((c) => c.status.startsWith("UNVERIFIED")).length;
  if (n("VERIFIED")) chips.append(chip(`Verified ${n("VERIFIED")}`, "verified"));
  if (n("SINGLE-SOURCE")) chips.append(chip(`Single-source ${n("SINGLE-SOURCE")}`, "single"));
  if (unv) chips.append(chip(`Unverified ${unv}`, "unverified"));
  if (option.tested) {
    if (isRepair) chips.append(chip(L.repair.status === "repaired" ? "Fell → Repaired" : "Repair attempt did not hold", L.repair.status === "repaired" ? "verified" : "unverified"));
    else if (L.devil?.verdict === "holds") chips.append(chip("Survived devil's advocate", "verified"));
    else if (L.devil?.verdict === "weakened") chips.append(chip("Weakened by devil's advocate", "single"));
    else if (L.devil?.verdict === "falls") chips.append(chip("Fell to devil's advocate", "unverified"));
  }
  for (const f of option.flags) chips.append(chip(f, "warn"));
  for (const d of option.loadBearing || []) chips.append(chip(`LOAD-BEARING: ${d}`, "unverified"));
  card.append(chips);

  const cols = el("div", "cols");
  cols.append(list("Holds if", option.conditions, "holds"), list("Breaks if", option.breaksIf, "breaks"));
  card.append(cols, receiptsFor(option, byId, sources));
  if (option.tested && !isRepair && L.devil && !L.repair) card.append(devilAcc(L, byId, sources));
  return card;
}

const CALL_CLASS = { GO: "verified", WAIT: "single", PIVOT: "unverified", ANSWERED: "verified", PARTIAL: "single", "NOT FOUND": "unverified" };

export function renderRun(run, root, label = "Live run") {
  root.replaceChildren();
  const stats = run.stats;

  // hero
  const hero = el("section", "hero");
  hero.append(el("div", "muted small", `${label} · ${new Date(run.createdAt).toLocaleString()}`));
  if (run.verdict) {
    hero.append(el("span", `call ${CALL_CLASS[run.verdict.call]}`, run.verdict.call));
    hero.append(el("div", "headline", run.verdict.headline));
  } else if (run.verdictError) {
    hero.append(el("div", "err", `Verdict unavailable: ${run.verdictError}`));
  } else {
    hero.append(el("div", "muted", "Verdict pending..."));
  }
  const isQ = run.mode === "question";
  if (isQ && run.verdict) {
    const est = run.verdict.estimate;
    const box = el("div", "estimate");
    if (est) {
      box.append(el("div", "small", "ESTIMATE · INFERENCE, NOT A FACT"));
      box.append(el("div", "est-val", est.value));
      if (est.range) box.append(el("div", "muted", `Range: ${est.range}`));
      box.append(el("div", "small", `Method: ${est.method}`));
      est.findingRefs.forEach((r) => box.append(chip(r, "type")));
    } else box.append(el("div", "muted", "No estimate: nothing backs one."));
    hero.append(box);
  }
  hero.append(el("h2", "", isQ ? run.input.question : run.input.name));
  hero.append(el("p", "muted", isQ ? [run.input.context, run.input.decision && `Decision: ${run.input.decision}`].filter(Boolean).join(" · ") : `${run.input.description} · ${run.input.country}`));
  root.append(hero);

  // stat tiles
  const tiles = el("section", "tiles");
  for (const [lab, v] of [["Findings", stats.findings], ["Verified", stats.verified], ["Beliefs", stats.beliefs], ["Possible conflicts", stats.conflicts], ["Load-bearing sources", stats.loadBearing], ["Searches used", stats.searches]]) {
    const t = el("div", "tile");
    t.append(el("div", "num", String(v)), el("div", "muted small", lab));
    tiles.append(t);
  }
  root.append(tiles);

  // process strip
  const strip = el("div", "strip");
  ["Research", "Devil's advocate", "Receipts"].forEach((s, i) => {
    if (i) strip.append(el("span", "op", "+"));
    strip.append(el("span", "step", s));
  });
  strip.append(el("span", "op", "="), el("span", "step dark", "Decision"));
  root.append(strip);

  if (run.scope) {
    const sc = el("section", "assump");
    sc.append(el("h3", "", "Assumptions"));
    const ul = el("ul");
    for (const a of run.scope.assumptions) ul.append(el("li", "", a));
    if (!run.scope.assumptions.length) ul.append(el("li", "muted", "none stated"));
    sc.append(ul);
    if (run.coverage) {
      const cv = run.coverage;
      sc.append(el("p", "muted small", cv.error ? `Coverage check failed: ${cv.error}` : `Coverage check: covered ${cv.covered.join(", ") || "nothing listed"}; added ${cv.added.length} lens${cv.added.length === 1 ? "" : "es"}.`));
    }
    root.append(sc);
  }

  // lens sections
  lensesOf(run).forEach((lens, i) => {
    const L = run.lenses[lens.id];
    if (!L) return;
    const byId = new Map(run.ledger.filter((e) => e.lens === lens.id).map((e) => [e.id, e]));
    const ctx = { L, byId, sources: run.sources };
    const sec = el("section", "lens");
    const h = el("h3");
    h.append(el("span", "idx", String(i + 1).padStart(2, "0")), document.createTextNode(" " + lens.name));
    if (lens.addedBy === "coverage") h.append(chip("Added by coverage check", "warn"));
    if (L.status === "failed") h.append(chip("failed", "unverified"));
    if (L.status === "contested") h.append(chip("CONTESTED", "unverified"));
    sec.append(h);
    const lq = lens.question || run.scope?.lensQuestions?.[lens.id];
    if (lq) sec.append(el("p", "muted small", lq));
    if (L.note) sec.append(el("p", "err", L.note));
    if (L.repair?.note) sec.append(el("p", "err small", L.repair.note));
    if (L.devil && L.repair) sec.append(devilAcc(L, byId, run.sources));
    const shown = activeOptions(L);
    shown.forEach((o, k) => sec.append(optionCard(o, ctx, k, shown === L.repair?.options)));
    if (L.status === "contested" && L.repair?.options?.length) {
      sec.append(el("h5", "sub", "Repair attempt (did not hold)"));
      L.repair.options.forEach((o, k) => sec.append(optionCard(o, ctx, k, true)));
    }
    const nf = [...(L.notFound || []), ...(L.repair?.notFound || [])];
    if (nf.length) {
      const box = el("div", "notfound");
      box.append(el("h5", "", "Not found"));
      const ul = el("ul");
      nf.forEach((x) => ul.append(el("li", "", x)));
      box.append(ul);
      sec.append(box);
    }
    root.append(sec);
  });

  // next actions, tripwires, unverified
  const ref = (r) => chip(r, "type");
  if (run.verdict) {
    for (const [title, items] of [["Next actions", run.verdict.nextActions], ["Tripwires", run.verdict.tripwires]]) {
      const sec = el("section", "lens");
      sec.append(el("h3", "", title));
      const ul = el("ul");
      for (const a of items) {
        const li = el("li", "", a.text + " ");
        a.findingRefs.forEach((r) => li.append(ref(r)));
        ul.append(li);
      }
      if (!items.length) ul.append(el("li", "muted", "none"));
      sec.append(ul);
      root.append(sec);
    }
  }
  const unv = [...(run.verdict?.unverified || [])];
  for (const lens of lensesOf(run)) {
    const L = run.lenses[lens.id];
    if (!L) continue;
    L.notFound?.forEach((x) => unv.push(`${lens.name}: not found: ${x}`));
    if (L.status === "failed") unv.push(`${lens.name}: lens failed (${L.note || "unknown reason"})`);
    if (L.status === "contested") unv.push(`${lens.name}: contested after devil's advocate and repair`);
  }
  if (stats.unverified) unv.push(`${stats.unverified} claims have no valid receipt (UNVERIFIED).`);
  const box = el("section", "notfound big");
  box.append(el("h3", "", "Unverified / not found"));
  const ul = el("ul");
  unv.forEach((x) => ul.append(el("li", "", x)));
  if (!unv.length) ul.append(el("li", "muted", "Nothing flagged."));
  box.append(ul);
  root.append(box);
}

// Receipts tab: every source domain with its tag, claim count and load-bearing flag
export function renderReceipts(run, root) {
  root.replaceChildren();
  const rows = new Map();
  const lb = new Set();
  for (const lens of lensesOf(run)) {
    if (!run.lenses[lens.id]) continue;
    for (const o of activeOptions(run.lenses[lens.id])) {
      (o.loadBearing || []).forEach((d) => lb.add(d));
      for (const c of o.claims) for (const d of c.domains || []) rows.set(d, (rows.get(d) || 0) + 1);
    }
  }
  for (const d of Object.keys(run.sources)) if (!rows.has(d)) rows.set(d, 0);
  root.append(el("h3", "", "Sources and receipts"));
  if (!rows.size) {
    root.append(el("p", "muted", "No sources yet."));
    return;
  }
  const table = el("table");
  const head = el("tr");
  ["Domain", "Incentive tag", "Reason", "Claims supported", "Load-bearing"].forEach((t) => head.append(el("th", "", t)));
  table.append(head);
  [...rows.entries()].sort((a, b) => b[1] - a[1]).forEach(([d, n]) => {
    const tr = el("tr");
    const s = run.sources[d];
    tr.append(el("td", "", d), el("td", "", s?.tag || "untagged"), el("td", "small", s?.reason || ""), el("td", "", String(n)), el("td", "", lb.has(d) ? "yes" : "no"));
    table.append(tr);
  });
  root.append(table);
}
