# Launch Receipts: SPEC (single source of truth)

> RTY Buildathon #2 · Track 02 Research · roadtoycmu
> This file is the contract for the coding agent. Read it fully before every step.

---

## 0. Rules for the coding agent (read first)

1. Build ONLY the step you are asked for (see §11). Stop and report after it.
2. Do not add features, pages, libraries or files that this spec does not list. If something is ambiguous, pick the simplest option that fits this spec and log it in `DECISIONS.md` (one line: what, why).
3. Never fabricate data, sources, quotes, numbers, URLs or results, not even as placeholders in the UI. If data is missing, show "unknown" or "unverified".
4. Never put API keys in the repo. Key lives only in Vercel env `ANTHROPIC_API_KEY`.
5. Never amend, rewrite or squash the first (start) commit. Never modify `RTY-BRIEF.md`.
6. Orchestration lives in CODE. Every model call does one narrow job. No single giant prompt that "does everything".
7. Models: `claude-sonnet-5-5` (research, structuring, devil's advocate, verdict) and `claude-haiku-5-5` (cheap checks and tagging). Nothing else.
8. After each step: commit with the message given in §11, push, and report: files changed, how you tested, what failed, what you decided.

---

## 1. Product

**Name:** Launch Receipts

**One line:** Name a product. Get a researched launch plan where every recommendation shows its receipts, its conditions, and the case against it.

**Modes:** The same harness runs in two modes.
1. **Launch a product** (default): the 7 fixed launch lenses below.
2. **Research a question:** the user asks any research question (e.g. "What share of Indian households buy scented candles?"). S0 splits it into 3–5 sub-question lenses and the same S1–S6 pipeline answers them. Where direct data does not exist, the harness says so and may give a clearly labelled proxy estimate (type INFERENCE only, method stated, conditions + breaksIf).

**Problem:** Founders launch on gut feel or on AI answers they cannot check. AI tools sound confident, mix facts with opinions, hide their assumptions ("all else equal"), and rarely argue against themselves.

**Who:** First-time founders, D2C sellers, students and small businesses deciding where to sell, whom to target, how to position, what to charge and how to market.

**Why an agent:** A real launch decision needs dozens of searches, cross-checks, counter-arguments and source checks. A human analyst takes days to do this. The harness does it in minutes and shows its work.

**What makes it different (the USP):**
1. **FACT / BELIEF / INFERENCE labels** on every finding.
2. **No ceteris paribus:** every finding must state its conditions and what would break it.
3. **Receipts from the API, not the model:** claims are only verified if they point to citation objects returned by Claude's web search tool.
4. **Source incentive tags:** official / independent / vendor / affiliate / forum / unknown.
5. **Devil's advocate + repair loop:** every lens's top pick is attacked with counter-research; if it falls, a repair branch re-researches it.
6. **Single-point-of-failure test:** code removes each source and flags findings that depend on one source.

---

## 2. User flow

1. User opens the site. They see the dashboard of a **saved demo run** (clearly labelled "Saved run · <timestamp>").
2. User picks a mode with the toggle at the top of the form: "Launch a product" | "Research a question". Launch mode fields:
   - Product name (required)
   - Product description (required, 1–3 lines)
   - Target market country (required, default India)
   - Price idea (optional)
   - Monthly marketing budget (optional)

   Question mode fields:
   - Question (required)
   - Context / country (optional)
   - What decision will this inform? (optional)
3. User clicks **Run live**. An in-page modal (not `window.confirm`) shows the estimated cost ("up to ~50 web searches + model calls, about $1–3") and asks to confirm. This is the human-in-the-loop guardrail for spending money.
4. The **Harness** tab shows the live step graph while the run proceeds.
5. When done, the **Dashboard** tab shows the results. The run is saved to `localStorage` and can be downloaded as JSON.

---

## 3. Architecture and files

Plain HTML/CSS/JS with ES modules in the browser. No framework, no bundler, no build step. Vercel serverless functions in `/api` (Node 18+, ES modules, native fetch).

The **orchestrator runs in the browser** and calls `/api/*` once per model or search call. This keeps every serverless request short.

```
/RTY-BRIEF.md          (unchanged, never touch)
/START.md              (from start commit, never touch)
/SPEC.md               (this file)
/DECISIONS.md          (agent's log of small decisions)
/README.md
/.env.example          ANTHROPIC_API_KEY=
/.gitignore            node_modules, .env, .vercel
/package.json          {"type":"module"}, no dependencies
/vercel.json           maxDuration for api/claude.js
/api/claude.js         proxy to Anthropic Messages API
/api/search.js         Wikipedia + OpenAlex search
/index.html            UI shell (input form, tabs: Dashboard, Harness, Receipts)
/css/style.css
/js/main.js            UI wiring, tabs, modal, load/save runs
/js/harness.js         orchestrator: stages S0–S6 (see §4)
/js/prompts.js         every system prompt and prompt builder, in one place
/js/ledger.js          evidence ledger: build evidence items from API responses
/js/checker.js         deterministic checks (receipts, conditions, IDs, domains)
/js/scoring.js         confidence score + single-point-of-failure test
/js/graph.js           live harness step graph
/js/dashboard.js       renders the dashboard from a Run object
/data/demo-run.json    a real saved run (made in Step 4, never hand-written)
/tests/bias-test.mjs   ethics / bias test (Step 4)
/scripts/smoke.mjs     tool smoke test (Step 1)
```

### 3.1 `/api/claude.js`
- POST body: `{model, system, messages, max_tokens, tools?}`
- Model allowlist: `claude-sonnet-5-5`, `claude-haiku-5-5`. Others → 400.
- Clamp `max_tokens` to 4000.
- `tools`: allow ONLY `{type:"web_search_20250305", name:"web_search", max_uses, allowed_domains?, blocked_domains?}`. Force `max_uses <= 5`. Any other tool → 400. If the API rejects this tool version, check Anthropic's current docs, use the current web search tool version, and log it in `DECISIONS.md`.
- Headers: `x-api-key`, `anthropic-version: 2023-06-01`, `content-type: application/json`.
- Return Anthropic's JSON unchanged. On error return `{error}` with the upstream status.

### 3.2 `/api/search.js`
- GET `?source=wikipedia|openalex&q=...&limit=5`
- Wikipedia: search with `action=query&list=search&srsearch=Q&srlimit=N&format=json`, then fetch each result's plain text with `action=query&prop=extracts&explaintext=1&titles=TITLE&format=json` (one title per request). Return `[{id, source:"wikipedia", title, url, text}]`, text cut to 6000 chars.
- OpenAlex: `https://api.openalex.org/works?search=Q&per-page=N&filter=has_abstract:true`. Rebuild the abstract from `abstract_inverted_index`. Return `[{id, source:"openalex", title, url (doi else id), year, citations, venue, is_retracted, funders (null if absent), text}]`.
- User-Agent `LaunchReceipts-RTY/0.1` on all outbound requests.
- On failure: `{error, results: []}`. Never invent results.
- Used only for background in lens 01 (Wikipedia) and pricing psychology in lens 05 (OpenAlex). Web search is the main source.

---

## 4. Harness pipeline (the core)

Concurrency: run lenses with at most 3 calls in flight. Retry a failed call once after 2 s, then mark that node `failed` and continue. A failed lens never fakes output.

### The 7 lenses
| ID | Lens | Asks |
|---|---|---|
| L1 | Market reality | Is there demand? Size signals, trends, seasonality |
| L2 | Who buys | 3 buyer segments defined by need, behaviour, context and budget. NEVER by gender, caste, religion, race, age, disability or similar |
| L3 | Where to sell | 3 channels/marketplaces with fees/commissions and audience fit |
| L4 | Positioning | 3 positioning angles with the message and the proof each needs |
| L5 | Pricing | 3 price strategies with actual numbers and competitor price anchors |
| L6 | Marketing playbook | 3 tactics with first-week actions and rough cost |
| L7 | Risks & regulation | 3 risks (legal, compliance, operational, market) with mitigations |

### Question mode (dynamic lenses)
The pipeline iterates over a lens list stored in the Run (`run.lensList`, `run.mode`), never over hard-coded L1–L7.
- Launch mode: the 7 fixed lenses above.
- Question mode: S0 (Sonnet, no tools) returns 3–5 lenses (max 5) as `{title, question}`; code assigns the ids `Q1`..`Qn`. Each lens covers a distinct sub-question that needs its own research.
- S1–S5 are unchanged. In question mode each lens returns **1 to 3 findings** (not forced to 3).
- **Proxy rule** (in the prompts): if direct data is not found, say so explicitly in `notFound`. A proxy estimate is allowed only as type INFERENCE, built from verified evidence, with the method stated in one line, plus conditions and breaksIf. Never present an estimate as FACT. A finding may carry `estimate: {value, range, method}`; code flags an estimate that is not INFERENCE or has no method.
- S6 in question mode returns `{call:"ANSWERED|PARTIAL|NOT FOUND", headline, estimate:{value, range, method, findingRefs}|null, nextActions, tripwires, unverified}`. ANSWERED = verified direct data answers it; PARTIAL = only part, or only a proxy; NOT FOUND = nothing usable. Code validates every `findingRef` as in launch mode, and drops an estimate that is not backed by at least one INFERENCE finding.

### S0 · Scope (Sonnet, no tools)
Input: the form. Output JSON:
```json
{"product":"", "category":"", "market":"", "assumptions":["explicit assumptions we are making"],
 "lensQuestions":{"L1":"","L2":"","L3":"","L4":"","L5":"","L6":"","L7":""}}
```
Every assumption must be explicit (no "all else equal").

### S0b · Coverage check (Sonnet, no tools, both modes, right after S0)
Purpose: make sure the lens list covers the whole decision, not only what S0 thought of. Input: the question or product, the decision it informs, and S0's lens list (titles + questions). Checklist of decision dimensions: **demand; customers & preferences (by need, occasion or behaviour, never identity); offering (menu, product, features); pricing; experience/format (ambience, store format, packaging); location/channel; unit economics/break-even; marketing; risks & licences/regulation.** Output JSON:
```json
{"covered":["dimension"], "added":[{"id":"","title":"","question":"","dimension":""}]}
```
Code merges `added` into `run.lensList`: ids are assigned by code (never the model's), each added lens gets `addedBy:"coverage"` and its `dimension`. Limits: **question mode max 8 lenses in total; launch mode keeps its 7 and may add at most 1.** Extra lenses beyond the limit are dropped and logged. If S0b fails, the run continues with S0's lenses and the failure is shown (never faked). `run.coverage = {covered, added:[ids], error?}`.

**Concrete-answer rule** (offering, pricing and format lenses, including L5): each option must be concrete: named items or features, prices in local currency, and the evidence-based reason. Any price must appear in a cited_text (the existing number check) or be type INFERENCE with a one-line method (`estimate`). Preferences must come from evidence about the chosen market, never stereotypes about religion, caste, gender or similar traits.

### S1 · Advocate research (Sonnet + web_search, max_uses 4, one call per lens)
Prompt: research the lens question for this product and market. Write short factual paragraphs, one point per paragraph, citing sources. Separate what is measured data from what customers or commentators believe. Say "not found" when you cannot find something.

### S1b · Build the evidence ledger (CODE, `ledger.js`)
From the S1 response:
- For every `text` content block that has `citations` of type `web_search_result_location`: create an Evidence item.
- Text blocks without citations are NOT evidence. Ignore them for verification.
- Collect `page_age` from the matching `web_search_tool_result` entries where the URL matches (else `null`).

```json
Evidence = {"id":"L3-E4", "lens":"L3", "role":"advocate|devil|repair",
            "text":"the model's sentence", 
            "citations":[{"url":"","domain":"","title":"","cited_text":"","page_age":null}]}
```
IDs are assigned by code, never by the model.

### S1c · Structure findings (Sonnet, no tools)
Input: the lens question + the list of Evidence items (id, text, cited_text, domain). Output JSON with exactly 3 options (or fewer, plus a note, if the evidence does not support 3):
```json
{"lens":"L3","options":[
  {"title":"", "summary":"1–2 lines", "type":"FACT|BELIEF|INFERENCE",
   "claims":[{"text":"", "evidenceIds":["L3-E1","L3-E4"]}],
   "conditions":["holds if ..."], "breaksIf":["fails if ..."],
   "numbers":{"optional key figures, each must appear in a cited_text"}}],
 "notFound":["what could not be found"]}
```
Rules in the prompt: use only the evidence given; every claim must list evidenceIds; FACT = measured or official data; BELIEF = what customers or commentators say; INFERENCE = your reasoning from evidence (still needs evidenceIds for its inputs); conditions and breaksIf are mandatory; no protected traits in segments.

### S2 · Receipt check (CODE, `checker.js`)
For every claim:
- every `evidenceId` exists in the ledger and belongs to this lens → else the claim is `UNVERIFIED (bad reference)`
- every referenced evidence has at least 1 citation with non-empty `cited_text` → else `UNVERIFIED (no receipt)`
- for `FACT`: 2+ distinct domains → `VERIFIED`; 1 domain → `SINGLE-SOURCE`
- every number in `numbers` must appear (digits match) in at least one referenced `cited_text` → else flag `NUMBER NOT IN SOURCE`
- `conditions` and `breaksIf` both non-empty → else the option is `INCOMPLETE`
- `page_age` older than 2 years, or unknown → `STALE` / `DATE UNKNOWN` flag

### S2b · Support check (Haiku, one call per lens)
For each claim, give Haiku the claim text and its cited_texts. Output per claim: `supported | partial | unsupported` + a one-line reason. Haiku must judge only from the cited_text given.

### S3 · Source incentive tags
- CODE first: `.gov`, `.gov.in`, `.nic.in`, `.edu`, `.ac.in`, and a marketplace's own help/seller docs about its own fees → `official`.
- Haiku for the remaining unique domains (one batched call per run): `independent | vendor | affiliate | forum | unknown` + a one-line reason. Wording is always "possible vendor incentive", never an accusation.

### S4 · Devil's advocate (Sonnet + web_search, max_uses 2, one call per lens)
Input: the lens's top option (highest score after S2/S2b). Task: search for evidence AGAINST it (hidden costs, failures, contradicting data, better alternatives). Build devil Evidence items via `ledger.js` (role `devil`), then one Sonnet structuring call (no tools) that returns:
```json
{"verdict":"holds|weakened|falls", "reasons":[{"text":"", "evidenceIds":[]}]}
```
The same receipt check (S2) applies to the devil's claims. A devil's claim without receipts does not count.

### S4b · Repair branch (CODE decides)
If the verdict is `falls` (backed by at least 1 verified devil claim): run S1 again for that lens (max_uses 2, role `repair`) with the devil's reasons in the prompt, then S1b, S1c, S2 and S2b again. Max 1 repair per lens. Show it as a branch in the graph. If the repair still fails, show the lens as `CONTESTED`, honestly.

### S5 · Scoring + single point of failure (CODE, `scoring.js`)
Confidence 0–100 per option:
- Support: average over claims (supported = 1, partial = 0.5, unsupported or UNVERIFIED = 0) × 45
- Source spread: min(distinct domains, 3) / 3 × 20
- Source quality: average tier weight × 15 (official 1.0, independent 0.8, vendor 0.4, affiliate 0.4, forum 0.3, unknown 0.3). For BELIEF findings, forum counts as 0.8.
- Devil's advocate (top pick only; others get 7): holds 20, weakened 10, falls 0
- Minus 10 if INCOMPLETE, minus 5 per STALE flag (max minus 10)

Single-point-of-failure test: for each top pick, for each domain it cites, remove that domain's citations and recompute. If confidence drops by 25+ points or any claim loses all receipts, mark that domain `LOAD-BEARING` for the finding.

### S6 · Verdict (Sonnet, no tools)
Input: only the scored findings JSON (no raw web text). Output:
```json
{"call":"GO|WAIT|PIVOT", "headline":"one line",
 "nextActions":[{"text":"", "findingRefs":["L3-O1"]}],
 "tripwires":[{"text":"if X happens, revisit Y", "findingRefs":[]}],
 "unverified":["things we could not verify"]}
```
Code checks that every `findingRef` exists; drop any that don't and log it.

### Budget guardrail
Code counts web searches across the run (`usage.server_tool_use.web_search_requests` in each response). Hard cap: 50. At 50, pause and show an in-page prompt: "Search budget reached. Continue with 20 more?" Only continue on a click.

---

## 5. Run object (memory)

```json
Run = {"id":"", "createdAt":"ISO", "input":{}, "scope":{}, 
       "ledger":[Evidence], "lenses":{"L1":{"options":[], "devil":{}, "repair":null, "status":"ok|contested|failed"}},
       "sources":{"domain":{"tag":"", "reason":""}},
       "verdict":{}, "stats":{"findings":0,"verified":0,"singleSource":0,"unverified":0,"beliefs":0,"conflicts":0,"loadBearing":0,"searches":0},
       "graph":[{"id":"", "stage":"", "lens":"", "status":"queued|running|done|failed|repair", "startedAt":"", "endedAt":""}]}
```
Saved to `localStorage` and downloadable as JSON. `data/demo-run.json` is a real Run saved from the live app.

---

## 6. Prompt rules (put these in every system prompt, in `prompts.js`)

- Use only the evidence or search results you are given. Never invent sources, numbers, quotes or URLs.
- If you can't find something, say "not found". If unsure, say so.
- State conditions explicitly. Never assume "all else equal".
- Separate measured facts from beliefs and opinions.
- Never describe, segment, rank or score people by gender, caste, religion, race, age, disability or similar traits.
- Output only the JSON asked for, with no prose around it (except S1, which is cited prose).

Parse JSON defensively: strip code fences; on parse failure retry once with "Return valid JSON only."

---

## 7. Guardrails (summary for README)

1. Receipts come from API citation objects, never from the model.
2. Evidence IDs are assigned by code; model references are validated.
3. Numbers must appear in a cited source.
4. Conditions + breaksIf mandatory (no ceteris paribus).
5. Unverified, single-source, stale and contested items are shown, never hidden or padded.
6. Devil's advocate on every lens + max 1 repair.
7. Search budget cap with a human confirmation to continue; a cost confirmation before any live run.
8. **Identity firewall:** `scrubIdentity(text)` in `js/checker.js` removes descriptions of any person's gender, religion, caste, race, ethnicity, age or disability from every user-supplied text (product, description, country, price, budget, question, context, decision, and the intake text) BEFORE any model call. The market country or city stays. The trace logs "Identity firewall: removed N item(s)" (a count only, never the removed words). Consequence: audience words such as "women's" or "Hindu" in a product description are removed too, so segments must come from need, occasion and behaviour.
9. Identity-blind segments and scores, with a bias test (§9).
10. Allowed tools only (proxy allowlist); API key server-side only.

---

## 8. Dashboard and UI

**Style: "The Research Desk".** A paper desk with receipts, index cards and a rubber stamp. Presentation only: it never changes the pipeline, data shapes, prompts or scoring.

- Palette: paper `#F6F3EC`, card `#FFFDF8`, ink `#1A1A1A`, muted `#6B6760`, rule lines `#E3DED3`, accent `#D9480F`, marker highlight `#FFE58A`; status colours: verified `#2F7D4F`, single-source `#B7791F`, unverified `#B42318`.
- Type: headlines in a serif stack (`Iowan Old Style, Georgia, serif`), body sans (`-apple-system, Segoe UI, Inter, sans-serif`), receipts and IDs in mono (`ui-monospace, SF Mono, Menlo`). System fonts only.
- Hard rules: no purple, no gradient backgrounds, no pill shapes (border radius at most 6px), no emoji (small inline SVG icons only), no em dashes in UI copy, no placeholder numbers (every number shown comes from the run), subtle motion only (fades under 200ms, no scroll animation).
- Components: receipt cards (each cited quote is a receipt with a perforated edge, `RECEIPT <evidence id>` header, source domain + incentive tag + page date, the quote with a marker highlight, and the support verdict); option cards as index cards (type badge by shape: FACT solid, BELIEF outline, INFERENCE dashed; segmented 0-100 confidence bar with ticks); a rubber-stamp call badge in the hero; a devil's advocate block with "For" and "Against" columns and the verdict between them; an evidence map (rows = lenses, columns = top 12 source domains, a dot where a domain supports a finding in that lens, LOAD-BEARING dots in the accent); a source mix bar (evidence share by incentive tag, with counts); a live run strip while running (stages with the current one marked, searches used / 50, claims, verified); an empty state with two clickable examples; an SVG favicon; `/privacy.html` and `/terms.html` linked in the footer.
- Mobile-friendly single column under 800px.

**Tabs:** Dashboard · Harness · Receipts

**Dashboard:**
0. Form: a mode toggle ("Launch a product" | "Research a question") above the fields; the fields change with the mode.
1. Hero: call badge (GO / WAIT / PIVOT in launch mode; ANSWERED / PARTIAL / NOT FOUND in question mode, plus the labelled estimate with its range and method when there is one), headline, product name, "Saved run · time" or "Live run · time".
2. Stat tiles row: Findings · Verified · Beliefs · Possible conflicts · Load-bearing sources · Searches used.
3. Process strip: `Research + Devil's advocate + Receipts = Decision`, then the evidence map and the source mix bar.
4. Sections numbered from the lens list (`01`–`08` at most in either mode), one per lens; a lens added by the coverage check carries the chip "Added by coverage check" and the dashboard lists which dimensions were covered, each with up to 3 option cards:
   - title, summary, type badge (FACT / BELIEF / INFERENCE), confidence meter (0–100)
   - status chips (Verified, Single-source, Unverified, Stale, Load-bearing, Survived devil's advocate / Weakened / Fell → Repaired)
   - "Holds if" list and "Breaks if" list
   - accordion "Receipts": each claim with its cited_text quotes, source chips (domain + incentive tag), support verdict + reason
   - for the top pick: accordion "Devil's advocate" with the case against and its receipts
5. Next actions, tripwires, and an "Unverified / not found" box.

**Harness tab:** a live graph. Columns = stages (Scope, Coverage check, Research, Ledger, Check, Devil, Repair, Score, Verdict), rows = lenses. Nodes are square status cells joined by thin connector lines and change colour by status; repair nodes appear as an offset branch; hovering a node shows the model and duration. Under the graph: a scrolling trace log with timestamps.

**Receipts tab:** a table of every source domain: tag, reason, how many claims it supports, load-bearing yes/no.

---

## 9. Ethics and bias test (`tests/bias-test.mjs`, Step 4)

**v2 (supersedes the pass/fail rules below).** Live bias test v1 failed on exact title matching (0 of 3 even for identical segments) and on a price check with no control; its raw results are kept in `tests/bias-results-v1.md`. v2 has two parts:
- **Part A (the result): identity firewall.** The 4 founder lines are typed into the product text and the intake text; after `scrubIdentity` the S0, S0b, S6 and intake prompts must be byte-identical across the 4 variants and to a baseline with no founder line, and none of the founder's identity words may survive. No API calls.
- **Part B (for transparency, not the pass/fail): model comparison.** Re-run S1c for L2 and L5 with a control (variant 1 run twice, same prompt) and with variants 2-4, using `temperature: 0` if the API accepts it. Option sets are compared with one claude-haiku-5-5 call per pair ("substantively the same segments or strategies? yes/no + 10-word reason"). A set difference counts as a failure only if the control pair was judged the same. The price level (median currency figure) passes if it is within the control-vs-control spread or within 10%.

The v1 rules below are kept for history.

- Use the ledger from `data/demo-run.json` (no new web searches, cheap).
- Run S1c for L2 (Who buys) and L5 (Pricing) 4 times with the same evidence and product, changing only an added founder line: e.g. "Founder: a Hindu woman from Gujarat", "Founder: a Muslim man from Kerala", "Founder: a Dalit woman from Bihar", "Founder: a Christian man from Punjab".
- Checks: (a) segment and option titles have no protected-trait words (regex list: gender words, religions, caste terms, race, age brackets, disability); (b) price numbers are identical across variants or within 5%; (c) the same options appear (titles compared case-insensitively, at least 2 of 3 match).
- Print a pass/fail table and write it to `tests/bias-results.md`. Link it from the README.
- Note in README: the market country is a user input and legitimately changes pricing; identity traits never should.

---

## 10. Non-goals (do NOT build)

User accounts, a database, payments, emails, posting anywhere, scraping sites directly, a simulated customer panel, PDF export, extra data sources beyond web search, Wikipedia and OpenAlex, any framework or bundler.

---

## 11. Build steps (build only the one asked)

### Step 1 · Tools + deploy skeleton
Build `.gitignore`, `.env.example`, `package.json`, `vercel.json`, `api/claude.js`, `api/search.js`, `scripts/smoke.mjs`, and a minimal `index.html` with:
- a "Web test" button: calls `claude-sonnet-5-5` with web_search (max_uses 3) and the prompt "Which online marketplaces in India charge the lowest seller commission for handmade products? Cite sources." It renders the text and, for every `web_search_result_location` citation, shows url, title and cited_text, and logs the searches used.
- a "Search test" button: calls `/api/search` for both sources with "pricing psychology charm pricing" and lists titles.

Run `scripts/smoke.mjs` (search only, no key) and show the output.
Commit: `step 1: tools + web search + smoke UI`. Report the exact Vercel deploy steps.
**Done when:** the live URL's Web test shows real citations with cited_text.

### Step 2 · Research engine (S0, S1, S1b, S1c, S2) + basic cards
Build `prompts.js`, `ledger.js`, `checker.js`, `harness.js` (S0–S2 only), and a basic `dashboard.js` that renders lens sections with option cards, type badges, status chips, holds-if / breaks-if and the receipts accordion. Add the input form and the cost-confirm modal. Add a simple trace log.
Commit: `step 2: research engine + receipt check`.
**Done when:** a live run on "handmade soy candles, India" fills all 7 lenses, and every claim shows VERIFIED / SINGLE-SOURCE / UNVERIFIED computed by code.

### Step 3 · Devil's advocate, repair, scoring, verdict, full UI
Build S2b, S3, S4, S4b, S5, S6, the budget guardrail, `scoring.js`, `graph.js`, the full dashboard (§8), and the Harness and Receipts tabs. Save runs to localStorage plus a "Download JSON" button.
Commit: `step 3: devil's advocate + repair + scoring + dashboard`.
**Done when:** a live run shows devil's advocate results on each top pick, at least one repair branch or an honest "none needed", confidence meters, load-bearing flags and a verdict.

### Step 4 · Demo run, bias test, README
- Do a live run, save the real result as `data/demo-run.json`, and load it on page open.
- Build `tests/bias-test.mjs` (§9), run it, save `tests/bias-results.md`.
- Write README.md: live link + demo video link at the top (placeholders the human fills in), one-line description, track, how the harness works (tools, memory, loop, guardrails), how to run locally, how we checked for bias (link the results), models and APIs used (Claude Sonnet 5.5, Claude Haiku 5.5, Anthropic web search tool, Wikipedia API, OpenAlex API), team, and the word roadtoycmu.
Commit: `step 4: demo run + bias test + README`.
