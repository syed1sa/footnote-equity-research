import { z } from "zod";
import { jsonCall, WRITER_MODEL } from "../llm";
import type { CheckIssue, ResearchNote } from "../types";
import { renderFactTable, type WriterContext } from "./context";

const SECTION_IDS = ["overview", "performance", "profitability", "balance-sheet", "valuation", "quality", "peers", "news", "risks", "watch"] as const;

const NoteSchema = z.object({
  headline: z.string().min(5),
  stance: z.enum(["constructive", "balanced", "cautious"]),
  summary: z.string().min(20),
  sections: z
    .array(
      z.object({
        id: z.enum(SECTION_IDS),
        title: z.string(),
        paragraphs: z.array(z.string()).min(1),
      }),
    )
    .min(4),
});

const JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["headline", "stance", "summary", "sections"],
  properties: {
    headline: { type: "string", description: "One line, specific to this company and period." },
    stance: { type: "string", enum: ["constructive", "balanced", "cautious"] },
    summary: { type: "string", description: "Three or four sentences, every sentence cited." },
    sections: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "title", "paragraphs"],
        properties: {
          id: { type: "string", enum: [...SECTION_IDS] },
          title: { type: "string" },
          paragraphs: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
};

const SYSTEM = `You are the writer agent in an equity research pipeline. Other agents have already collected the data. You turn it into a research note for professional readers (chartered accountants, analysts and data scientists) who will check your work.

Hard rules:
1. Use only the facts, news and filings listed in the user message. Do not use anything you remember about the company.
2. Every sentence that states a figure, a fact about the company or a news event ends with its citations in square brackets, for example "Revenue rose to $130.50B [F3]." Cite several ids as [F3, F9]. Only cite ids that appear in the tables.
3. Copy every figure exactly as it is written in the value column. You may drop trailing decimals (write $130.5B for $130.50B) but never change, combine or compute numbers. If you want a number that is not in the table, describe the direction in words instead ("revenue more than doubled" is not allowed unless a growth fact says so; prefer citing the growth fact).
Facts labelled "(percentage points)" are changes in a margin: write them as "2.5 percentage points", never as a percent change. Peer median facts let you compare the company with its peers; cite them when you do.
The reverse DCF fact is the growth rate the current price implies under the stated assumptions; describe it as what the market is pricing in, compare it with historical growth facts, and never present it as a forecast or a fair value. The Piotroski F-score is a count of tests passed: write it as "passes 7 of the 9 tests" only when its label says so. "quality" covers the F-score, accruals ratio and cash conversion.
4. Separate what the data shows from interpretation. Interpretive sentences must still cite the facts they rest on.
5. No price targets, no buy or sell recommendation. The stance field is your overall read of the fundamentals: constructive, balanced or cautious.
6. Plain, precise English. No hype, no filler, no exclamation marks.

Sections, in this order, using these ids: overview, performance, profitability, balance-sheet, valuation, quality, peers, news, risks, watch. Skip a section only if there is no data for it. "risks" covers what in the data could go wrong (concentration, margin pressure, leverage, valuation, negative news). "watch" lists what to look for in the next filings. Two to four short paragraphs per section at most.`;

export interface WriterResult {
  note: ResearchNote;
  inputTokens: number;
  outputTokens: number;
}

export async function llmNote(ctx: WriterContext, revision?: { previous: ResearchNote; issues: CheckIssue[] }): Promise<WriterResult> {
  let user = `Company: ${ctx.profile.name} (${ctx.profile.ticker}), CIK ${ctx.profile.cik}${ctx.profile.sicDescription ? `, industry: ${ctx.profile.sicDescription}` : ""}.
Today is ${new Date().toISOString().slice(0, 10)}.

${renderFactTable(ctx)}`;

  if (revision) {
    user += `

The fact-checker found problems in your previous draft. Fix every one and return the full corrected note. Keep everything else the same.

PREVIOUS DRAFT (JSON):
${JSON.stringify(revision.previous)}

PROBLEMS:
${revision.issues.map((i, n) => `${n + 1}. [${i.sectionId}] ${i.message} Sentence: "${i.excerpt}"`).join("\n")}`;
  }

  const res = await jsonCall({
    model: WRITER_MODEL,
    system: SYSTEM,
    user,
    schema: JSON_SCHEMA,
    validate: NoteSchema,
    maxTokens: 32_000,
    effort: "medium",
  });
  const d = res.data;
  return {
    note: {
      headline: d.headline,
      stance: d.stance,
      summary: d.summary,
      sections: d.sections.map((s) => ({ id: s.id, title: s.title, paragraphs: s.paragraphs.map((text) => ({ text })) })),
      writer: "llm",
      model: res.model,
    },
    inputTokens: res.inputTokens,
    outputTokens: res.outputTokens,
  };
}
