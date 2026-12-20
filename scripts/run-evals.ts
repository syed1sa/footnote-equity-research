// The website snapshot changes only when --update is requested.
import { writeFileSync } from "node:fs";
import { runOfflineEvals } from "../src/lib/evals/cases";

const results = await runOfflineEvals();
if (process.argv.includes("--update"))
  writeFileSync("src/data/eval-results.json", JSON.stringify(results, null, 2) + "\n");
for (const g of results.groups)
  console.log(`${g.passed === g.cases ? "PASS" : "FAIL"}  ${g.name}: ${g.passed}/${g.cases}`);
console.log(
  `\n${results.totals.passed}/${results.totals.cases} cases passed. Planted errors caught: ${results.adversarial.caught}/${results.adversarial.mutations}. False alarms on rounding: ${results.adversarial.falseAlarms}/${results.adversarial.roundingVariants}.`,
);
for (const row of results.cases.filter((r) => !r.pass)) console.error(row);
if (
  results.totals.passed !== results.totals.cases ||
  results.adversarial.caught !== results.adversarial.mutations ||
  results.adversarial.falseAlarms
)
  process.exit(1);
