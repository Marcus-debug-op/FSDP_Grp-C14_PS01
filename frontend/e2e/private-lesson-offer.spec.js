import { test, expect } from "@playwright/test";
import { signIn, hasAccount, canWrite, daysFromToday } from "./helpers.js";

test("P2 an instructor accepts a private lesson and the admin sees it confirmed", async ({ browser }) => {
  test.skip(!canWrite, "Writes data. Set E2E_ALLOW_WRITES=true on a test database only");
  test.skip(!hasAccount("admin") || !hasAccount("instructor") || !process.env.E2E_STUDENT_EMAIL, "Set the admin, instructor and student accounts");
  const instructorName = process.env.E2E_INSTRUCTOR_NAME;
  test.skip(!instructorName, "Set E2E_INSTRUCTOR_NAME to the instructor's name as shown in the list");

  const adminContext = await browser.newContext();
  const instructorContext = await browser.newContext();
  const admin = await adminContext.newPage();
  const instructor = await instructorContext.newPage();

  await signIn(admin, "admin");
  await admin.goto("/admin/private-lessons");
  await admin.getByRole("button", { name: "New Private Lesson" }).click();

  const form = admin.locator(".lesson-form");
  await form.getByPlaceholder("Type a name or email").fill(process.env.E2E_STUDENT_EMAIL);
  await form.locator(".lesson-results button").first().click();
  const studentName = (await form.locator(".lesson-picked strong").textContent()).trim();

  await form.getByLabel(/^Dojo/).selectOption({ index: 1 });
  await form.getByLabel("Start", { exact: true }).fill("06:15");
  await form.getByLabel("End", { exact: true }).fill("07:00");
  const picker = form.getByLabel(/^Instructor/);
  const choice = picker.locator("option", { hasText: instructorName });
  let day = null;
  for (let offset = 35; offset <= 45 && !day; offset += 1) {
    const next = daysFromToday(offset);
    await Promise.all([
      admin.waitForResponse((r) => r.url().includes("/private-lessons/availability")),
      form.locator(".date-input input[type=text]").fill(next.dmy),
    ]);
    await expect(picker).toBeEnabled();
    if ((await choice.count()) > 0 && !(await choice.first().isDisabled())) day = next;
  }
  expect(day, `${instructorName} is not free at 6:15am on any day checked`).not.toBeNull();
  await picker.selectOption({ label: instructorName });
  await form.getByRole("button", { name: "Schedule Lesson" }).click();
  await expect(admin.locator(".admin-notice")).toBeVisible();

  await signIn(instructor, "instructor");
  await instructor.locator(".offer-bell-button:visible").click();
  const offer = instructor.locator(".offer-panel.open .offer-item", { hasText: `1-on-1 with ${studentName}` }).first();
  await expect(offer).toBeVisible();
  await offer.getByRole("button", { name: "Accept" }).click();
  await expect(offer).toBeHidden();

  await admin.goto("/admin/private-lessons?view=upcoming");
  const row = admin.locator("tr", { hasText: studentName }).filter({ hasText: instructorName }).filter({ hasText: /6:15/ }).first();
  await expect(row.getByText("Confirmed")).toBeVisible();

  await row.getByRole("button", { name: "Cancel" }).click();
  await admin.getByRole("button", { name: "Cancel Lesson" }).click();
  await expect(row).toBeHidden();

  await adminContext.close();
  await instructorContext.close();
});
