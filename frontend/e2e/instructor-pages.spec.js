import { test, expect } from "@playwright/test";
import { signIn, hasAccount, watchErrors } from "./helpers.js";

const pages = ["My Classes", "Calendar", "Students", "Grading", "Analytics"];

test("P5 every instructor page opens without errors", async ({ page }) => {
  test.skip(!hasAccount("instructor"), "Set E2E_INSTRUCTOR_EMAIL and E2E_INSTRUCTOR_PASSWORD");
  const errors = watchErrors(page);
  await signIn(page, "instructor");
  const nav = page.getByRole("navigation", { name: "Instructor" });

  for (const name of pages) {
    if (!(await nav.isVisible())) await page.getByRole("button", { name: "Open menu" }).click();
    await nav.getByRole("link", { name, exact: true }).click();
    await expect(page.locator("main h1").first()).toBeVisible();
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  }

  await nav.getByRole("link", { name: "Calendar", exact: true }).click();
  await page.getByRole("tab", { name: "Past lessons" }).click();
  await expect(page.getByRole("tab", { name: "Past lessons" })).toHaveAttribute("aria-selected", "true");
  expect(errors).toEqual([]);
});
