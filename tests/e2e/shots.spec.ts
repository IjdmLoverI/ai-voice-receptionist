import { expect, test, type Page } from "@playwright/test";
import { say, startCall, transcript } from "./helpers";

/**
 * Walks the main flow the way a client would, at a phone width and a desktop width,
 * and saves screenshots to shots/ (CI uploads them as an artifact).
 */
const SIZES = [
  { label: "390", width: 390, height: 844, name: "Robin Okafor", phone: "503 555 0188", day: "Thursday" },
  { label: "1440", width: 1440, height: 960, name: "Sam Rivera", phone: "503 555 0199", day: "Wednesday" },
];

async function shot(page: Page, size: string, name: string, fullPage = false) {
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `shots/${size}-${name}.png`, fullPage });
}

for (const size of SIZES) {
  test(`main flow at ${size.label} px: call, book, log, calendar, outbox, settings`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    const narrow = size.width < 768;

    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await shot(page, size.label, "1-overview");

    await startCall(page);
    await say(page, `I'd like a short haircut next ${size.day} at 4pm`, /Shall I book that\?/);
    await say(page, "yes please", /first and last name/);
    await say(page, size.name, /phone number/);
    await say(page, size.phone, /You're all set/);
    await shot(page, size.label, "2-call");
    await say(page, "no, that's all, thanks", /Thanks for calling/);
    await expect(transcript(page)).toContainText(/confirmation code is CF-\d{4}/);

    await page.getByRole("link", { name: /Open the transcript/ }).click({ timeout: 20_000 });
    await expect(page.getByRole("heading", { level: 1, name: size.name })).toBeVisible();
    await shot(page, size.label, "3-transcript");

    await page.getByRole("link", { name: "See it in the calendar" }).click();
    const seen = narrow ? page.getByTestId("agenda").getByText(size.name) : page.getByTestId("booking").filter({ hasText: size.name });
    await expect(seen.first()).toBeVisible();
    await shot(page, size.label, "4-bookings");

    await page.goto("/inbox?tab=outbox");
    await expect(page.getByTestId("outbox").locator("li").first()).toContainText("you're booked for a Short haircut");
    await shot(page, size.label, "5-outbox");

    await page.goto("/calls");
    await expect(page.getByText(size.name).first()).toBeVisible();
    await shot(page, size.label, "6-call-log");

    await page.goto("/settings");
    const greeting = page.getByLabel("Greeting (the first thing callers hear)");
    const original = await greeting.inputValue();
    await greeting.fill(`Hello from Copper Fern, ${size.label} px test.`);
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Settings saved" })).toBeVisible();
    await shot(page, size.label, "7-settings", true);
    await greeting.fill(original);
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Settings saved" })).toBeVisible();
  });
}
