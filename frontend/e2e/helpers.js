import { expect } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const canWrite = process.env.E2E_ALLOW_WRITES === "true";

export function account(role) {
  const key = role.toUpperCase();
  return { email: process.env[`E2E_${key}_EMAIL`], password: process.env[`E2E_${key}_PASSWORD`] };
}

export function hasAccount(role) {
  const { email, password } = account(role);
  return Boolean(email && password);
}

export function authFile(role) {
  return fileURLToPath(new URL(`./.auth/${role}.json`, import.meta.url));
}

async function useSavedSignIn(page, role) {
  const file = authFile(role);
  if (!existsSync(file)) return false;
  const saved = JSON.parse(readFileSync(file, "utf8"));
  const items = saved.origins.flatMap((o) => o.localStorage);
  if (items.length === 0) return false;
  await page.addInitScript((pairs) => {
    for (const { name, value } of pairs) window.localStorage.setItem(name, value);
  }, items);
  await page.goto("/dashboard");
  try {
    await expect(page.locator("main").getByRole("heading").first()).toBeVisible({ timeout: 60000 });
    await page.waitForLoadState("networkidle");
    return /\/dashboard/.test(page.url()) && (await page.locator("form.auth-form").count()) === 0;
  } catch {
    return false;
  }
}

export async function signIn(page, role) {
  if (await useSavedSignIn(page, role)) return;
  const { email, password } = account(role);
  await page.goto("/signin");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.locator("form.auth-form").getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 90000 });
}

export function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error" && !/favicon|Failed to load resource/i.test(msg.text())) errors.push(msg.text());
  });
  return errors;
}

export function daysFromToday(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  const pad = (n) => String(n).padStart(2, "0");
  return { ymd: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, dmy: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`, date: d };
}
