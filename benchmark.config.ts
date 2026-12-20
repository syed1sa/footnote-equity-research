import { defineConfig } from "@playwright/test";
import app from "./playwright.config";
const baseline = process.env.FOOTNOTE_BASELINE;
if (!baseline) throw Error("Set FOOTNOTE_BASELINE to a trusted, built checkout of the prior version.");
export default defineConfig({
  ...app,
  testDir: "bench",
  timeout: 180000,
  webServer: [
    [app.webServer!].flat()[0],
    {
      cwd: baseline,
      command: "npm run start -- --hostname 127.0.0.1 --port 3378",
      url: "http://127.0.0.1:3378",
      reuseExistingServer: false,
      timeout: 90000,
      env: {
        NEXT_TELEMETRY_DISABLED: "1",
        ANTHROPIC_AUTH_TOKEN: "",
        ANTHROPIC_API_KEY: "",
        ACCESS_CODE: "fixture-code",
      },
    },
  ],
});
