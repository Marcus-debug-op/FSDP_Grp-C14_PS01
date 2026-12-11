import { test, expect } from "@playwright/test";
import { signIn, hasAccount, canWrite } from "./helpers.js";

test("P9 a student books a class and cancels it for free", async ({ page }) => {
  test.skip(!canWrite, "Writes data. Set E2E_ALLOW_WRITES=true on a test database only");
  test.skip(!hasAccount("student"), "Set E2E_STUDENT_EMAIL and E2E_STUDENT_PASSWORD");

  await signIn(page, "student");
  await page.goto("/lessons");
  const cards = page.locator(".bk-card");
  await expect(cards.first()).toBeVisible();

  const bookable = await cards.evaluateAll((all) =>
    all.map((card, i) => {
      const button = [...card.querySelectorAll("button")].find((b) => b.textContent.startsWith("Book ("));
      return button && !button.disabled ? i : -1;
    }).filter((i) => i >= 0));
  test.skip(bookable.length === 0, "No class this student can book in the next two weeks");

  const card = cards.nth(bookable[bookable.length - 1]);
  const title = (await card.locator("h3").textContent()).trim();
  await card.getByRole("button", { name: /^Book \(/ }).click();
  await card.getByRole("button", { name: "Confirm" }).click();
  await expect(card.getByText("Booked ✓")).toBeVisible();
  await expect(page.locator(".bk-toast")).toBeVisible();

  await expect(card.getByText(/Free to cancel/)).toBeVisible();
  await card.getByRole("button", { name: "Cancel booking" }).click();
  await card.getByRole("group", { name: `Cancel booking for ${title}` }).getByRole("button", { name: "Yes, cancel" }).click();
  await expect(card.getByText("Booked ✓")).toHaveCount(0);
  await expect(card.getByRole("button", { name: /^Book \(/ })).toBeVisible();
});
