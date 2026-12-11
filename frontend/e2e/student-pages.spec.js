import { test, expect } from "@playwright/test";
import { signIn, hasAccount, watchErrors } from "./helpers.js";

const pages = [
  "/dashboard",
  "/timetable",
  "/lessons",
  "/payments",
  "/belt-progress",
  "/grading",
  "/grading/results",
  "/inbox",
  "/profile",
  "/record",
  "/settings",
];

test.describe("Student pages", () => {
  test.skip(!hasAccount("student"), "Set E2E_STUDENT_EMAIL and E2E_STUDENT_PASSWORD");

  test("P7 every student page opens without errors", async ({ page }) => {
    const errors = watchErrors(page);
    await signIn(page, "student");
    for (const path of pages) {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`${path.replace(/\//g, "\\/")}$`));
      await expect(page.locator("main").getByRole("heading").first()).toBeVisible();
      await expect(page.getByText("Something went wrong")).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  });

  test("P8 a student is sent away from admin and instructor pages", async ({ page }) => {
    await signIn(page, "student");
    for (const path of ["/admin/private-lessons", "/admin/closures", "/instructor/calendar"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/dashboard$/);
    }
  });
});
