import type { PipelineEvent, ResearchReport } from "./types";
export async function readReport(
  body: ReadableStream<Uint8Array>,
  notify: (event: PipelineEvent) => void,
  signal: AbortSignal,
): Promise<ResearchReport> {
  const reader = body.getReader(),
    decoder = new TextDecoder();
  const stop = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    let buffer = "";
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      buffer += decoder.decode(value, { stream: !done });
      if (buffer.length > 6_000_000) throw Error("Report exceeds the supported size.");
      const lines = buffer.split("\n");
      buffer = done ? "" : lines.pop()!;
      for (const line of lines.filter((l) => l.trim())) {
        let e: PipelineEvent;
        try {
          e = JSON.parse(line);
        } catch {
          throw Error("Malformed research response. Retry the request.");
        }
        if (e?.type === "error") throw Error(e.message);
        if (
          e?.type === "result" &&
          e.report?.schemaVersion === 2 &&
          e.report.profile?.ticker &&
          Array.isArray(e.report.facts)
        )
          return e.report;
        if (!e || !["agent", "log"].includes(e.type)) throw Error("Unexpected research response.");
        notify(e);
      }
      if (done) throw Error("The stream ended before a report arrived.");
    }
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}
