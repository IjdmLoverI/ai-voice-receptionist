import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { say, startCall } from "./helpers";

async function expectNoSeriousViolations(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(
    serious.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")})`),
    `${label} has serious or critical axe violations`,
  ).toEqual([]);
}

const PAGES = [
  ["overview", "/"],
  ["call log", "/calls"],
  ["booked calls filter", "/calls?outcome=booked"],
  ["bookings week", "/bookings"],
  ["inbox messages", "/inbox"],
  ["sms outbox", "/inbox?tab=outbox"],
  ["settings", "/settings"],
] as const;

test.describe("accessibility (axe)", () => {
  for (const [label, path] of PAGES) {
    test(`${label} @mobile`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await expectNoSeriousViolations(page, label);
    });
  }

  test("call page, idle and mid-conversation @mobile", async ({ page }) => {
    await page.goto("/call");
    await expectNoSeriousViolations(page, "call page (idle)");
    await startCall(page);
    await say(page, "Do you have anything for a blowout on Friday?", /Which would you like\?/);
    await expectNoSeriousViolations(page, "call page (in a call)");
  });

  test("call transcript with the tool timeline @mobile", async ({ page }) => {
    await page.goto("/calls?outcome=booked");
    await page.locator("tbody tr a").first().click();
    await expect(page.getByRole("heading", { name: "Summary" })).toBeVisible();
    await expectNoSeriousViolations(page, "call transcript");
  });
});
