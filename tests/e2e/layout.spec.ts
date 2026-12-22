import { expect, test, type Page } from "@playwright/test";
import { say, startCall } from "./helpers";

const WIDTHS = [320, 390, 600, 768, 900, 962, 1024, 1100, 1366, 1920];
const HEIGHTS = [900, 700];

/** Problems a reader would notice: sideways scroll, content past the edge, clipped text, small scroll boxes. */
async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    const name = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}.${String(el.getAttribute("class") ?? "").split(" ").slice(0, 3).join(".")}`;
    if (document.documentElement.scrollWidth > vw) out.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${vw})`);
    for (const el of Array.from(document.body.querySelectorAll("*"))) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (el.closest(".skip-link, .sr-only")) continue;
      const scrollsX = /auto|scroll/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1;
      const scrollsY = /auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1;
      const insideScroller = (() => {
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1) return true;
        }
        return false;
      })();
      if (!insideScroller && (box.right > vw + 1 || box.left < -1)) out.push(`${name(el)} sticks out (${Math.round(box.left)}..${Math.round(box.right)} of ${vw})`);
      if (scrollsX && el.clientWidth > 0) out.push(`${name(el)} scrolls sideways inside itself`);
      if (scrollsY && el.clientHeight < 240 && el.tagName !== "TEXTAREA" && !el.hasAttribute("data-scroll-ok")) out.push(`${name(el)} is a small scroll box (${el.clientHeight}px high)`);
      const clips = /hidden|clip/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1 && style.textOverflow !== "ellipsis";
      if (clips && el.children.length === 0 && el.tagName !== "INPUT") out.push(`${name(el)} clips its text`);
    }
    return out.slice(0, 12);
  });
}

async function expectClean(page: Page, label: string) {
  await page.waitForLoadState("networkidle");
  expect(await layoutProblems(page), label).toEqual([]);
}

const PAGES = [
  ["overview", "/"],
  ["call page", "/call"],
  ["call log", "/calls"],
  ["bookings", "/bookings"],
  ["inbox", "/inbox"],
  ["sms outbox", "/inbox?tab=outbox"],
  ["settings", "/settings"],
  ["not found", "/nope"],
] as const;

test.describe("layout at every width", () => {
  for (const height of HEIGHTS) {
    for (const width of WIDTHS) {
      test(`${width}x${height}`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        for (const [label, path] of PAGES) {
          await page.goto(path);
          await expectClean(page, `${label} at ${width}x${height}`);
        }
        await page.goto("/calls?outcome=booked");
        await page.locator("tbody tr a, main a[href^='/calls/']").first().click();
        await expect(page.getByRole("heading", { name: "Summary" })).toBeVisible();
        await expectClean(page, `call detail at ${width}x${height}`);

        if (width < 1024) {
          await page.goto("/");
          await page.getByRole("button", { name: "Open menu" }).click();
          await expectClean(page, `menu open at ${width}x${height}`);
        }
      });
    }
  }

  test("call in progress, long text, at 320 and 1024", async ({ page }) => {
    for (const width of [320, 1024]) {
      await page.setViewportSize({ width, height: 700 });
      await startCall(page);
      await say(page, "Do you have anything for a blowout on Friday?", /Which would you like\?/);
      await page.getByLabel("Type what you would say").fill(`${"Averyveryverylongwordwithoutanybreaks".repeat(4)} please`);
      await expectClean(page, `call in progress at ${width}`);
      await page.goto("/call");
    }
  });
});
