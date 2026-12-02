// Renders a Run object. DOM nodes only (no innerHTML), so model text can never inject markup.
import { LENSES } from "./prompts.js";

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const statusClass = (s) => (s.startsWith("VERIFIED") ? "verified" : s.startsWith("SINGLE") ? "single" : "unverified");

function chip(text, cls) {
  return el("span", "chip " + (cls || ""), text);
}

function list(title, items, cls) {
  const box = el("div", "cond " + cls);
  box.append(el("h5", "", title));
  const ul = el("ul");
  for (const i of items) ul.append(el("li", "", i));
  if (!items.length) ul.append(el("li", "muted", "missing"));
  box.append(ul);
  return box;
}

function receiptsFor(option, ledger, lensId) {
  const byId = new Map(ledger.filter((e) => e.lens === lensId).map((e) => [e.id, e]));
  const d = el("details", "acc");
  d.append(el("summary", "", `Receipts (${option.claims.length} claims)`));
  for (const c of option.claims) {
    const box = el("div", "claim");
    const head = el("div", "claim-head");
    head.append(chip(c.status, statusClass(c.status)), el("span", "", c.text));
    box.append(head);
    for (const f of c.flags) box.append(chip(f, "warn"));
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
        const a = el("a", "chip src", cit.domain);
        a.href = cit.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        src.append(a, el("span", "muted", cit.page_age ? ` · ${cit.page_age}` : " · date unknown"));
        q.append(src);
        box.append(q);
      }
    }
    d.append(box);
  }
  if (!option.claims.length) d.append(el("div", "muted", "This option has no claims, so it has no receipts."));
  return d;
}

function optionCard(option, ledger, lensId) {
  const card = el("article", "card");
  const top = el("div", "card-top");
  top.append(chip(option.type, "type"), el("h4", "", option.title || "(untitled)"));
  card.append(top, el("p", "", option.summary));

  const chips = el("div", "chips");
  const n = (s) => option.claims.filter((c) => c.status === s).length;
  const unv = option.claims.filter((c) => c.status.startsWith("UNVERIFIED")).length;
  if (n("VERIFIED")) chips.append(chip(`Verified ${n("VERIFIED")}`, "verified"));
  if (n("SINGLE-SOURCE")) chips.append(chip(`Single-source ${n("SINGLE-SOURCE")}`, "single"));
  if (unv) chips.append(chip(`Unverified ${unv}`, "unverified"));
  for (const f of option.flags) chips.append(chip(f, "warn"));
  card.append(chips);

  const cols = el("div", "cols");
  cols.append(list("Holds if", option.conditions, "holds"), list("Breaks if", option.breaksIf, "breaks"));
  card.append(cols, receiptsFor(option, ledger, lensId));
  return card;
}

export function renderRun(run, root) {
  root.replaceChildren();
  const hero = el("section", "hero");
  hero.append(el("div", "muted small", `Live run · ${new Date(run.createdAt).toLocaleString()}`));
  hero.append(el("h2", "", run.input.name));
  hero.append(el("p", "muted", `${run.input.description} · ${run.input.country}`));
  root.append(hero);

  if (run.scope) {
    const sc = el("section", "assump");
    sc.append(el("h3", "", "Assumptions"));
    const ul = el("ul");
    for (const a of run.scope.assumptions) ul.append(el("li", "", a));
    if (!run.scope.assumptions.length) ul.append(el("li", "muted", "none stated"));
    sc.append(ul);
    root.append(sc);
  }

  const s = run.stats;
  const tiles = el("section", "tiles");
  for (const [label, v] of [["Claims", s.findings], ["Verified", s.verified], ["Single-source", s.singleSource], ["Unverified", s.unverified], ["Beliefs", s.beliefs], ["Searches used", s.searches]]) {
    const t = el("div", "tile");
    t.append(el("div", "num", String(v)), el("div", "muted small", label));
    tiles.append(t);
  }
  root.append(tiles);

  LENSES.forEach((lens, i) => {
    const L = run.lenses[lens.id];
    const sec = el("section", "lens");
    const h = el("h3");
    h.append(el("span", "idx", String(i + 1).padStart(2, "0")), document.createTextNode(" " + lens.name));
    if (L.status !== "ok") h.append(chip(L.status, L.status === "failed" ? "unverified" : "warn"));
    sec.append(h);
    if (run.scope?.lensQuestions?.[lens.id]) sec.append(el("p", "muted small", run.scope.lensQuestions[lens.id]));
    if (L.note) sec.append(el("p", "err", L.note));
    for (const o of L.options) sec.append(optionCard(o, run.ledger, lens.id));
    if (L.notFound.length) {
      const nf = el("div", "notfound");
      nf.append(el("h5", "", "Not found"));
      const ul = el("ul");
      L.notFound.forEach((x) => ul.append(el("li", "", x)));
      nf.append(ul);
      sec.append(nf);
    }
    root.append(sec);
  });
}
