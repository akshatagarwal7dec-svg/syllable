// Renders a Run object as "The Research Desk". Presentation only: reads the run, never changes it.
// DOM nodes only (no innerHTML), so model text can never inject markup.
import { lensesOf } from "./prompts.js";
import { activeOptions } from "./scoring.js";

const SVGNS = "http://www.w3.org/2000/svg";

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function svg(tag, attrs = {}, text) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

// small inline icons (no emoji)
function icon(kind) {
  const s = svg("svg", { viewBox: "0 0 12 12", width: 10, height: 10, class: "ico", "aria-hidden": "true" });
  const p = { fill: "none", stroke: "currentColor", "stroke-width": 1.6, "stroke-linecap": "square" };
  if (kind === "verified") s.append(svg("path", { ...p, d: "M2 6.5 L5 9 L10 3" }));
  else if (kind === "unverified") s.append(svg("path", { ...p, d: "M3 3 L9 9 M9 3 L3 9" }));
  else s.append(svg("path", { ...p, d: "M2 6 H10" }));
  return s;
}

const statusClass = (s) => (s.startsWith("VERIFIED") ? "verified" : s.startsWith("SINGLE") ? "single" : "unverified");

function chip(text, cls) {
  const c = el("span", "chip " + (cls || ""));
  if (cls === "verified" || cls === "single" || cls === "unverified") c.append(icon(cls));
  c.append(document.createTextNode(text));
  return c;
}

const typeBadge = (t) => el("span", `badge ${t}`, t);

function list(title, items, cls) {
  const box = el("div", "cond " + cls);
  box.append(el("h5", "", title));
  const ul = el("ul", "ruled");
  for (const i of items) ul.append(el("li", "", i));
  if (!items.length) ul.append(el("li", "muted", "missing"));
  box.append(ul);
  return box;
}

function sourceChip(cit, sources) {
  const wrap = el("span", "src-wrap");
  const a = el("a", "chip src", cit.domain);
  a.href = cit.url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  wrap.append(a);
  const tag = sources[cit.domain]?.tag;
  if (tag) {
    const t = el("span", "chip tag " + tag, tag === "official" || tag === "independent" ? tag : tag === "unknown" ? "tag unknown" : "possible " + tag + " incentive");
    t.title = sources[cit.domain].reason || "";
    wrap.append(t);
  }
  return wrap;
}

// one cited quote = one receipt
function receiptCard(cit, evId, claim, sources) {
  const r = el("div", "receipt");
  const head = el("div", "r-head");
  head.append(el("span", "r-title", `RECEIPT ${evId}`), el("span", "r-date", cit.page_age || "date unknown"));
  const meta = el("div", "r-meta");
  meta.append(sourceChip(cit, sources));
  const q = el("blockquote", "r-quote");
  q.append(el("mark", "", cit.cited_text));
  r.append(head, meta, q);
  if (claim.support !== undefined) {
    const s = claim.support === null || claim.support === "unchecked" ? "unchecked (support check failed)" : claim.support;
    r.append(el("div", "r-support", `Support: ${s}${claim.supportReason ? ". " + claim.supportReason : ""}`));
  }
  return r;
}

function claimBox(c, byId, sources) {
  const box = el("div", "claim");
  const head = el("div", "claim-head");
  head.append(chip(c.status, statusClass(c.status)), el("span", "", c.text));
  box.append(head);
  const fl = el("div", "chips");
  for (const f of c.flags) fl.append(chip(f, "warn"));
  if (c.flags.length) box.append(fl);
  for (const id of c.evidenceIds) {
    const ev = byId.get(id);
    if (!ev) {
      box.append(el("div", "r-missing", `${id}: no such evidence in this lens`));
      continue;
    }
    for (const cit of ev.citations) box.append(receiptCard(cit, id, c, sources));
  }
  if (!c.evidenceIds.length) box.append(el("div", "r-missing", "No evidence cited."));
  return box;
}

function receiptsFor(option, byId, sources) {
  const d = el("details", "acc");
  d.append(el("summary", "", `Receipts (${option.claims.length} claims)`));
  for (const c of option.claims) d.append(claimBox(c, byId, sources));
  if (!option.claims.length) d.append(el("div", "muted", "This option has no claims, so it has no receipts."));
  return d;
}

// "For" and "Against" columns with the verdict between them
function devilBlock(L, byId, sources) {
  const dv = L.devil;
  const label = dv.error ? "did not complete" : dv.verdict === "falls" ? (L.repair ? (L.repair.status === "repaired" ? "falls, then repaired" : "falls, repair contested") : "falls") : dv.verdict;
  const d = el("details", "acc devil-block");
  d.append(el("summary", "", `Devil's advocate: ${label}`));
  if (dv.optionTitle) d.append(el("p", "muted small", `Attacked option: ${dv.optionTitle}`));
  const grid = el("div", "devil-grid");
  const forCol = el("div", "d-col");
  forCol.append(el("h5", "", "For"));
  const attacked = L.options.find((o) => o.title === dv.optionTitle);
  if (attacked) attacked.claims.forEach((c) => forCol.append(claimBox(c, byId, sources)));
  else forCol.append(el("div", "muted small", "The attacked option is not available."));
  const mid = el("div", `d-verdict ${dv.verdict || "none"}`, label);
  const against = el("div", "d-col");
  against.append(el("h5", "", "Against"));
  if (dv.note) against.append(el("p", "small", dv.note));
  for (const r of dv.reasons || []) against.append(claimBox(r, byId, sources));
  if (!(dv.reasons || []).length && !dv.note) against.append(el("div", "muted small", "No counter-evidence recorded."));
  grid.append(forCol, mid, against);
  d.append(grid);
  return d;
}

// segmented 0-100 bar with ticks; score parts on hover
function meter(option) {
  const conf = option.confidence ?? 0;
  const wrap = el("div", "meter");
  const p = option.scoreParts;
  wrap.title = p ? `support ${p.support}/45, source spread ${p.spread}/20, source quality ${p.quality}/15, devil's advocate ${p.devil}/20, penalties -${p.penalty}` : "";
  const top = el("div", "m-top");
  top.append(el("span", "mnum", option.confidence === undefined ? "?" : String(conf)), el("span", "muted small", " confidence out of 100"));
  const segs = el("div", "segs");
  const on = Math.round(conf / 5);
  for (let i = 0; i < 20; i++) segs.append(el("span", "seg" + (i < on ? " on" : "")));
  const ticks = el("div", "ticks");
  [0, 25, 50, 75, 100].forEach((t) => {
    const s = el("span", "", String(t));
    s.style.left = `${t}%`;
    ticks.append(s);
  });
  wrap.append(top, segs, ticks);
  return wrap;
}

function optionCard(option, ctx, rank, isRepair) {
  const { L, byId, sources } = ctx;
  const card = el("article", "card index-card");
  const top = el("div", "card-top");
  top.append(typeBadge(option.type), el("h4", "", option.title || "(untitled)"));
  card.append(top, el("p", "summary", option.summary), meter(option));

  const chips = el("div", "chips");
  if (rank === 0 && !isRepair) chips.append(chip("Top pick", "top"));
  const n = (s) => option.claims.filter((c) => c.status === s).length;
  const unv = option.claims.filter((c) => c.status.startsWith("UNVERIFIED")).length;
  if (n("VERIFIED")) chips.append(chip(`Verified ${n("VERIFIED")}`, "verified"));
  if (n("SINGLE-SOURCE")) chips.append(chip(`Single-source ${n("SINGLE-SOURCE")}`, "single"));
  if (unv) chips.append(chip(`Unverified ${unv}`, "unverified"));
  if (option.tested) {
    if (isRepair) chips.append(chip(L.repair.status === "repaired" ? "Fell, then repaired" : "Repair attempt did not hold", L.repair.status === "repaired" ? "verified" : "unverified"));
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
  return card;
}

const CALL_CLASS = { GO: "verified", WAIT: "single", PIVOT: "unverified", ANSWERED: "verified", PARTIAL: "single", "NOT FOUND": "unverified" };

// ---------- evidence map: rows = lenses, columns = top 12 domains by claim count ----------
function evidenceMap(run) {
  const lenses = lensesOf(run).filter((l) => run.lenses[l.id]);
  const count = new Map();
  const per = new Map();
  const lb = new Map();
  for (const lens of lenses) {
    const set = new Set();
    const lbs = new Set();
    for (const o of activeOptions(run.lenses[lens.id])) {
      (o.loadBearing || []).forEach((d) => lbs.add(d));
      for (const c of o.claims) for (const d of c.domains || []) {
        count.set(d, (count.get(d) || 0) + 1);
        set.add(d);
      }
    }
    per.set(lens.id, set);
    lb.set(lens.id, lbs);
  }
  const cols = [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([d]) => d);
  const sec = el("section", "block");
  sec.append(el("h3", "", "Evidence map"));
  if (!cols.length) {
    sec.append(el("p", "muted", "No cited sources support any finding yet."));
    return sec;
  }
  sec.append(el("p", "muted small", "Rows are lenses. Columns are the sources that support the most claims. A dot means that source supports a finding in that lens."));
  const LEFT = 200, CW = 34, RH = 28, TOP = 120;
  const W = LEFT + cols.length * CW + 110; // room for the rotated last label
  const H = TOP + lenses.length * RH + 8;
  const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": "Evidence map of sources by lens", class: "emap-svg" });
  cols.forEach((d, i) => {
    const x = LEFT + i * CW + CW / 2;
    s.append(svg("line", { x1: x, y1: TOP - 6, x2: x, y2: H - 8, class: "grid" }));
    const t = svg("text", { x: x, y: TOP - 12, transform: `rotate(-50 ${x} ${TOP - 12})`, class: "col-label" }, d.length > 24 ? d.slice(0, 23) + "..." : d);
    t.append(svg("title", {}, `${d}: ${count.get(d)} claims`));
    s.append(t);
  });
  lenses.forEach((lens, r) => {
    const y = TOP + r * RH + RH / 2;
    s.append(svg("line", { x1: 8, y1: y, x2: W - 8, y2: y, class: "grid" }));
    const name = `${String(r + 1).padStart(2, "0")} ${lens.name}`;
    s.append(svg("text", { x: 8, y: y + 4, class: "row-label" }, name.length > 28 ? name.slice(0, 27) + "..." : name));
    cols.forEach((d, i) => {
      if (!per.get(lens.id).has(d)) return;
      const isLb = lb.get(lens.id).has(d);
      const c = svg("circle", { cx: LEFT + i * CW + CW / 2, cy: y, r: 6, class: isLb ? "dot lb" : "dot" });
      c.append(svg("title", {}, `${d} supports ${lens.name}${isLb ? " (LOAD-BEARING)" : ""}`));
      s.append(c);
    });
  });
  const wrap = el("div", "emap");
  wrap.append(s);
  sec.append(wrap);
  const legend = el("div", "legend");
  const item = (cls, text) => {
    const i = el("span", "lg");
    const sw = svg("svg", { viewBox: "0 0 14 14", width: 14, height: 14 });
    sw.append(svg("circle", { cx: 7, cy: 7, r: 6, class: cls }));
    i.append(sw, document.createTextNode(text));
    return i;
  };
  legend.append(item("dot", "Supports a finding in this lens"), item("dot lb", "LOAD-BEARING: the finding collapses without it"));
  sec.append(legend);
  return sec;
}

// ---------- source mix: evidence share by incentive tag ----------
const TAGS = ["official", "independent", "vendor", "affiliate", "forum", "unknown"];
function sourceMix(run) {
  const counts = Object.fromEntries(TAGS.map((t) => [t, 0]));
  let total = 0;
  for (const e of run.ledger) for (const c of e.citations) {
    const t = run.sources[c.domain]?.tag;
    counts[TAGS.includes(t) ? t : "unknown"]++;
    total++;
  }
  if (!total) return null;
  const sec = el("section", "block");
  sec.append(el("h3", "", "Source mix"));
  sec.append(el("p", "muted small", `Share of the ${total} citations in the evidence ledger, by source incentive tag.`));
  const bar = el("div", "mix");
  for (const t of TAGS) {
    if (!counts[t]) continue;
    const seg = el("span", `mix-seg ${t}`);
    seg.style.width = `${(counts[t] / total) * 100}%`;
    seg.title = `${t}: ${counts[t]}`;
    bar.append(seg);
  }
  const legend = el("div", "legend");
  for (const t of TAGS) {
    const i = el("span", "lg");
    i.append(el("span", `swatch ${t}`), document.createTextNode(`${t} ${counts[t]} (${Math.round((counts[t] / total) * 100)}%)`));
    legend.append(i);
  }
  sec.append(bar, legend);
  return sec;
}

export function renderOverview(run, root, label = "Live run") {
  root.replaceChildren();
  const stats = run.stats;

  // verdict hero
  const hero = el("section", "hero");
  hero.append(el("div", "muted small mono", `${label} · ${new Date(run.createdAt).toLocaleString()}`));
  const isQ = run.mode === "question";
  if (run.verdict) {
    hero.append(el("div", `stamp ${CALL_CLASS[run.verdict.call]}`, run.verdict.call));
    hero.append(el("div", "headline", run.verdict.headline));
  } else if (run.verdictError) {
    hero.append(el("div", "err", `Verdict unavailable: ${run.verdictError}`));
  } else {
    hero.append(el("div", "muted", "Verdict pending."));
  }
  if (isQ && run.verdict) {
    const est = run.verdict.estimate;
    const box = el("div", "estimate");
    if (est) {
      box.append(el("div", "small mono", "ESTIMATE. INFERENCE, NOT A FACT."));
      box.append(el("div", "est-val", est.value));
      if (est.range) box.append(el("div", "muted", `Range: ${est.range}`));
      box.append(el("div", "small", `Method: ${est.method}`));
      est.findingRefs.forEach((r) => box.append(el("span", "chip ref", r)));
    } else box.append(el("div", "muted", "No estimate: nothing backs one."));
    hero.append(box);
  }
  hero.append(el("h2", "", isQ ? run.input.question : run.input.name));
  hero.append(el("p", "muted", isQ ? [run.input.context, run.input.decision && `Decision: ${run.input.decision}`].filter(Boolean).join(" · ") : `${run.input.description} · ${run.input.country}`));
  root.append(hero);

  // stat tiles (numbers come straight from run.stats)
  const tiles = el("section", "tiles");
  for (const [lab, v] of [["Findings", stats.findings], ["Verified", stats.verified], ["Beliefs", stats.beliefs], ["Possible conflicts", stats.conflicts], ["Load-bearing sources", stats.loadBearing], ["Searches used", stats.searches]]) {
    const t = el("div", "tile");
    t.append(el("div", "num", String(v)), el("div", "muted small", lab));
    tiles.append(t);
  }
  root.append(tiles);

  const strip = el("div", "process");
  ["Research", "Devil's advocate", "Receipts"].forEach((s, i) => {
    if (i) strip.append(el("span", "op", "+"));
    strip.append(el("span", "step", s));
  });
  strip.append(el("span", "op", "="), el("span", "step dark", "Decision"));
  root.append(strip);

  root.append(evidenceMap(run));
  const mix = sourceMix(run);
  if (mix) root.append(mix);

  if (run.scope) {
    const sc = el("section", "block");
    sc.append(el("h3", "", "Assumptions"));
    const ul = el("ul", "ruled");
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
    const h = el("h3", "lens-head");
    h.append(el("span", "tab-no", String(i + 1).padStart(2, "0")), el("span", "", lens.name));
    if (lens.addedBy === "coverage") h.append(chip("Added by coverage check", "warn"));
    if (L.status === "failed") h.append(chip("failed", "unverified"));
    if (L.status === "contested") h.append(chip("CONTESTED", "unverified"));
    sec.append(h);
    const lq = lens.question || run.scope?.lensQuestions?.[lens.id];
    if (lq) sec.append(el("p", "muted small", lq));
    if (L.note) sec.append(el("p", "err", L.note));
    if (L.repair?.note) sec.append(el("p", "err small", L.repair.note));
    const shown = activeOptions(L);
    shown.forEach((o, k) => sec.append(optionCard(o, ctx, k, shown === L.repair?.options)));
    if (L.status === "contested" && L.repair?.options?.length) {
      sec.append(el("h5", "sub", "Repair attempt (did not hold)"));
      L.repair.options.forEach((o, k) => sec.append(optionCard(o, ctx, k, true)));
    }
    if (L.devil) sec.append(devilBlock(L, byId, run.sources));
    const nf = [...(L.notFound || []), ...(L.repair?.notFound || [])];
    if (nf.length) {
      const box = el("div", "notfound");
      box.append(el("h5", "", "Not found"));
      const ul = el("ul", "ruled");
      nf.forEach((x) => ul.append(el("li", "", x)));
      box.append(ul);
      sec.append(box);
    }
    root.append(sec);
  });

  // next actions, tripwires, unverified
  if (run.verdict) {
    for (const [title, items] of [["Next actions", run.verdict.nextActions], ["Tripwires", run.verdict.tripwires]]) {
      const sec = el("section", "block");
      sec.append(el("h3", "", title));
      const ul = el("ul", "ruled");
      for (const a of items) {
        const li = el("li", "", a.text + " ");
        a.findingRefs.forEach((r) => li.append(el("span", "chip ref", r)));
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
  box.append(el("h3", "", "Unverified and not found"));
  const ul = el("ul", "ruled");
  unv.forEach((x) => ul.append(el("li", "", x)));
  if (!unv.length) ul.append(el("li", "muted", "Nothing flagged."));
  box.append(ul);
  root.append(box);
}

// ---------- live run strip ----------
const STRIP = [["Scope", "Scope"], ["Coverage", "Coverage"], ["Research", "Research"], ["Ledger", "Ledger"], ["Check", "Check"], ["Devil", "Devil's advocate"], ["Repair", "Repair"], ["Score", "Score"], ["Verdict", "Verdict"]];
export function renderStrip(run, root) {
  root.replaceChildren();
  const stages = el("div", "st-row");
  for (const [key, name] of STRIP) {
    const nodes = run.graph.filter((n) => n.stage === key);
    const running = nodes.some((n) => n.status === "running" || (n.status === "repair" && !n.endedAt));
    const done = nodes.length > 0 && nodes.every((n) => n.status === "done" || n.status === "failed" || (n.status === "repair" && n.endedAt));
    const cls = running ? "current" : done ? "done" : "idle";
    const s = el("span", `st ${cls}`);
    if (done) s.append(icon("verified"));
    s.append(document.createTextNode(name));
    stages.append(s);
  }
  const st = run.stats;
  const counters = el("div", "st-count mono");
  const used = st.searches;
  counters.append(el("span", "", `searches ${used}${used <= 50 ? " / 50" : " (budget extended)"}`), el("span", "", `claims ${st.findings}`), el("span", "", `verified ${st.verified}`));
  root.append(stages, counters);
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
    tr.append(el("td", "mono", d), el("td", "", s?.tag || "untagged"), el("td", "small", s?.reason || ""), el("td", "mono", String(n)), el("td", "", lb.has(d) ? "yes" : "no"));
    table.append(tr);
  });
  root.append(table);
}

// temporary until the horizontal layout lands (part 2)
export function renderLenses(run, root) { root.replaceChildren(el("p", "muted", "Lenses view is part of the next commit.")); }
export function renderEvidence(run, root) { root.replaceChildren(el("p", "muted", "Evidence view is part of the next commit.")); }
