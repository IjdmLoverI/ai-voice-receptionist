import { expect, type Page } from "@playwright/test";

export async function startCall(page: Page) {
  await page.goto("/call");
  // Headless browsers have no audio device; keep the test independent of speech timing.
  const voice = page.getByRole("button", { name: /Voice on/ });
  if (await voice.isVisible()) await voice.click();
  await page.getByRole("button", { name: "Start call" }).first().click();
  await expect(page.getByTestId("call-status")).toContainText("Connected");
  await expect(transcript(page).getByText(/How can I help\?/)).toBeVisible();
}

export function transcript(page: Page) {
  return page.getByRole("log", { name: "Live transcript" });
}

/** Types a caller line and waits for the agent's reply to match. */
export async function say(page: Page, text: string, reply: RegExp) {
  const input = page.getByLabel("Type what you would say");
  await input.fill(text);
  await input.press("Enter");
  await expect(transcript(page).locator('[data-role="agent"]').last()).toContainText(reply, { timeout: 20_000 });
}
