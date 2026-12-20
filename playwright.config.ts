import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";

const baseURL = "http://127.0.0.1:3377";
const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
export default defineConfig({
  testDir: "e2e",
  timeout: 45000,
  workers: 1,
  reporter: "list",
  expect: { timeout: 12000 },
  use: {
    baseURL,
    screenshot: "only-on-failure",
    launchOptions: { executablePath: existsSync(edge) ? edge : undefined },
  },
  webServer: [3377, 3379].map((port) => ({
    command: "npm run start -- --hostname 127.0.0.1 --port " + port,
    url: "http://127.0.0.1:" + port,
    timeout: 90000,
    reuseExistingServer: false,
    env: {
      FOOTNOTE_ORIGIN: "http://127.0.0.1:" + port,
      FOOTNOTE_LIVE: String(port === 3377),
      FOOTNOTE_SINGLE_PROCESS: "true",
      ACCESS_CODE: "fixture-code",
      SEC_USER_AGENT: "Local fixture test@example.invalid",
      REDIS_REST_TOKEN: "",
      REDIS_REST_URL: "",
      FOOTNOTE_SUPABASE_URL: "",
      FOOTNOTE_SUPABASE_KEY: "",
      FOOTNOTE_COORDINATOR_TOKEN: "",
      ANTHROPIC_API_KEY: "",
      ANTHROPIC_AUTH_TOKEN: "",
      VERCEL: "",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  })),
});
