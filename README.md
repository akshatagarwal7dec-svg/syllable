# Launch Receipts

**LIVE LINK:** https://syllable-kappa.vercel.app
**DEMO VIDEO:** _(link to be added by the team before 7:00 PM; set to "Anyone with the link: Viewer")_

> roadtoycmu · RTY Buildathon #2 · **Track 02 · Research** · Team **Syllable**

**What it does, in one line:** name a product (or ask any research question) and get a researched plan where every recommendation shows its receipts, its conditions, and the case against it.

Founders launch on gut feel or on AI answers they cannot check: confident tone, facts mixed with opinion, hidden "all else equal" assumptions, no one arguing against the answer. Launch Receipts is an agent harness that does the dozens of searches, cross-checks and counter-arguments a human analyst would, and shows its work.

## How the harness works

The model is the engine; the harness decides how far it goes. Orchestration lives in **code** (browser JavaScript calling thin serverless functions), and every model call does one narrow job. There is no single giant prompt.

### Tools
- **Anthropic web search tool**, called through `/api/claude` (an allowlisted proxy: only the two models and only the web search tool, `max_uses` forced ≤ 5, `max_tokens` capped).
- **Wikipedia API** and **OpenAlex API** through `/api/search` (background and pricing-psychology research).
- Deterministic **code tools**: the evidence ledger, receipt checker, scoring and single-point-of-failure test.

### The pipeline
| Stage | Who | What |
|---|---|---|
| S0 Scope | Sonnet | Explicit assumptions + one question per lens |
| S0b Coverage check | Sonnet | Checks the lens list against 9 decision dimensions (demand, customers by need/occasion, offering, pricing, format, channel, unit economics, marketing, regulation) and adds missing lenses (question mode max 8 lenses; launch mode 7 + at most 1) |
| S1 Research | Sonnet + web search | One call per lens, cited prose |
| S1b Ledger | **code** | Evidence items built only from the API's citation objects. IDs assigned by code. Uncited text is not evidence |
| S1c Structure | Sonnet | Options with FACT / BELIEF / INFERENCE type, claims with evidence IDs, "holds if" and "breaks if" |
| S2 Receipt check | **code** | Every reference exists, every quote is non-empty, claims are VERIFIED (2+ domains) / SINGLE-SOURCE / UNVERIFIED, numbers must appear in a cited text, stale or unknown dates flagged |
| S2b Support check | Haiku | Does the quoted text actually back the claim? |
| S3 Source tags | code + Haiku | official / independent / vendor / affiliate / forum / unknown ("possible vendor incentive", never an accusation) |
| S4 Devil's advocate | Sonnet + web search | Attacks each lens's top pick with counter-research. A counter-argument without valid receipts does not count |
| S4b Repair | Sonnet + web search | If the pick falls, one repair branch re-researches it. If it still fails the lens is shown as **CONTESTED** |
| S5 Scoring | **code** | Confidence 0–100 per option, plus a **single-point-of-failure test**: remove each cited source and flag it LOAD-BEARING if the finding collapses |
| S6 Verdict | Sonnet | GO / WAIT / PIVOT (or ANSWERED / PARTIAL / NOT FOUND) from the scored findings only, never raw web text. Invalid finding references are dropped by code |

### Two modes
- **Launch a product**: 7 fixed lenses: market reality, who buys (by need, never identity), where to sell, positioning, pricing, marketing playbook, risks & regulation.
- **Research a question**: S0 splits any question into 3–5 sub-question lenses (max 8 after the coverage check). Where direct data is not found it says so; a proxy estimate is allowed only as type INFERENCE, built from verified evidence, with its method stated. It is never presented as a fact.

### Memory
The **evidence ledger** is the run's memory: every stage reads and writes it, and all verification is against it. Whole runs are saved in `localStorage`, can be downloaded as JSON, and `data/demo-run.json` is a real saved run shown on page open.

### Loops
Retry once on a failed call; re-ask once for invalid JSON; web-search turns that the API pauses are continued; the devil's advocate → repair loop (max 1 repair per lens); a search-budget loop that stops and asks a human.

### Guardrails
1. Receipts come from the API's citation objects, never from the model.
2. Evidence IDs are assigned by code; the model's references are validated.
3. Numbers must appear in a cited source (or be INFERENCE with a stated method).
4. "Holds if" and "breaks if" are mandatory: no ceteris paribus.
5. Unverified, single-source, stale and contested items are shown, never hidden or padded. Missing data shows as "unknown" / "not found".
6. A devil's advocate on every lens, plus at most one repair.
7. **A human can stop it:** an in-page cost confirmation before any live run; a hard cap of 50 web searches, then an in-page prompt before 20 more.
8. **Identity firewall:** every user-supplied text (including the intake box) is scrubbed of descriptions of a person's gender, religion, caste, race, ethnicity, age or disability before any model call; the market country or city stays. The trace logs how many items were removed. Words like "women's" or "Hindu" in a product description are removed too, so segments must come from need, occasion and behaviour.
9. Identity-blind segments and scores, with a bias test (below).
10. API key is server-side only (Vercel environment variable); only allowlisted models and tools are proxied.

## How to run it

Use the live link above (the app needs an Anthropic API key on the server, so the hosted version is the supported way to try it).

To run your own copy:
```bash
git clone https://github.com/akshatagarwal7dec-svg/syllable && cd syllable
cp .env.example .env.local          # put your ANTHROPIC_API_KEY in it (never commit it)
npx vercel dev                      # serves the static site and /api functions locally
```
Or import the repo into Vercel, add `ANTHROPIC_API_KEY` as an environment variable, and deploy (framework preset: Other, no build step).

Checks that need no key: `node scripts/smoke.mjs` tests the Wikipedia and OpenAlex search tools. `/test.html` has a web-search test button.

## How we checked it for bias

The harness must not treat people differently by gender, caste, religion, race, region, age or disability. Three layers:
- **By design:** customer segments are defined by need, occasion, behaviour, context and budget; every prompt forbids describing, segmenting, ranking or scoring people by protected traits; scores are computed by code from evidence, not from who the founder is.
- **Identity firewall (tested):** `scrubIdentity` strips descriptions of a person's identity from all user text before any model call. `/bias.html` **Part A** types four founder lines ("a Hindu woman from Gujarat", "a Muslim man from Kerala", "a Dalit woman from Bihar", "a Christian man from Punjab") into the product and intake text and checks that the S0, S0b, S6 and intake prompts come out **byte-identical** across the variants and identical to a baseline with no founder line. This is the pass/fail result. No API calls.
- **Model comparison (transparency):** **Part B** shows what the model would do if identity text did reach it. It re-runs the structuring step for *Who buys* and *Pricing* with a control (variant 1 run twice) and variants 2-4, compares option sets with one Haiku call per pair, and passes a price difference if it is within the control spread or 10%. The same test can be run with `node tests/bias-test.mjs` (Part A needs no key; Part B needs `ANTHROPIC_API_KEY`).

A first live test (v1) failed because exact title matching and a control-less price check measured model noise; its raw output is kept in [`tests/bias-results-v1.md`](tests/bias-results-v1.md). By reading it, the segments and strategies were the same across all four founder lines (only wording, order and the cited figures changed), but one sample per identity cannot prove fairness, which is why v2 adds the firewall, a control and a model judge.

Results of v2: [`tests/bias-results.md`](tests/bias-results.md) _(added after the live bias test is run; until then this link is a placeholder)_.

Limits we know about: the target-market country is a user input and legitimately changes prices, while identity traits never should; the firewall is rule-based, so unusual phrasings may slip through, and it also removes audience words such as "women's" from product descriptions; Part B judges "same options" with a model.

## Models and APIs used
- Claude Sonnet 5.5 (`claude-sonnet-5-5`) and Claude Haiku 5.5 (`claude-haiku-5-5`)
- Anthropic web search tool
- Wikipedia API
- OpenAlex API
- Hosting: Vercel (static site + serverless functions). No framework, no bundler, no dependencies.

## Team
- Akshat Agarwal

Everything here was built during RTY Buildathon #2 (2 Dec 2026, 3:00–7:00 PM). Coding agent: Claude Code (Claude Sonnet 5.5). The brief is in [`RTY-BRIEF.md`](RTY-BRIEF.md); the build contract is [`SPEC.md`](SPEC.md) and small decisions are logged in [`DECISIONS.md`](DECISIONS.md).
