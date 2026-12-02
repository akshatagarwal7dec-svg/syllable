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

Write one specific, searchable research question per lens, tailored to this product and market. List every assumption you are making explicitly (no "all else equal"). Do not state any number or fact about the market that is not in the input above.

Return this JSON:
{"product":"", "category":"", "market":"", "assumptions":["explicit assumption"],
 "lensQuestions":{"L1":"","L2":"","L3":"","L4":"","L5":"","L6":"","L7":""}}`,
  };
}

// ---------- S1 Advocate research (web search) ----------
export function researchPrompt(scope, lens, question, extra = "") {
  return {
    system: `You are a launch researcher with a web search tool. ${RULES}`,
    user: `Product: ${scope.product} (${scope.category}) for the ${scope.market} market.
Assumptions: ${(scope.assumptions || []).join("; ") || "none stated"}

Lens: ${lens.name}. ${lens.asks}
Research question: ${question}
${extra}
Research this using web search. Write short factual paragraphs, one point per paragraph, citing sources. Separate what is measured data from what customers or commentators believe. Say "not found" when you cannot find something.`,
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
    system: `You structure research evidence into options. ${RULES}\n${JSON_ONLY}`,
    user: `Product: ${scope.product} (${scope.category}) for the ${scope.market} market.
Lens ${lens.id}: ${lens.name}. ${lens.asks}
Question: ${question}

Evidence (use only this):
${JSON.stringify(items, null, 1)}

Produce exactly 3 options, or fewer if the evidence does not support 3 (then say what is missing in "notFound").
- Every claim must list evidenceIds taken from the evidence above.
- type: FACT = measured or official data; BELIEF = what customers or commentators say; INFERENCE = your reasoning from the evidence (still list the evidenceIds of its inputs).
- "conditions" (holds if ...) and "breaksIf" (fails if ...) are mandatory and must be specific.
- "numbers" may contain key figures only if each one appears in a cited_text above; otherwise leave it empty.
- No protected traits (gender, caste, religion, race, age, disability) in any segment or option.

Return this JSON:
{"lens":"${lens.id}","options":[
  {"title":"", "summary":"1-2 lines", "type":"FACT|BELIEF|INFERENCE",
   "claims":[{"text":"", "evidenceIds":["${lens.id}-E1"]}],
   "conditions":["holds if ..."], "breaksIf":["fails if ..."],
   "numbers":{"key figure name":"value as written in the source"}}],
 "notFound":["what could not be found"]}`,
  };
}
