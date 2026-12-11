import { test as setup, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { account, hasAccount, authFile } from "./helpers.js";

mkdirSync(new URL("./.auth/", import.meta.url), { recursive: true });

for (const role of ["admin", "instructor", "student"]) {
  setup(`sign in as ${role}`, async ({ page }) => {
    setup.skip(!hasAccount(role), `No ${role} account in .env.e2e`);
    const { email, password } = account(role);
    await page.goto("/signin");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.locator("form.auth-form").getByRole("button", { name: "Sign In" }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 90000 });
    await page.context().storageState({ path: authFile(role) });
  });
}
