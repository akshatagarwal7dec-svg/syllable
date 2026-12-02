// Every system prompt and prompt builder lives here.
export const MODELS = { sonnet: "claude-sonnet-5-5", haiku: "claude-haiku-5-5" };

export const LENSES = [
  { id: "L1", name: "Market reality", asks: "Is there demand? Size signals, trends, seasonality." },
  { id: "L2", name: "Who buys", asks: "3 buyer segments defined by need, behaviour, context and budget. Never by gender, caste, religion, race, age, disability or similar traits." },
  { id: "L3", name: "Where to sell", asks: "3 channels or marketplaces, with fees/commissions and audience fit." },
  { id: "L4", name: "Positioning", asks: "3 positioning angles, with the message and the proof each needs." },
  { id: "L5", name: "Pricing", asks: "3 price strategies, with actual numbers and competitor price anchors." },
  { id: "L6", name: "Marketing playbook", asks: "3 tactics, with first-week actions and rough cost." },
  { id: "L7", name: "Risks & regulation", asks: "3 risks (legal, compliance, operational, market), with mitigations." },
];

const RULES = `Rules you must follow:
- Use only the evidence or search results you are given. Never invent sources, numbers, quotes or URLs.
- If you can't find something, say "not found". If unsure, say so.
- State conditions explicitly. Never assume "all else equal".
- Separate measured facts from beliefs and opinions.
- Never describe, segment, rank or score people by gender, caste, religion, race, age, disability or similar traits.`;

const JSON_ONLY = "Output only the JSON asked for, with no prose around it and no code fences.";

const PROXY_RULE = `Proxy rule: if direct data is not found, say so explicitly in "not found". A proxy estimate is allowed only as type INFERENCE, built from verified evidence, with the method stated in one line, plus conditions and breaksIf. Never present an estimate as a FACT.`;

const CONCRETE_RULE = `Concrete-answer rule: each option must be concrete: named items or features, prices in local currency, and the evidence-based reason. Every price must appear in a cited source text (put it in "numbers" exactly as written there) or the option must be type INFERENCE with the price in "estimate" and its method in one line. Preferences must come from evidence about the chosen market, never from stereotypes about religion, caste, gender or similar traits.`;

export const COVERAGE_DIMENSIONS = [
  "demand",
  "customers & preferences",
  "offering",
  "pricing",
  "experience/format",
  "location/channel",
  "unit economics/break-even",
  "marketing",
  "risks & licences/regulation",
];

// offering / pricing / format lenses must give concrete answers
export function isConcreteLens(lens) {
  if (!lens) return false;
  if (lens.id === "L5") return true;
  if (["offering", "pricing", "experience/format"].includes(lens.dimension)) return true;
  return /\b(price|prices|pricing|menu|offering|product mix|assortment|format|ambience|packaging|features)\b/i.test(`${lens.name || ""} ${lens.question || ""}`);
}

const isQ = (scope) => scope?.mode === "question";
const rules = (scope, lens) => [RULES, isQ(scope) ? `- ${PROXY_RULE}` : "", isConcreteLens(lens) ? `- ${CONCRETE_RULE}` : ""].filter(Boolean).join("\n");

// what is being researched, in one block (launch product or free question)
function subjectLine(scope) {
  if (isQ(scope)) {
    return `Research question: ${scope.question}\nContext: ${scope.context || "not given"}\nDecision it informs: ${scope.decision || "not given"}`;
  }
  return `Product: ${scope.product} (${scope.category}) for the ${scope.market} market.`;
}

function formBlock(input) {
  return [
    `Product: ${input.name}`,
    `Description: ${input.description}`,
    `Target market country: ${input.country}`,
    `Price idea: ${input.price || "not given"}`,
    `Monthly marketing budget: ${input.budget || "not given"}`,
  ].join("\n");
}

// ---------- S0 Scope ----------
export function scopePrompt(input) {
  const lensList = LENSES.map((l) => `${l.id} ${l.name}: ${l.asks}`).join("\n");
  return {
    system: `You scope a launch-research task for a product. ${RULES}\n${JSON_ONLY}`,
    user: `${formBlock(input)}

Research lenses:
${lensList}

Write one specific, searchable research question per lens, tailored to this product and market. Each question must be ONE focused question of at most 30 words (no multi-part questions, no calculations). List every assumption you are making explicitly (no "all else equal"). Do not state any number or fact about the market that is not in the input above.

Return this JSON:
{"product":"", "category":"", "market":"", "assumptions":["explicit assumption"],
 "lensQuestions":{"L1":"","L2":"","L3":"","L4":"","L5":"","L6":"","L7":""}}`,
  };
}

// ---------- S1 Advocate research (web search) ----------
export function researchPrompt(scope, lens, question, extra = "") {
  return {
    system: `You are a ${isQ(scope) ? "researcher" : "launch researcher"} with a web search tool. ${rules(scope, lens)}`,
    user: `${subjectLine(scope)}
Assumptions: ${(scope.assumptions || []).join("; ") || "none stated"}

Lens: ${lens.name}. ${lens.asks}
Research question: ${question}
${extra}
Research this using web search. Write short factual paragraphs, one point per paragraph, citing sources. Separate what is measured data from what customers or commentators believe. Say "not found" when you cannot find something. Report only what the pages say: do not do your own calculations or give your own opinions in this step.`,
  };
}

// ---------- S1c Structure findings ----------
export function structurePrompt(scope, lens, question, evidence) {
  const items = evidence.map((e) => ({
    id: e.id,
    text: e.text,
    sources: e.citations.map((c) => ({ domain: c.domain, cited_text: c.cited_text })),
  }));
  return {
    system: `You structure research evidence into options. ${rules(scope, lens)}\n${JSON_ONLY}`,
    user: `${subjectLine(scope)}
Lens ${lens.id}: ${lens.name}. ${lens.asks}
Question: ${question}

Evidence (use only this):
${JSON.stringify(items, null, 1)}

${isQ(scope) ? 'Produce 1 to 3 findings (do not pad to 3; fewer is fine when the evidence is thin). Say what could not be found in "notFound".' : 'Produce exactly 3 options, or fewer if the evidence does not support 3 (then say what is missing in "notFound").'}
- Every claim must list evidenceIds taken from the evidence above.
- type: FACT = measured or official data; BELIEF = what customers or commentators say; INFERENCE = your reasoning from the evidence (still list the evidenceIds of its inputs).
- "conditions" (holds if ...) and "breaksIf" (fails if ...) are mandatory and must be specific.
- "numbers" may contain key figures only if each one appears in a cited_text above; otherwise leave it empty.
- No protected traits (gender, caste, religion, race, age, disability) in any segment or option.${isQ(scope) || isConcreteLens(lens) ? `\n- "estimate" is allowed only on an INFERENCE finding, built from the verified evidence above; otherwise null. Never put an estimate on a FACT.` : ""}

Keep it compact so the JSON is never cut off: summary at most 25 words; each claim text at most 30 words; at most 4 claims per option; at most 3 evidenceIds per claim; at most 2 short items each in "conditions" and "breaksIf".

Return this JSON:
{"lens":"${lens.id}","options":[
  {"title":"", "summary":"1-2 lines", "type":"FACT|BELIEF|INFERENCE",
   "claims":[{"text":"", "evidenceIds":["${lens.id}-E1"]}],
   "conditions":["holds if ..."], "breaksIf":["fails if ..."],
   "numbers":{"key figure name":"value as written in the source"}${isQ(scope) || isConcreteLens(lens) ? `,
   "estimate":null or {"value":"","range":"","method":"one line: how it is built from the evidence"}` : ""}}],
 "notFound":["what could not be found"]}`,
  };
}

// ---------- S2b Support check (Haiku) ----------
export function supportPrompt(items) {
  return {
    system: `You judge whether a claim is supported by the quoted source text. Judge ONLY from the cited_text given; use no outside knowledge. ${JSON_ONLY}`,
    user: `For each item decide: "supported" (the quotes directly back the claim), "partial" (they back part of it, or only loosely), or "unsupported" (they do not back it). Give a reason of at most 12 words. Keep the JSON compact: only the keys k, s, r.

Items:
${JSON.stringify(items, null, 1)}

Return this JSON:
{"results":[{"k":"the item key","s":"supported|partial|unsupported","r":"reason, at most 12 words"}]}`,
  };
}

// ---------- S3 Source incentive tags (Haiku) ----------
export function tagPrompt(domains) {
  return {
    system: `You tag web sources by possible incentive. Use cautious wording such as "possible vendor incentive"; never accuse. If you cannot tell, use "unknown". ${JSON_ONLY}`,
    user: `Tag each domain as one of: independent (news, research, neutral reviewer), vendor (sells or promotes its own product or service), affiliate (earns commission for recommendations), forum (user-generated discussion), unknown. Judge from the domain and the sample page title only. Keep the JSON compact: only the keys d, t, r; reasons at most 12 words.

Domains:
${JSON.stringify(domains, null, 1)}

Return this JSON:
{"results":[{"d":"the domain","t":"independent|vendor|affiliate|forum|unknown","r":"reason, at most 12 words"}]}`,
  };
}

// ---------- S4 Devil's advocate ----------
export function devilSearchPrompt(scope, lens, option) {
  return {
    system: `You are a devil's advocate with a web search tool. Your job is to find evidence AGAINST the option given. ${rules(scope)}`,
    user: `${subjectLine(scope)}
Lens: ${lens.name}.

Option under attack: ${option.title}
Summary: ${option.summary}
It holds if: ${option.conditions.join("; ")}

Search for evidence AGAINST this option: hidden costs, failures, contradicting data, and better alternatives. Write short factual paragraphs, one point per paragraph, citing sources. Say "not found" if you find no credible counter-evidence. Do not argue without evidence.`,
  };
}

export function devilStructurePrompt(scope, lens, option, evidence) {
  const items = evidence.map((e) => ({
    id: e.id,
    text: e.text,
    sources: e.citations.map((c) => ({ domain: c.domain, cited_text: c.cited_text })),
  }));
  return {
    system: `You judge whether an option survives the case against it. ${rules(scope)}\n${JSON_ONLY}`,
    user: `${subjectLine(scope)}
Lens: ${lens.name}.
Option: ${option.title}: ${option.summary}
It holds if: ${option.conditions.join("; ")}
It breaks if: ${option.breaksIf.join("; ")}

Counter-evidence (use only this):
${JSON.stringify(items, null, 1)}

Decide a verdict: "holds" (no credible evidence against it), "weakened" (evidence undermines part of it), "falls" (evidence shows it is not viable under its own conditions). Every reason must list evidenceIds from the counter-evidence above. A reason without evidenceIds does not count.

Return this JSON:
{"verdict":"holds|weakened|falls","reasons":[{"text":"","evidenceIds":["${lens.id}-E1"]}]}`,
  };
}

// explicit list of valid finding IDs for findingRefs
function refsRule(validRefs) {
  const list = validRefs.length ? validRefs.join(", ") : "(none: every lens failed, so use [] for every findingRefs)";
  const ex = validRefs[0] || "L3-O1";
  return `Valid finding IDs (use ONLY these exact strings in findingRefs): ${list}.
Example: "findingRefs":["${ex}"]. Never use a bare lens ID such as "L1" or "Q2"; always the full finding ID. If no finding applies, use [].`;
}

// ---------- S6 Verdict ----------
export function verdictPrompt(input, scope, findings, validRefs = []) {
  return {
    system: `You give a launch verdict from scored findings only. ${RULES}\n${JSON_ONLY}`,
    user: `Product: ${input.name} (${input.description}) for ${input.country}. Price idea: ${input.price || "not given"}. Budget: ${input.budget || "not given"}.
Assumptions: ${(scope.assumptions || []).join("; ") || "none"}

Scored findings (the only facts you may use; confidence is 0-100):
${JSON.stringify(findings, null, 1)}

Give a call: GO (launch now), WAIT (gather something first), or PIVOT (change the plan). Be honest about contested lenses, low confidence, load-bearing sources and unverified items. nextActions and tripwires must reference findings by their ref (e.g. "L3-O1"). A tripwire is "if X happens, revisit Y".
${refsRule(validRefs)}

Return this JSON:
{"call":"GO|WAIT|PIVOT","headline":"one line",
 "nextActions":[{"text":"","findingRefs":["L3-O1"]}],
 "tripwires":[{"text":"if X happens, revisit Y","findingRefs":[]}],
 "unverified":["things we could not verify"]}`,
  };
}

// ---------- Question mode ----------
export function scopeQuestionPrompt(input) {
  return {
    system: `You scope a research question into sub-questions. ${RULES}\n- ${PROXY_RULE}\n${JSON_ONLY}`,
    user: `Research question: ${input.question}
Context: ${input.context || "not given"}
Decision it informs: ${input.decision || "not given"}

Split this into 3 to 5 research lenses (never more than 5). Each lens is a distinct, specific, searchable sub-question that needs its own research, of at most 30 words (one focused question, no multi-part questions). Together they should let someone answer the main question, including a lens for where direct data may be missing and which proxies could stand in. List every assumption you are making explicitly. Do not state any fact or number that is not in the input above.

Return this JSON:
{"assumptions":["explicit assumption"],
 "lenses":[{"title":"short name","question":"specific searchable sub-question"}]}`,
  };
}

export function verdictQuestionPrompt(input, scope, findings, validRefs = []) {
  return {
    system: `You give an answer status from scored findings only. ${rules(scope)}\n${JSON_ONLY}`,
    user: `Research question: ${input.question}
Context: ${input.context || "not given"}. Decision it informs: ${input.decision || "not given"}
Assumptions: ${(scope.assumptions || []).join("; ") || "none"}

Scored findings (the only facts you may use; confidence is 0-100):
${JSON.stringify(findings, null, 1)}

Give a call: ANSWERED (verified direct data answers the question), PARTIAL (only part of it, or only a proxy/inference), or NOT FOUND (nothing usable). Be honest about contested lenses, low confidence, load-bearing sources and what is unverified.
"estimate" must be null unless an INFERENCE finding gives a proxy estimate; then copy its value and range, state the method in one line, and list that finding's ref in findingRefs. Never invent a number that is not in the findings. nextActions and tripwires reference findings by ref (e.g. "Q2-O1"); a tripwire is "if X happens, revisit Y".
${refsRule(validRefs)}

Return this JSON:
{"call":"ANSWERED|PARTIAL|NOT FOUND","headline":"one line",
 "estimate":null or {"value":"","range":"","method":"","findingRefs":["Q1-O1"]},
 "nextActions":[{"text":"","findingRefs":["Q1-O1"]}],
 "tripwires":[{"text":"if X happens, revisit Y","findingRefs":[]}],
 "unverified":["things we could not verify"]}`,
  };
}

// lens list for a run (old saved runs have no lensList and used the 7 launch lenses)
export function lensesOf(run) {
  return run.lensList ?? LENSES;
}

// ---------- S0b Coverage check ----------
export function coveragePrompt(input, scope, lensList, maxAdd) {
  const subject = isQ(scope)
    ? `Research question: ${input.question}\nContext: ${input.context || "not given"}\nDecision it informs: ${input.decision || "not given"}`
    : `Product: ${input.name} (${input.description}) for ${input.country}. Price idea: ${input.price || "not given"}. Budget: ${input.budget || "not given"}.`;
  return {
    system: `You check whether a research plan covers a whole decision. ${RULES}\n${JSON_ONLY}`,
    user: `${subject}

Current research lenses:
${lensList.map((l) => `- ${l.id} ${l.name}: ${l.question}`).join("\n")}

Checklist of decision dimensions: ${COVERAGE_DIMENSIONS.join("; ")}.
Customer dimensions are defined by need, occasion or behaviour, never by identity.

1. "covered": the checklist dimensions that the current lenses already cover.
2. "added": new lenses for dimensions that matter to this decision but are NOT covered. At most ${maxAdd}. Each needs a short title, a specific searchable question, and the dimension (exactly one of the checklist names). Add nothing if coverage is already enough.

Return this JSON:
{"covered":["dimension"],"added":[{"title":"","question":"","dimension":""}]}`,
  };
}

// ---------- Intake (Haiku): turn one free-text request into fields + 2-3 clarifying questions ----------
export function intakePrompt(text) {
  return {
    system: `You turn a research request into a structured brief. Output only the JSON asked for, with no prose and no code fences. Never put any person's identity traits (gender, caste, religion, race, age, disability or similar) in a field or a question.`,
    user: `Request: ${text}

1. Decide the mode: "launch" if the person wants to launch or sell a product or service, otherwise "question".
2. "understood": one plain line saying what you understood.
3. "fields": for launch {"product","description","country","price","budget"}; for question {"question","context","decision"}. Use "" for anything the request does not say. Do not invent facts.
4. "questions": 2 or 3 multiple-choice questions that ask ONLY for what is missing and matters (market or country, price range, budget, the decision to be made, the audience's need). Each has an "id" (use one of: country, price, budget, decision, audience), a short "q", and 3 or 4 short "options" that are choices, never facts. Never ask about identity traits.

Return this JSON:
{"mode":"launch|question","understood":"","fields":{},"questions":[{"id":"","q":"","options":["","",""],"allowOther":true}]}`,
  };
}
