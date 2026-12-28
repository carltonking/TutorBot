import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, rpc, signup } from "../helpers/helpers";

function rosterRow(page: Page, name: RegExp) {
  return page.locator("[data-sidebar-group] [data-roster-bot-id]").filter({
    has: page.locator("[data-roster-bot-name]").filter({ hasText: name }),
  });
}

test("created bots appear as regular bots and reorder among them", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `created-bots-${stamp}@rakazo.test`, "password12", "Test User");
  await completeOnboarding(page);
  await rpc(page, "bots/create", { name: "Alpha", computerMode: "team" });

  const composer = page.locator('textarea[name="chat-message"]');
  await composer.fill("spawn a bot named Scout to research venues");
  await page.keyboard.press("Enter");

  const scout = rosterRow(page, /Scout/);
  // The Counselor always stays pinned, so the created bot is compared with an ordinary one.
  const alpha = rosterRow(page, /^Alpha/);
  await expect(scout).toBeVisible({ timeout: 30_000 });
  await expect(alpha).toBeVisible();
  const sidebar = page.locator("aside").first();
  await expect(sidebar.getByRole("button", { name: /^(Collapse|Expand) Counselor$/ })).toHaveCount(
    0,
  );
  // Both rows use the same inset; creation provenance must not indent a bot.
  const inset = (row: ReturnType<typeof rosterRow>) =>
    row.evaluate((element) => getComputedStyle(element).paddingInlineStart);
  expect(await inset(scout)).toEqual(await inset(alpha));
  await page.mouse.move(1, 1);
  await captureScreenshot(page, testInfo, "sidebar-created-bots");

  await page.reload();
  await expect(scout).toBeVisible();
  await expect(alpha).toBeVisible();

  const rosterOrder = async () =>
    (await sidebar.locator("[data-roster-bot-name]").allTextContents()).filter(
      (name) => name !== "Counselor",
    );
  const before = await rosterOrder();
  expect(before).toHaveLength(2);
  const last = before[1] === "Scout" ? scout : alpha;
  await last.focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(rosterOrder).toEqual([before[1], before[0]]);

  await scout.click();
  await expect(page).toHaveURL(/\/app\/[^/]+$/);
  await expect(page.getByPlaceholder("Message Scout")).toBeVisible();
});
