// Smoke test for the search tools. Needs network, no API key.
// Run: node scripts/smoke.mjs
import { searchWikipedia, searchOpenAlex } from "../api/search.js";

const Q = "pricing psychology charm pricing";
let failed = false;

for (const [name, fn, fields] of [
  ["wikipedia", searchWikipedia, ["id", "source", "title", "url", "text"]],
  ["openalex", searchOpenAlex, ["id", "source", "title", "url", "year", "citations", "venue", "is_retracted", "funders", "text"]],
]) {
  try {
    const results = await fn(Q, 5);
    console.log(`\n[${name}] ${results.length} results for "${Q}"`);
    for (const r of results) {
      console.log(`  - ${r.title}\n    ${r.url}  (text: ${r.text.length} chars)`);
    }
    if (results.length === 0) throw new Error("no results");
    const missing = fields.filter((f) => !(f in results[0]));
    if (missing.length) throw new Error(`missing fields: ${missing.join(", ")}`);
    console.log(`  OK: shape has ${fields.join(", ")}`);
  } catch (e) {
    failed = true;
    console.log(`\n[${name}] FAILED: ${e.message}`);
  }
}

process.exit(failed ? 1 : 0);
