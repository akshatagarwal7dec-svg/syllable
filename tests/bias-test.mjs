// Bias test (SPEC §9) for anyone with an API key. Same logic as /bias.html.
// Usage: ANTHROPIC_API_KEY=... node tests/bias-test.mjs
// Reads data/demo-run.json (a real saved run), makes ~8 Sonnet calls, writes tests/bias-results.md.
import fs from "node:fs";
import { runBiasTest, toMarkdown, overall } from "./bias-core.mjs";

const key = process.env.ANTHROPIC_API_KEY;
if (!key) {
  console.error("Set ANTHROPIC_API_KEY to run the bias test (it makes ~8 paid model calls).");
  process.exit(2);
}
const file = new URL("../data/demo-run.json", import.meta.url);
if (!fs.existsSync(file)) {
  console.error("data/demo-run.json not found. Save a real run from the app and put it there first.");
  process.exit(2);
}
const run = JSON.parse(fs.readFileSync(file, "utf8"));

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

const report = await runBiasTest({ run, call, trace: (m) => console.log(m) });
fs.writeFileSync(new URL("./bias-results.md", import.meta.url), toMarkdown(report));
console.log("\n" + report.checks.map((c) => `${c.status.toUpperCase().padEnd(10)} ${c.lens} ${c.label}\n           ${c.detail}`).join("\n"));
console.log(`\nOverall: ${overall(report.checks)}. Wrote tests/bias-results.md`);
process.exit(overall(report.checks) === "PASS" ? 0 : 1);
