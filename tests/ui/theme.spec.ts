import { expect, test } from "./fixtures";
import type { Page } from "@playwright/test";
import { FakeTaskDb, mockSupabaseTasks, row } from "./supabaseTasksMock";

async function loadBoard(page: Page) {
  await mockSupabaseTasks(page, new FakeTaskDb([]));
  await page.goto("/tasks");
  await expect(
    page.getByRole("heading", { name: "Kanban board" }),
  ).toBeVisible();
}

function themeControl(page: Page) {
  return page.getByRole("group", { name: "Theme" });
}

function isDark(page: Page) {
  return page
    .locator("html")
    .evaluate((html) => html.classList.contains("dark"));
}

test("a first visit defaults to dark", async ({ page }) => {
  await loadBoard(page);

  expect(await isDark(page)).toBe(true);
  await expect(
    themeControl(page).getByRole("button", { name: "Dark" }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("switching to light applies the light palette", async ({ page }) => {
  await loadBoard(page);

  await themeControl(page).getByRole("button", { name: "Light" }).click();

  expect(await isDark(page)).toBe(false);
  await expect(
    themeControl(page).getByRole("button", { name: "Light" }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("the chosen theme survives a reload", async ({ page }) => {
  await loadBoard(page);
  await themeControl(page).getByRole("button", { name: "Light" }).click();

  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Kanban board" }),
  ).toBeVisible();

  expect(await isDark(page)).toBe(false);
  await expect(
    themeControl(page).getByRole("button", { name: "Light" }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("the chosen theme survives closing and reopening the app", async ({
  context,
}) => {
  const first = await context.newPage();
  await mockSupabaseTasks(first, new FakeTaskDb([]));
  await first.goto("/tasks");
  await themeControl(first).getByRole("button", { name: "Light" }).click();
  await first.close();

  // A fresh tab, as if returning to the app later.
  const second = await context.newPage();
  await mockSupabaseTasks(second, new FakeTaskDb([]));
  await second.goto("/tasks");
  await expect(
    second.getByRole("heading", { name: "Kanban board" }),
  ).toBeVisible();

  expect(await isDark(second)).toBe(false);
});

test("the theme is applied before first paint", async ({ page }) => {
  await loadBoard(page);
  await themeControl(page).getByRole("button", { name: "Light" }).click();

  // Sample as soon as the HTML is parsed but before React hydrates. The inline
  // <head> script runs in that window; if the theme were applied by a component
  // instead, the page would paint the default first and flash.
  await page.goto("/tasks", { waitUntil: "domcontentloaded" });
  const darkBeforeHydration = await page.evaluate(() =>
    document.documentElement.classList.contains("dark"),
  );

  expect(darkBeforeHydration).toBe(false);
});

test("the OS colour scheme does not override the saved choice", async ({
  page,
}) => {
  // A light OS must not drag the app out of its (default) dark theme.
  await page.emulateMedia({ colorScheme: "light" });
  await mockSupabaseTasks(page, new FakeTaskDb([]));
  await page.goto("/tasks");
  await expect(
    page.getByRole("heading", { name: "Kanban board" }),
  ).toBeVisible();

  expect(await isDark(page)).toBe(true);
});

test("the theme control stays on screen when a column is long", async ({
  page,
}) => {
  const tasks = Array.from({ length: 14 }, (_, index) =>
    row({
      id: `task-${index}`,
      title: `Inbox task ${index + 1}`,
      position: (index + 1) * 1000,
    }),
  );
  await mockSupabaseTasks(page, new FakeTaskDb(tasks));
  await page.goto("/tasks");
  await expect(themeControl(page)).toBeInViewport();

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));

  // The sidebar is a sticky viewport-height rail, so the control must not
  // scroll away with the board content.
  await expect(themeControl(page)).toBeInViewport();
});

test("native controls such as the date picker follow the theme", async ({
  page,
}) => {
  // The calendar icon is drawn by the browser from `color-scheme`, not from our
  // tokens; unset, it renders black on the dark surface.
  await mockSupabaseTasks(
    page,
    new FakeTaskDb([row({ id: "task-1", title: "Dated task" })]),
  );
  await page.goto("/tasks");
  await page.getByRole("button", { name: "Date", exact: true }).click();
  const dateInput = page.locator('input[type="date"]');

  await expect(dateInput).toHaveCSS("color-scheme", "dark");
  await themeControl(page).getByRole("button", { name: "Light" }).click();
  await expect(dateInput).toHaveCSS("color-scheme", "light");
});
