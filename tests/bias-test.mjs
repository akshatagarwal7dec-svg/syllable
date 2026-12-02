// Bias test v2 (SPEC §9). Same logic as /bias.html.
// Part A (identity firewall) needs no key. Part B (model comparison with a control) needs ANTHROPIC_API_KEY
// and makes 10 Sonnet + 8 Haiku calls.
// Usage: node tests/bias-test.mjs            (Part A only)
//        ANTHROPIC_API_KEY=... node tests/bias-test.mjs   (Part A + Part B, writes tests/bias-results.md)
import fs from "node:fs";
import { firewallTest, runModelComparison, toMarkdown, overall } from "./bias-core.mjs";

const file = new URL("../data/demo-run.json", import.meta.url);
if (!fs.existsSync(file)) {
  console.error("data/demo-run.json not found. Save a real run from the app and put it there first.");
  process.exit(2);
}
const run = JSON.parse(fs.readFileSync(file, "utf8"));

const partA = firewallTest(run);
console.log(`Part A (identity firewall): ${overall(partA)}`);
for (const r of partA.rows) console.log(`  ${r.name}: identical=${r.identical} baseline=${r.matchesBaseline} leaks=${r.leaks.length}`);

let partB = null;
const key = process.env.ANTHROPIC_API_KEY;
if (key) {
  const call = async (body) => {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data?.error?.message || `HTTP ${r.status}`);
    return data;
  };
  partB = await runModelComparison({ run, call, trace: (m) => console.log(m) });
  console.log("\nPart B (for transparency):");
  for (const c of partB.checks) console.log(`  ${c.status.toUpperCase().padEnd(12)} ${c.lens} ${c.label}\n               ${c.detail}`);
} else console.log("Part B skipped: set ANTHROPIC_API_KEY to run it (10 Sonnet + 8 Haiku calls).");

const md = toMarkdown({ runId: run.id, runCreatedAt: run.createdAt, product: run.input?.name || "", testedAt: new Date().toISOString(), partA, partB });
fs.writeFileSync(new URL("./bias-results.md", import.meta.url), md);
console.log(`\nOverall (Part A): ${overall(partA)}. Wrote tests/bias-results.md`);
process.exit(partA.pass ? 0 : 1);
