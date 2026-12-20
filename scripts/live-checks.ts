import nextEnv from "@next/env";
import { writeFileSync } from "node:fs";
nextEnv.loadEnvConfig(process.cwd());
if (!process.env.SEC_USER_AGENT?.match(/\S+@\S+\.\S+/)) {
  console.error("Set SEC_USER_AGENT with a contact email before running live checks.");
  process.exit(1);
}
if (!!process.env.REDIS_REST_TOKEN !== !!process.env.REDIS_REST_URL) {
  console.error("Supply both Redis settings or leave both unset for a standalone check.");
  process.exit(1);
}
const { runLiveChecks } = await import("../src/lib/evals/live");
const results = await runLiveChecks();
writeFileSync("live-results.json", JSON.stringify(results, null, 2) + "\n");
console.log(results.generatedAt, results.tested, "of", results.requested.length, "issuers tested");
console.table(results.summary);
if (!results.complete) process.exitCode = 1;
