import { test, expect } from "@playwright/test";
import { signIn, hasAccount, canWrite, daysFromToday } from "./helpers.js";

test("P10 a student asks for a 1-on-1 session and withdraws it", async ({ page }) => {
  test.skip(!canWrite, "Writes data. Set E2E_ALLOW_WRITES=true on a test database only");
  test.skip(!hasAccount("student"), "Set E2E_STUDENT_EMAIL and E2E_STUDENT_PASSWORD");
  const note = `Playwright check ${Date.now()}`;

  await signIn(page, "student");
  await page.goto("/lessons?type=private");
  const form = page.locator(".pl-form");
  await expect(form).toBeVisible();

  await form.getByLabel(/^Dojo/).selectOption({ index: 1 });
  await form.locator("input[type=date]").fill(daysFromToday(20).ymd);
  await form.getByLabel(/^Time of day/).selectOption("Any time");
  await form.locator("textarea").fill(note);
  await form.getByRole("button", { name: "Send request" }).click();

  const item = page.locator(".pl-item", { hasText: note });
  await expect(item).toBeVisible();
  await expect(item.locator(".pl-status")).toBeVisible();

  await item.getByRole("button", { name: "Withdraw" }).click();
  await item.getByRole("group", { name: "Withdraw this request" }).getByRole("button", { name: "Withdraw" }).click();
  await expect(item.locator(".pl-status")).toHaveText("Withdrawn");
});
