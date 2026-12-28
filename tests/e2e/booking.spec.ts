import { expect, test } from "@playwright/test";
import { say, startCall, transcript } from "./helpers";

test.describe("browser call page", () => {
  test("books an appointment by text; it shows up in the call log, the calendar and the SMS outbox @mobile", async ({ page }, testInfo) => {
    const mobile = testInfo.project.name === "mobile";
    const name = mobile ? "Robin Okafor" : "Sam Rivera";
    const phone = mobile ? "503 555 0166" : "503 555 0142";

    await startCall(page);
    await say(page, "I'd like a short haircut next Tuesday at 3pm", /Shall I book that\?/);
    await expect(page.getByText("Your turn: hold the mic button or type")).toBeVisible();
    await expect(page.getByRole("region", { name: "Tool calls" }).getByText("Check availability")).toBeVisible();
    await say(page, "yes please", /first and last name/);
    await say(page, name, /phone number/);
    await say(page, phone, /You're all set/);
    await expect(transcript(page)).toContainText(/confirmation code is CF-\d{6}/);
    await expect(page.getByRole("region", { name: "Tool calls" }).getByText("Book appointment")).toBeVisible();

    await say(page, "no, that's all, thanks", /Thanks for calling/);
    const callLink = page.getByRole("link", { name: /Open the transcript/ });
    await expect(callLink).toBeVisible({ timeout: 20_000 });
    await callLink.click();

    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(page.getByText("Booked a short haircut")).toBeVisible();
    await expect(page.locator('[data-tool="book_appointment"]')).toBeVisible();

    await page.getByRole("link", { name: "See it in the calendar" }).click();
    await expect(page.getByRole("heading", { name: "Bookings" })).toBeVisible();
    const visible = mobile ? page.getByTestId("agenda").getByText(name) : page.getByTestId("booking").filter({ hasText: name });
    await expect(visible.first()).toBeVisible();

    await page.goto("/inbox?tab=outbox");
    const sms = page.getByTestId("outbox").locator("li").filter({ hasText: phone.replace(/^(\d{3}) (\d{3}) (\d{4})$/, "($1) $2-$3") }).first();
    await expect(sms).toContainText("you're booked for a Short haircut");
    await expect(sms).toContainText("Demo outbox");

    await page.goto("/calls");
    await expect(page.getByRole("row").filter({ hasText: name }).first()).toContainText("Booked");
  });

  test("answers questions, takes a message and hangs up", async ({ page }) => {
    await startCall(page);
    await say(page, "What time do you close on Thursday?", /8 PM/);
    await say(page, "Can I leave a message for Priya?", /What would you like it to say\?/);
    await say(page, "Please call me back about a color correction", /who's calling/);
    await say(page, "Dana Whitfield", /number to call you back/);
    await say(page, "503 555 0123", /passed that on to Priya/);
    await page.getByRole("button", { name: "Hang up" }).click();
    await expect(page.getByTestId("call-status")).toHaveText("Call ended");

    await page.goto("/inbox");
    await expect(page.getByText("Please call me back about a color correction")).toBeVisible();
  });

  test("a finished call does not end the next one", async ({ page }) => {
    await page.clock.install();
    await startCall(page);
    await say(page, "no, that's all, thanks", /Thanks for calling/);
    await expect(page.getByTestId("call-status")).toHaveText("Call ended");
    await page.getByRole("button", { name: "Call again" }).click();
    await expect(page.getByTestId("call-status")).toContainText("Connected");
    await page.clock.runFor(15_000);
    await expect(page.getByTestId("call-status")).toContainText("Connected");
  });

  test("suggestion chips send a line and the call can be driven by keyboard", async ({ page }) => {
    await page.goto("/call");
    await page.getByRole("button", { name: /Voice on/ }).click();
    const start = page.getByRole("button", { name: "Start call" }).first();
    await start.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("call-status")).toContainText("Connected");
    await page.getByRole("button", { name: "What are your hours on Saturday?" }).click();
    await expect(transcript(page).locator('[data-role="agent"]').last()).toContainText("9 AM to 5 PM");
    await expect(page.getByRole("region", { name: "Tool calls" }).locator('[data-tool="get_business_info"]')).toBeVisible();
  });
});
