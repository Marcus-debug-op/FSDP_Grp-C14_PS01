import { test, expect } from "@playwright/test";
import { signIn, hasAccount, canWrite, daysFromToday } from "./helpers.js";

test("P6 an instructor takes leave and then cancels it", async ({ page }) => {
  test.skip(!canWrite, "Writes data. Set E2E_ALLOW_WRITES=true on a test database only");
  test.skip(!hasAccount("instructor"), "Set E2E_INSTRUCTOR_EMAIL and E2E_INSTRUCTOR_PASSWORD");
  page.on("dialog", (dialog) => dialog.accept());

  await signIn(page, "instructor");
  await page.goto("/instructor/calendar");
  await page.getByRole("button", { name: "Take leave" }).click();

  const form = page.locator(".leave-form");
  const confirm = form.getByRole("button", { name: "Confirm leave" });
  let start = null;
  for (let offset = 60; offset <= 90 && !start; offset += 7) {
    const day = daysFromToday(offset);
    await form.getByLabel("From").fill(day.ymd);
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/leave/preview")),
      form.getByLabel("To").fill(day.ymd),
    ]);
    if (await confirm.isEnabled()) start = day;
  }
  expect(start, "No free day found for leave").not.toBeNull();

  await form.getByLabel("Reason (optional)").fill("Playwright check");
  await confirm.click();
  await expect(page.locator(".leave-panel .notice[role=status]")).toContainText("Leave saved");

  const row = page.locator(".leave-row", { hasText: "Playwright check" });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Cancel leave" }).click();
  await expect(page.locator(".leave-panel .notice[role=status]")).toContainText("Leave cancelled");
  await expect(row).toHaveCount(0);
});
