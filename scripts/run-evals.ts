// Runs the offline evaluation suite and saves the results the /evals page shows.
import { writeFileSync } from "node:fs";
import { runOfflineEvals } from "../src/lib/evals/cases";

const results = await runOfflineEvals();
writeFileSync("src/data/eval-results.json", JSON.stringify(results, null, 2) + "\n");
for (const g of results.groups) console.log(`${g.passed === g.cases ? "PASS" : "FAIL"}  ${g.name}: ${g.passed}/${g.cases}`);
console.log(`\n${results.totals.passed}/${results.totals.cases} cases passed. Planted errors caught: ${results.adversarial.caught}/${results.adversarial.mutations}. False alarms on rounding: ${results.adversarial.falseAlarms}/${results.adversarial.roundingVariants}.`);
if (results.totals.passed !== results.totals.cases) process.exit(1);
