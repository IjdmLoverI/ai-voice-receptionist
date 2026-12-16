/**
 * Captures the README screenshots from a running app (default http://localhost:3204)
 * with headless Chrome. Usage: npm run screenshots [-- --base http://localhost:3204]
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";

const args = process.argv.slice(2);
const base = args[args.indexOf("--base") + 1] && args.includes("--base") ? args[args.indexOf("--base") + 1]! : (process.env.BASE_URL ?? "http://localhost:3204");
const outDir = path.resolve("docs/screenshots");

async function shot(page: Page, name: string, fullPage = false) {
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage });
  console.log(`saved docs/screenshots/${name}.png`);
}

async function say(page: Page, text: string, expect: RegExp) {
  await page.getByLabel("Type what you would say").fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByRole("log", { name: "Live transcript" }).getByText(expect).last().waitFor({ timeout: 30_000 });
}

async function main() {
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, colorScheme: "light", locale: "en-US" });
  const page = await context.newPage();

  await page.goto(`${base}/call`);
  await page.getByRole("button", { name: "Voice on" }).click();
  await page.getByRole("button", { name: "Start call" }).first().click();
  await page.getByText(/How can I help\?/).waitFor();
  await say(page, "Hi! Do you have anything for highlights next Friday afternoon?", /Which would you like\?/);
  await say(page, "How much are highlights?", /\$140/);
  await say(page, "The second one please", /Just to confirm/);
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "call-page");
  await page.getByRole("button", { name: "Hang up" }).click();
  await page.getByText("Call ended").first().waitFor();

  await page.goto(`${base}/`);
  await shot(page, "overview");

  await page.goto(`${base}/calls`);
  await shot(page, "call-log");

  await page.goto(`${base}/calls?outcome=booked`);
  await page.locator("tbody tr a").first().click();
  await page.getByRole("heading", { name: "Summary" }).waitFor();
  await shot(page, "transcript", true);

  await page.goto(`${base}/bookings`);
  await page.getByRole("link", { name: "Next week" }).click();
  await page.getByTestId("booking").first().waitFor();
  await shot(page, "bookings");

  await page.goto(`${base}/inbox?tab=outbox`);
  await shot(page, "sms-outbox");

  await page.goto(`${base}/settings`);
  await shot(page, "settings");

  await context.close();
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "light" });
  const m = await mobile.newPage();
  await m.goto(`${base}/bookings`);
  await m.getByRole("link", { name: "Next week" }).click();
  await m.getByTestId("agenda").getByRole("listitem").first().waitFor();
  await shot(m, "mobile-bookings");
  await browser.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
