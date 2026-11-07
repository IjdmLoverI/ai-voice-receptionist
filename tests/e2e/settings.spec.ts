import { expect, test } from "@playwright/test";
import { say, startCall, transcript } from "./helpers";

test.describe("settings", () => {
  test("a new greeting is used on the next call, and bad input is rejected", async ({ page }) => {
    await page.goto("/settings");
    const greeting = page.getByLabel("Greeting (the first thing callers hear)");
    const original = await greeting.inputValue();
    await greeting.fill("Hello from Copper Fern Salon! How can I help?");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Settings saved" })).toBeVisible();

    await startCall(page);
    await expect(transcript(page)).toContainText("Hello from Copper Fern Salon!");

    await page.goto("/settings");
    await page.getByLabel("Transfer calls to (front desk)").fill("12");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Some fields need attention" })).toBeVisible();

    await page.reload();
    await page.getByLabel("Greeting (the first thing callers hear)").fill(original);
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Settings saved" })).toBeVisible();
  });

  test("closing a day changes what the receptionist says", async ({ page }) => {
    await page.goto("/settings");
    await page.getByRole("checkbox").nth(5).uncheck();
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Settings saved" })).toBeVisible();

    await startCall(page);
    await say(page, "What are your hours on Saturday?", /closed on Saturdays/);

    await page.goto("/settings");
    await page.getByRole("checkbox").nth(5).check();
    await page.getByLabel("Saturday opening time").fill("09:00");
    await page.getByLabel("Saturday closing time").fill("17:00");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Settings saved" })).toBeVisible();
  });

  test("navigation works from the mobile menu @mobile", async ({ page, isMobile }) => {
    test.skip(!isMobile, "mobile menu only");
    await page.goto("/");
    await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Bookings" }).click();
    await expect(page.getByRole("heading", { name: "Bookings" })).toBeVisible();
  });
});
