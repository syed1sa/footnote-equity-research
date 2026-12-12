// Runs accounting identity checks on real SEC data for a panel of companies.
// Needs internet access and SEC_USER_AGENT. Saves results for the /evals page.
import { writeFileSync } from "node:fs";
import { runLiveChecks } from "../src/lib/evals/live";

const results = await runLiveChecks();
writeFileSync("src/data/live-results.json", JSON.stringify(results, null, 2) + "\n");
for (const s of results.summary) console.log(`${s.check}: ${s.pass} pass, ${s.fail} fail, ${s.na} not applicable`);
