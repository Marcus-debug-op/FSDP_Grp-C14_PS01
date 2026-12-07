import { test, expect } from "@playwright/test";
import { signIn, hasAccount } from "./helpers.js";

test("P4 the panel overview opens a candidate's details", async ({ page }) => {
  test.skip(!hasAccount("admin"), "Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD");
  await signIn(page, "admin");
  await page.goto("/admin/grading");

  const links = page.getByRole("link", { name: "Panel Overview" });
  await expect(links.first()).toBeVisible();
  const hrefs = await links.evaluateAll((all) => all.map((a) => a.getAttribute("href")));

  const cards = page.locator(".gp-card");
  let found = false;
  for (const href of hrefs) {
    await page.goto(href);
    await expect(page.locator("main h1").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    if ((await cards.count()) > 0) {
      found = true;
      break;
    }
  }
  test.skip(!found, "No grading has candidates yet");

  const name = (await cards.first().locator(".gp-card-name").textContent()).trim();
  await cards.first().click();
  const details = page.locator(".gp-detail-inner");
  await expect(details).toBeVisible();
  await expect(details).toContainText(name);
  await expect(details.getByLabel("Eligibility")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
});
