import { test, expect } from "@playwright/test";
import {
  APP_KEY,
  CACHE_MS,
  INTERVAL_MS,
  OR_KEY,
  sleep,
} from "./helpers/env.ts";
import { stub } from "./helpers/stub-client.ts";

test("dashboard lists models after first request, filters, flags stale, hides secrets", async ({
  page,
  request,
}) => {
  await stub.reset();
  await sleep(CACHE_MS + 150);
  await stub.set({ catalogue: ["e2e/dash"], counts: { "e2e/dash": 2 } });
  await request.get("/v1/e2e/dash");
  await stub.resetCounts();

  await page.goto("/models");
  const row = page.locator("tbody tr", { hasText: "e2e/dash" });
  await expect(row).toBeVisible();
  await expect(row.locator(".s-up").first()).toHaveText("UP");
  await expect(row).toContainText("2");
  await expect(row.locator(".stale")).toHaveCount(1); // inference never checked → stale

  // Read-only: no forms or buttons that could trigger anything.
  await expect(page.locator("form, button")).toHaveCount(0);
  const html = await page.content();
  expect(html).not.toContain(APP_KEY);
  expect(html).not.toContain(OR_KEY);

  await page.goto("/");
  await page.getByRole("link", { name: "Models checked in last 24h" }).click();
  await expect(page).toHaveURL(/\/models$/);
  await expect(page.locator("tbody tr", { hasText: "e2e/dash" })).toBeVisible();

  await sleep(INTERVAL_MS + 200);
  await page.goto("/models");
  await expect(
    page.locator("tbody tr", { hasText: "e2e/dash" }).locator(".stale"),
  ).toHaveCount(2);

  // Detail page: read-only, 404 for unknown, never calls OpenRouter or creates rows.
  await page.goto("/models/e2e/dash");
  await expect(page.getByRole("heading", { name: "e2e/dash" })).toBeVisible();
  const missing = await page.goto("/models/e2e/never-requested");
  expect(missing?.status()).toBe(404);
  await page.goto("/models");
  await expect(
    page.locator("tbody tr", { hasText: "never-requested" }),
  ).toHaveCount(0);
  expect(await stub.counts()).toEqual({ catalogue: 0, endpoints: 0, probe: 0 });
});

test("stylesheet is served immutable and fingerprinted", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const href = await page.locator("link[rel=stylesheet]").getAttribute("href");
  expect(href).toMatch(/^\/css\/style\.css\?v=[0-9a-f]{10}$/);
  const res = await request.get(href!);
  expect(res.headers()["cache-control"]).toContain("immutable");
});

test("docs page explains public endpoint first and never leaks secrets", async ({
  page,
}) => {
  await page.goto("/");
  const headings = await page.locator("h2").allTextContents();
  expect(headings.indexOf("Public endpoint")).toBe(0);
  expect(headings.indexOf("Private endpoint")).toBe(1);
  await expect(page.locator("pre").first()).toContainText("/v1/anthropic/");
  const html = await page.content();
  expect(html).not.toContain(APP_KEY);
  expect(html).not.toContain(OR_KEY);
  await page.getByRole("link", { name: "Models checked in last 24h" }).click();
  await expect(page).toHaveURL(/\/models$/);
});
