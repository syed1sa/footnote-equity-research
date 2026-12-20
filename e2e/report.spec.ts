import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
const demo = async (page: Page) => {
  await page.goto("/demo");
  await expect(page.getByRole("heading", { name: "Acme Analytics Inc." })).toBeVisible();
  await expect(page.getByText(/Fictional demo/).first()).toBeVisible();
};
const margin = (page: Page) => page.getByRole("button", { name: /^Operating margin 30/ }).first();
async function fits(page: Page) {
  const result = await page.evaluate(async () => {
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    const width = document.documentElement.clientWidth;
    const outside = Array.from(document.querySelectorAll("main *"))
      .filter((el) => el.getBoundingClientRect().right > width + 1 && !el.closest(".overflow-x-auto"))
      .slice(0, 4)
      .map((el) => [el.tagName, el.getAttribute("class"), el.getBoundingClientRect().right]);
    return { width, delta: document.documentElement.scrollWidth - width, outside };
  });
  expect(result.delta, JSON.stringify(result)).toBeLessThanOrEqual(1);
}
test("mobile through desktop, expanded evidence, keyboard sources and print", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await demo(page);
  await expect(page.getByText(/28 of 28 claims/)).toBeVisible();
  await expect(page.getByText("n=2", { exact: true }).first()).toBeVisible();
  await expect(page.locator("a[href*='sec.gov']")).toHaveCount(0);
  await expect(page.getByText("100/100")).toHaveCount(0);
  await page.getByRole("button", { name: /Show next/ }).click();
  for (const width of [320, 375, 390, 430, 768, 1024, 1100, 1280, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    await fits(page);
    const readable = await page.locator("article").evaluate((a) => a.scrollWidth <= a.clientWidth + 1);
    expect(readable).toEqual(true);
  }
  await page.setViewportSize({ width: 320, height: 760 });
  await margin(page).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const close = dialog.getByRole("button", { name: "Close" });
  await expect(close).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Copy record" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  await dialog.getByRole("button", { name: /^Revenue/ }).click();
  expect(await dialog.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  await dialog.getByText(/Back to Operating margin/).click();
  await expect(dialog.getByText(/operating income \/ revenue/i)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(margin(page)).toBeFocused();
  await page.getByRole("searchbox", { name: "Search evidence" }).fill("revenue 2025");
  await expect(page.locator("#ledger button").first()).toContainText("Revenue");
  await fits(page);
  await page.emulateMedia({ media: "print" });
  await expect(page.getByText(/Fictional demo/).first()).toBeVisible();
  const pdf = await page.pdf({ format: "A4" });
  expect(pdf.length).toBeGreaterThan(15000);
  expect(errors).toEqual([]);
});
test("recalculate, export and locally recheck files", async ({ page }) => {
  await demo(page);
  const rate = page.getByRole("slider", { name: /Discount rate/ });
  await rate.focus();
  await rate.press("ArrowRight");
  await expect(rate).toHaveAttribute("aria-valuetext", "9.25%");
  const terminal = page.getByRole("slider", { name: "Terminal growth" });
  await terminal.press("End");
  await rate.press("Home");
  await expect(rate).toHaveAttribute("aria-valuetext", "6.25%");
  await expect(terminal).toHaveAttribute("aria-valuetext", "6.00%");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await rate.press("ArrowRight");
  await expect(page.getByTestId("grid-center")).toHaveText(
    (await page.getByTestId("scenario-price").textContent())!,
  );
  await page.getByRole("button", { name: "Market-implied growth", exact: true }).click();
  await expect(page.getByTestId("scenario-price")).toHaveText("$87.00");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  const body = JSON.parse(await readFile(await (await download).path(), "utf8"));
  expect(body.scenario.discountRate).toBeCloseTo(0.0925, 8);
  expect(body.check).not.toHaveProperty("score");
  expect(body.generatorVersion).toBeTruthy();
  for (const [label, expected] of [
    ["Markdown", "Fictional demo"],
    ["Ledger CSV", "Fictional demo"],
  ]) {
    const ready = page.waitForEvent("download");
    await page.getByRole("button", { name: label, exact: true }).click();
    const file = await readFile(await (await ready).path(), "utf8");
    expect(file).toContain(expected);
    expect(file).toContain("87.00 USD per share");
  }
  const open = async (data: unknown) => {
    await page.goto("/open");
    await page.locator("input[type=file]").setInputFiles({
      name: "report.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
  };
  await open(body);
  await expect(page.getByText(/Imported · originals unconfirmed · Fictional/)).toBeVisible();
  await expect(rate).toHaveAttribute("aria-valuetext", "9.25%");
  await expect(page.getByTestId("scenario-price")).toHaveText("$87.00");
  await page.setViewportSize({ width: 320, height: 800 });
  await open({ ...body, profile: { ...body.profile, name: "AnUnbrokenName".repeat(60) } });
  await expect(page.getByRole("heading", { level: 1, name: /AnUnbrokenName/ })).toBeVisible();
  await fits(page);
  // A full native-currency amount must fit without splitting the digits at 320px.
  await open({
    ...body,
    referenceOnly: true,
    annual: [], quarters: [], prices: [], peers: [],
    valuation: undefined, quality: undefined, scenario: undefined,
    facts: [{
      ...body.facts[0], key: "ACME.original.revenue.us-gaap:Revenues.USD",
      label: "Revenues", unit: "text", value: "USD 113164000000",
    }],
  });
  const amount = page.getByText("USD 113,164,000,000", { exact: true });
  await expect(amount).toBeVisible();
  expect(await amount.evaluate((e) => e.clientHeight <= parseFloat(getComputedStyle(e).lineHeight) + 1)).toBe(true);
  await fits(page);
  body.note.summary = "Revenue was $99.99B [F77].";
  body.check.score = 100;
  await open(body);
  await expect(page.locator("main").getByRole("alert")).toContainText("withheld");
  await expect(page.getByText(/99\.99B/)).toHaveCount(0);
  await open({ profile: body.profile, facts: [], note: body.note });
  await expect(page.locator("main").getByRole("alert")).toContainText("incomplete");
});
test("live permissions, sign-out and access recovery", async ({ page }) => {
  await page.goto("/evals");
  await page.getByText("Run live checks", { exact: true }).click();
  await expect(page.getByLabel("Access code")).toBeVisible();
  await page.getByLabel("Access code").fill("wrong");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText("Check");
  await page.route("**/api/evals/live", (r) =>
    r.fulfill({ json: { generatedAt: null, summary: [], checks: [] } }),
  );
  await page.getByLabel("Access code").fill("fixture-code");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("accessCode"))).toBeNull();
  expect(
    (await page.context().cookies()).some((c) => c.name === "footnote_session" && c.httpOnly && c.secure),
  ).toBe(true);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/3377\/$/);
  expect((await page.request.post("/api/evals/live")).status()).toBe(401);
});
test("ignore old matches after typing another ticker", async ({ page }) => {
  await page.route("**/api/search?*", async (route) => {
    const q = new URL(route.request().url()).searchParams.get("q");
    if (q === "OLD") await new Promise((r) => setTimeout(r, 650));
    await route
      .fulfill({ json: { results: [{ name: "Company " + q, ticker: q, cik: "123", exchange: "NYSE" }] } })
      .catch(() => {});
  });
  await page.route("**/api/research", (route) => route.fulfill({ status: 401, json: {} }));
  await page.goto("/");
  const box = page.getByRole("combobox");
  await box.fill("ABC");
  await expect(page.getByRole("option")).toContainText("Company ABC");
  await box.press("ArrowDown");
  await box.fill("OLD");
  await page.waitForRequest((r) => r.url().includes("q=OLD"));
  await box.fill("NEW");
  await box.press("Enter");
  await expect(page.getByRole("option")).toContainText("Company NEW");
  await box.press("ArrowDown");
  await box.press("Enter");
  await expect(page).toHaveURL(/research\/NEW$/);
  await expect(page.getByLabel("Access code")).toBeVisible();
});
test("cancel and retry interrupted and malformed streams", async ({ page }) => {
  let attempt = 0;
  await page.route("**/api/research", async (r) => {
    attempt++;
    if (attempt === 1) {
      await new Promise((s) => setTimeout(s, 1100));
      await r.fulfill({ body: "" }).catch(() => {});
      return;
    }
    if (attempt === 2 || attempt === 3) {
      await r.fulfill({ body: attempt === 2 ? "" : "{\n" });
      return;
    }
    await r.continue();
  });
  const started = page.waitForRequest("**/api/research");
  await page.goto("/demo");
  await started;
  await page.getByRole("button", { name: "Cancel run" }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText("cancelled");
  for (const message of ["stream ended", "Malformed"]) {
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator("main").getByRole("alert")).toContainText(message);
  }
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Acme Analytics Inc." })).toBeVisible();
});
test("touch and mouse choose the same issuer, and leaving a pending run clears it", async ({
  browser,
  baseURL,
}) => {
  for (const touch of [false, true]) {
    const session = await browser.newContext({
      baseURL,
      hasTouch: touch,
      viewport: { width: touch ? 375 : 1280, height: 800 },
    });
    try {
      const page = await session.newPage();
      await page.route("**/api/search?*", (route) =>
        route.fulfill({ json: { results: [{ name: "Acme", ticker: "ACME", cik: "1", exchange: "Nasdaq" }] } }),
      );
      let release: () => void = () => {};
      const wait = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route("**/api/research", async (r) => {
        if (r.request().postDataJSON()?.demo) {
          await r.continue();
          return;
        }
        await wait;
        await r.fulfill({ status: 503, json: { error: "Previous run" } }).catch(() => {});
      });
      await page.goto("/");
      await page.getByRole("combobox").fill("Ac");
      const row = page.getByRole("option", { name: /ACME/ });
      const pending = page.waitForRequest("**/api/research");
      if (touch) await row.tap();
      else await row.click();
      await pending;
      await expect(page).toHaveURL(/research\/ACME$/);
      await page.getByRole("link", { name: "Demo", exact: true }).click();
      release();
      await expect(page.getByRole("heading", { name: "Acme Analytics Inc." })).toBeVisible();
      await expect(page.getByText("Previous run")).toHaveCount(0);
    } finally {
      await session.close();
    }
  }
});

test("default installation serves the demo but disables every live entry point", async ({ page, request }) => {
  const origin = "http://127.0.0.1:3379";
  await page.goto(origin);
  await expect(page.getByText(/live search is disabled/)).toBeVisible();
  await expect(page.getByRole("combobox")).toHaveCount(0);
  expect(await (await request.get(origin + "/api/health")).json()).toEqual({ live: false });
  for (const path of ["session", "research", "evals/live"]) {
    expect(
      (await request.post(origin + "/api/" + path, { data: { query: "ACME", code: "fixture-code" } })).status(),
    ).toBe(503);
  }
  expect((await request.get(origin + "/api/search?q=ACME")).status()).toBe(503);
  await page.getByRole("link", { name: /Explore the demo/ }).click();
  await expect(page.getByRole("heading", { name: "Acme Analytics Inc.", exact: true })).toBeVisible();
});
