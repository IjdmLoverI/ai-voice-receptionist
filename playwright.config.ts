import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.E2E_PORT ?? 3204);
const dataDir = ".data/e2e";

export default defineConfig({
  testDir: "./tests/e2e",
  // One shared data store: run the specs one after another.
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "retain-on-failure",
    locale: "en-US",
    ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, grep: /@mobile/ },
  ],
  webServer: {
    command: `node -e "require('fs').rmSync('${dataDir}',{recursive:true,force:true})" && npm run build && npx next start -p ${port}`,
    url: `http://localhost:${port}/api/health`,
    reuseExistingServer: false,
    timeout: 300_000,
    env: { DATA_DIR: dataDir, LLM_PROVIDER: "demo", SMS_PROVIDER: "outbox", RATE_LIMIT_CALLS: "1000", RATE_LIMIT_TURNS: "5000", NEXT_TELEMETRY_DISABLED: "1" },
  },
});
