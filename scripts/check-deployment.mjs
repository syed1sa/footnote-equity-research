import { writeFile } from "node:fs/promises";

const token = process.env.FOOTNOTE_CHECKS_TOKEN?.trim();
if (!token || !/^[a-f0-9]{64}$/.test(token)) throw Error("Missing checks credential");
const response = await fetch("https://footnote-equity-research.vercel.app/api/evals/live", {
  method: "POST",
  redirect: "error",
  headers: { Authorization: "Bearer " + token },
  signal: AbortSignal.timeout(120000),
});
if (!response.ok) throw Error("Accounting panel returned HTTP " + response.status);
const result = await response.json();
if (!Array.isArray(result.checks) || !Array.isArray(result.requested) || !Array.isArray(result.summary))
  throw Error("Missing accounting panel");
await writeFile("live-results.json", JSON.stringify(result, null, 2) + "\n");
console.table(result.summary);
const insufficient = result.requested.filter(
  (ticker) =>
    new Set(result.checks.filter((c) => c.ticker === ticker && c.status === "pass").map((c) => c.check))
      .size < 5,
);
if (
  !result.complete ||
  result.tested !== 12 ||
  new Set(result.requested).size !== 12 ||
  result.checks.some((c) => !["pass", "n/a"].includes(c.status)) ||
  insufficient.length
) {
  throw Error("Accounting panel incomplete or failed. Check the uploaded results.");
}
