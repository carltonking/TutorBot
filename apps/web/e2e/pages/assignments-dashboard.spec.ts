import { expect, test } from "@playwright/test";

// Renders the Assignments dashboard over fake data in every state, in both themes and at a phone
// and a desktop width, saving screenshots and failing on sideways overflow.
const scenarios = ["full", "many", "empty", "never", "nosites", "failed", "signin"] as const;
const widths = { phone: 390, desktop: 1440 } as const;
const shotDir = process.env.ASSIGNMENT_SHOTS_DIR;

for (const scenario of scenarios) {
  for (const theme of ["light", "dark"] as const) {
    for (const [widthName, width] of Object.entries(widths)) {
      test(`assignments dashboard: ${scenario}, ${theme}, ${widthName}`, async ({ page }) => {
        await page.setViewportSize({ width, height: widthName === "phone" ? 3200 : 2000 });
        const started = Date.now();
        await page.goto(`/e2e/fixtures/assignments.html?scenario=${scenario}&theme=${theme}`);
        await expect(page.getByRole("heading", { name: "Assignments", exact: true })).toBeVisible();
        if (
          scenario === "full" ||
          scenario === "many" ||
          scenario === "failed" ||
          scenario === "signin"
        ) {
          await expect(page.getByRole("tab").first()).toBeVisible();
        }
        console.log(`${scenario}/${theme}/${widthName} ready in ${Date.now() - started}ms`);
        // Nothing may push the page wider than the screen.
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
        if (shotDir) {
          await page.screenshot({
            path: `${shotDir}/${scenario}-${theme}-${widthName}.png`,
            fullPage: false,
          });
        }
      });
    }
  }
}
