import { test, expect } from "@playwright/test";
test("report readiness on a throttled mobile profile", async ({ browser }, info) => {
  for (let i = 1; i <= 3; i++) {
    for (const [label, port] of [
      ["baseline", 3378],
      ["revised", 3377],
    ] as const) {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
      try {
        const page = await context.newPage();
        const session = await context.newCDPSession(page);
        await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
        await session.send("Network.enable");
        await session.send("Network.emulateNetworkConditions", {
          offline: false,
          latency: 80,
          downloadThroughput: 200000,
          uploadThroughput: 95000,
        });
        await page.goto("http://127.0.0.1:" + port + "/demo", { waitUntil: "commit" });
        await page.getByRole("heading", { name: "Acme Analytics Inc.", exact: true }).waitFor({ timeout: 45000 });
        await page.locator("article h2").first().waitFor({ timeout: 20000 });
        const result = await page.evaluate(async () => {
          await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
          return { ms: Math.round(performance.now()), width: document.documentElement.scrollWidth };
        });
        console.log({ iteration: i, label, ...result });
        if (i === 1) await page.screenshot({ path: info.outputPath(label + ".png") });
        if (label === "revised") expect(result.width).toBe(390);
      } finally {
        await context.close();
      }
    }
  }
});
