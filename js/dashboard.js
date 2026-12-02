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

// right-side drawer with one card's receipts
function drawerEl() {
  let d = document.getElementById("drawer");
  if (!d) {
    d = el("aside", "drawer");
    d.id = "drawer";
    d.hidden = true;
    document.body.append(d);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") d.hidden = true;
    });
  }
  return d;
}
function openDrawer(option, byId, sources) {
  const d = drawerEl();
  d.replaceChildren();
  const head = el("div", "drawer-head");
  const close = el("button", "ghost", "Close");
  close.type = "button";
  close.onclick = () => (d.hidden = true);
  head.append(el("strong", "", `Receipts: ${option.title}`), close);
  d.append(head);
  for (const c of option.claims) d.append(claimBox(c, byId, sources));
  if (!option.claims.length) d.append(el("p", "muted", "This option has no claims, so it has no receipts."));
  d.hidden = false;
  d.scrollTop = 0;
}

// "For" and "Against" columns with the verdict between them
function devilBlock(L, byId, sources) {
  const dv = L.devil;
  const label = dv.error ? "did not complete" : dv.verdict === "falls" ? (L.repair ? (L.repair.status === "repaired" ? "falls, then repaired" : "falls, repair contested") : "falls") : dv.verdict;
  const d = el("details", "acc devil-block");
  d.open = true;
  const sm = el("summary", "");
  sm.append(ico("scale"), document.createTextNode(` Devil's advocate: ${label}`));
  d.append(sm);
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
  const btn = el("button", "ghost rbtn");
  btn.type = "button";
  btn.append(ico("receipt"), document.createTextNode(`Receipts (${option.claims.length})`));
  btn.onclick = () => openDrawer(option, byId, sources);
  card.append(cols, btn);
  return card;
}

// one icon set, stroke 1.5: search, doc, receipt, scale, warn, pillar
const ICON_PATHS = {
  search: ["M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z", "M15.5 15.5 20 20"],
  doc: ["M6 3h8l4 4v14H6z", "M14 3v4h4", "M9 12h6", "M9 16h6"],
  receipt: ["M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21z", "M9 8h6", "M9 12h6"],
  scale: ["M12 4v16", "M7 20h10", "M4 8h16", "M4 8l-2 6a3 3 0 0 0 4 0z", "M20 8l-2 6a3 3 0 0 0 4 0z"],
  warn: ["M12 3l10 18H2z", "M12 10v5", "M12 18v.5"],
  pillar: ["M3 8l9-4 9 4", "M5 10v8", "M9.5 10v8", "M14.5 10v8", "M19 10v8", "M3 20h18"],
};
function ico(name) {
  const s = svg("svg", { viewBox: "0 0 24 24", width: 18, height: 18, class: "ico2", "aria-hidden": "true", fill: "none", stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "square", "stroke-linejoin": "miter" });
  for (const d of ICON_PATHS[name]) s.append(svg("path", { d }));
  return s;
}
function head(name, text) {
  const h = el("h3", "with-ico");
  h.append(ico(name), el("span", "", text));
  return h;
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
  sec.append(head("doc", "Evidence map"));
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
    const t = svg("text", { x: x, y: TOP - 12, transform: `rotate(-50 ${x} ${TOP - 12})`, class: "col-label", "data-c": i }, d.length > 24 ? d.slice(0, 23) + "..." : d);
    t.append(svg("title", {}, `${d}: ${count.get(d)} claims`));
    s.append(t);
  });
  lenses.forEach((lens, r) => {
    const y = TOP + r * RH + RH / 2;
    s.append(svg("line", { x1: 8, y1: y, x2: W - 8, y2: y, class: "grid" }));
    const name = `${String(r + 1).padStart(2, "0")} ${lens.name}`;
    s.append(svg("text", { x: 8, y: y + 4, class: "row-label", "data-r": r }, name.length > 28 ? name.slice(0, 27) + "..." : name));
    cols.forEach((d, i) => {
      if (!per.get(lens.id).has(d)) return;
      const isLb = lb.get(lens.id).has(d);
      const c = svg("circle", { cx: LEFT + i * CW + CW / 2, cy: y, r: 6, class: isLb ? "dot lb" : "dot", "data-r": r, "data-c": i });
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
  sec.append(head("search", "Source mix"));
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

function unverifiedList(run) {
  const unv = [...(run.verdict?.unverified || [])];
  for (const lens of lensesOf(run)) {
    const L = run.lenses[lens.id];
    if (!L) continue;
    L.notFound?.forEach((x) => unv.push(`${lens.name}: not found: ${x}`));
    if (L.status === "failed") unv.push(`${lens.name}: lens failed (${L.note || "unknown reason"})`);
    if (L.status === "contested") unv.push(`${lens.name}: contested after devil's advocate and repair`);
  }
  if (run.stats.unverified) unv.push(`${run.stats.unverified} claims have no valid receipt (UNVERIFIED).`);
  return unv;
}

// ---------- Overview ----------
export function renderOverview(run, root, label = "Live run") {
  root.replaceChildren();
  const stats = run.stats;
  const isQ = run.mode === "question";

  const top = el("section", "g12 ov-top");
  const left = el("div", "c7 hero");
  left.append(el("div", "muted small mono", `${label} · ${new Date(run.createdAt).toLocaleString()}`));
  if (run.verdict) {
    left.append(el("div", `stamp ${CALL_CLASS[run.verdict.call]}`, run.verdict.call));
    left.append(el("div", "headline", run.verdict.headline));
  } else if (run.verdictError) left.append(el("div", "err", `Verdict unavailable: ${run.verdictError}`));
  else left.append(el("div", "muted", "Verdict pending."));
  if (isQ && run.verdict) {
    const est = run.verdict.estimate;
    const box = el("div", "estimate");
    if (est) {
      box.append(el("div", "small mono", "ESTIMATE. INFERENCE, NOT A FACT."), el("div", "est-val", est.value));
      if (est.range) box.append(el("div", "muted", `Range: ${est.range}`));
      box.append(el("div", "small", `Method: ${est.method}`));
      est.findingRefs.forEach((r) => box.append(el("span", "chip ref", r)));
    } else box.append(el("div", "muted", "No estimate: nothing backs one."));
    left.append(box);
  }
  left.append(el("h2", "", isQ ? run.input.question : run.input.name));
  left.append(el("p", "muted", isQ ? [run.input.context, run.input.decision && `Decision: ${run.input.decision}`].filter(Boolean).join(" · ") : `${run.input.description} · ${run.input.country}`));

  const tiles = el("div", "c5 tiles");
  for (const [lab, v] of [["Findings", stats.findings], ["Verified", stats.verified], ["Beliefs", stats.beliefs], ["Possible conflicts", stats.conflicts], ["Load-bearing sources", stats.loadBearing], ["Searches used", stats.searches]]) {
    const t = el("div", "tile");
    t.append(el("div", "num", String(v)), el("div", "muted small", lab));
    tiles.append(t);
  }
  top.append(left, tiles);
  root.append(top);

  const row = el("section", "g12 ov-row");
  const col = (name, title, items, empty) => {
    const c = el("div", "c4 block");
    c.append(head(name, title));
    const ul = el("ul", "ruled");
    for (const a of items) {
      const li = el("li", "", (a.text ?? a) + " ");
      (a.findingRefs || []).forEach((r) => li.append(el("span", "chip ref", r)));
      ul.append(li);
    }
    if (!items.length) ul.append(el("li", "muted", empty));
    c.append(ul);
    return c;
  };
  row.append(
    col("pillar", "Next actions", run.verdict?.nextActions || [], run.verdict ? "none" : "pending"),
    col("warn", "Tripwires", run.verdict?.tripwires || [], run.verdict ? "none" : "pending"),
    col("search", "Not verified", unverifiedList(run), "Nothing flagged.")
  );
  root.append(row);

  const strip = el("div", "process");
  ["Research", "Devil's advocate", "Receipts"].forEach((s, i) => {
    if (i) strip.append(el("span", "op", "+"));
    strip.append(el("span", "step", s));
  });
  strip.append(el("span", "op", "="), el("span", "step dark", "Decision"));
  root.append(strip);

  if (run.scope) {
    const sc = el("section", "block");
    sc.append(head("doc", "Assumptions"));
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
}

// ---------- Lenses: horizontal lens tabs, one lens at a time ----------
let selLens = null;
function lensView(run, lens, index) {
  const L = run.lenses[lens.id];
  const byId = new Map(run.ledger.filter((e) => e.lens === lens.id).map((e) => [e.id, e]));
  const ctx = { L, byId, sources: run.sources };
  const sec = el("section", "lens-view");
  const h = el("h3", "lens-head");
  h.append(el("span", "tab-no", String(index + 1).padStart(2, "0")), el("span", "", lens.name));
  if (lens.addedBy === "coverage") h.append(chip("Added by coverage check", "warn"));
  if (L.status === "failed") h.append(chip("failed", "unverified"));
  if (L.status === "contested") h.append(chip("CONTESTED", "unverified"));
  sec.append(h);
  const lq = lens.question || run.scope?.lensQuestions?.[lens.id];
  if (lq) sec.append(el("p", "muted small", lq));
  if (L.note) sec.append(el("p", "err", L.note));
  if (L.repair?.note) sec.append(el("p", "err small", L.repair.note));
  const shown = activeOptions(L);
  const cards = el("div", "cards-row");
  shown.forEach((o, k) => cards.append(optionCard(o, ctx, k, shown === L.repair?.options)));
  if (shown.length) sec.append(cards);
  if (L.status === "contested" && L.repair?.options?.length) {
    sec.append(el("h5", "sub", "Repair attempt (did not hold)"));
    const rc = el("div", "cards-row");
    L.repair.options.forEach((o, k) => rc.append(optionCard(o, ctx, k, true)));
    sec.append(rc);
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
  return sec;
}

export function renderLenses(run, root) {
  root.replaceChildren();
  const lenses = lensesOf(run).filter((l) => run.lenses[l.id]);
  if (!lenses.length) {
    root.append(el("p", "muted", "No lenses yet."));
    return;
  }
  if (!lenses.some((l) => l.id === selLens)) selLens = lenses[0].id;
  const tabs = el("div", "lens-tabs");
  const body = el("div", "lens-body");
  let prev = -1;
  const draw = () => {
    for (const b of tabs.children) b.classList.toggle("on", b.dataset.id === selLens);
    const i = lenses.findIndex((l) => l.id === selLens);
    const view = lensView(run, lenses[i], i);
    if (prev >= 0 && i !== prev) view.classList.add(i > prev ? "slide-r" : "slide-l"); // content slides in from the tab's direction
    prev = i;
    body.replaceChildren(view);
    document.dispatchEvent(new CustomEvent("desk:drawn", { detail: { root: body, key: `${run.id}:lens:${lenses[i].id}` } }));
  };
  lenses.forEach((lens, i) => {
    const L = run.lenses[lens.id];
    const topOpt = activeOptions(L)[0];
    const b = el("button", "ltab");
    b.type = "button";
    b.dataset.id = lens.id;
    b.title = lens.name;
    const mark = L.status === "ok" ? icon("verified") : L.status === "failed" ? icon("unverified") : icon("single");
    const mk = el("span", `lmark ${L.status}`);
    mk.append(mark, document.createTextNode(L.status));
    const bar = el("span", "minibar");
    const fill = el("i");
    fill.style.width = `${topOpt?.confidence ?? 0}%`;
    bar.append(fill);
    bar.title = topOpt ? `top option confidence ${topOpt.confidence} out of 100` : "no options";
    b.append(el("span", "lno", String(i + 1).padStart(2, "0")), el("span", "ltitle", lens.name), bar, mk);
    b.onclick = () => {
      selLens = lens.id;
      draw();
    };
    tabs.append(b);
  });
  root.append(tabs, body);
  draw();
}

// ---------- Evidence: map, source mix, receipt strip ----------
export function renderEvidence(run, root) {
  root.replaceChildren();
  root.append(evidenceMap(run));
  const mix = sourceMix(run);
  if (mix) root.append(mix);

  // receipt strip: evidence items cited by the most claims first (counts come from the run)
  const cites = new Map();
  for (const lens of lensesOf(run)) {
    const L = run.lenses[lens.id];
    if (!L) continue;
    for (const o of [...L.options, ...(L.repair?.options || [])]) for (const c of o.claims) for (const id of c.evidenceIds) cites.set(id, (cites.get(id) || 0) + 1);
  }
  const items = run.ledger.filter((e) => cites.get(e.id)).sort((a, b) => cites.get(b.id) - cites.get(a.id)).slice(0, 30);
  const sec = el("section", "block");
  sec.append(head("receipt", "Receipt strip"));
  if (!items.length) {
    sec.append(el("p", "muted", "No evidence is cited by any claim yet."));
    root.append(sec);
    return;
  }
  sec.append(el("p", "muted small", `The ${items.length} most-cited receipts, most cited first. Scroll sideways.`));
  const strip = el("div", "rstrip");
  for (const e of items) {
    const cell = el("div", "rcell");
    cell.append(el("div", "muted small mono", `Cited by ${cites.get(e.id)} claim${cites.get(e.id) === 1 ? "" : "s"}`));
    cell.append(receiptCard(e.citations[0], e.id, {}, run.sources));
    strip.append(cell);
  }
  sec.append(strip);
  root.append(sec);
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
  const wrap = el("div", "tscroll");
  wrap.append(table);
  root.append(wrap);
}

