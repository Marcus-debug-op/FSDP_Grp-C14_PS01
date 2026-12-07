import { test, expect } from "@playwright/test";
import { signIn, hasAccount, watchErrors } from "./helpers.js";

const pages = [
  "Dashboard",
  "Timetable",
  "Private lessons",
  "Cover requests",
  "Grading",
  "Students",
  "Attendance",
  "Membership Applications",
  "Dojos",
  "Closures and holidays",
];

test("P1 every admin sidebar page opens without errors", async ({ page }) => {
  test.skip(!hasAccount("admin"), "Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD");
  const errors = watchErrors(page);
  await signIn(page, "admin");
  const nav = page.getByRole("navigation", { name: "Admin pages" });

  for (const name of pages) {
    await nav.getByRole("link", { name, exact: true }).click();
    await expect(page.locator("main h1").first()).toBeVisible();
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});
