import { test, expect } from "@playwright/test";
import { signIn, hasAccount, canWrite, daysFromToday } from "./helpers.js";

test("P3 a dojo closure shows on the student's booking page", async ({ browser }) => {
  test.skip(!canWrite, "Writes data. Set E2E_ALLOW_WRITES=true on a test database only");
  test.skip(!hasAccount("admin") || !hasAccount("student"), "Set the admin and student accounts");

  const admin = await (await browser.newContext()).newPage();
  const student = await (await browser.newContext()).newPage();
  const reason = `Playwright check ${Date.now()}`;

  await signIn(admin, "admin");
  await admin.goto("/admin/closures");
  await admin.getByRole("button", { name: "Close a Dojo" }).click();
  const form = admin.locator(".closure-form");
  await form.getByLabel(/^Dojo/).selectOption({ index: 1 });
  await form.getByLabel(/^Reason/).fill(reason);

  const submit = form.getByRole("button", { name: "Close This Dojo" });
  let picked = null;
  for (let offset = 8; offset <= 13 && !picked; offset += 1) {
    const day = daysFromToday(offset);
    await form.locator(".date-input input[type=text]").fill(day.dmy);
    await admin.waitForTimeout(1500);
    if (await submit.isEnabled()) picked = day;
  }
  expect(picked, "No open weekday found in the next two weeks").not.toBeNull();
  await submit.click();
  await expect(admin.locator("tr", { hasText: reason })).toBeVisible();

  await signIn(student, "student");
  await student.goto("/lessons");
  const notice = student.locator(".closure-notice");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(reason);

  await admin.goto("/admin/closures");
  const row = admin.locator("tr", { hasText: reason });
  await row.getByRole("button", { name: "Reopen" }).click();
  await row.locator(".closure-confirm").getByRole("button", { name: "Reopen" }).click();
  await expect(row).toHaveCount(0);
});
