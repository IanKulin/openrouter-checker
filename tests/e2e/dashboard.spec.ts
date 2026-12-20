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

  // Only the per-row Refresh button and the check form (catalogue checks) are interactive.
  await expect(row.locator("button")).toHaveText("Refresh");
  const html = await page.content();
  expect(html).not.toContain(APP_KEY);
  expect(html).not.toContain(OR_KEY);

  await page.goto("/");
  await page.getByRole("link", { name: "Models" }).click();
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
  await page.getByRole("link", { name: "Models" }).click();
  await expect(page).toHaveURL(/\/models$/);
});

test.describe("check form", () => {
  test.beforeEach(async () => {
    await stub.reset();
    await sleep(CACHE_MS + 150);
  });

  test("catalogue model redirects to detail page, listed, no probe", async ({
    page,
  }) => {
    await stub.set({ catalogue: ["e2e/formok"] });
    await page.goto("/models");
    await page.getByLabel("Check a model").fill("  e2e/formok ");
    await page.getByRole("button", { name: "Check" }).click();
    await expect(page).toHaveURL(/\/models\/e2e\/formok$/);
    await expect(
      page.getByRole("heading", { name: "e2e/formok" }),
    ).toBeVisible();
    await page.goto("/models");
    await expect(
      page.locator("tbody tr", { hasText: "e2e/formok" }),
    ).toBeVisible();
    expect((await stub.counts()).probe).toBe(0);
  });

  test("unknown model shows 404 message and keeps the value", async ({
    page,
  }) => {
    await stub.set({ catalogue: ["e2e/other"] });
    await page.goto("/models");
    await page.getByLabel("Check a model").fill("e2e/nope");
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === "POST"),
      page.getByRole("button", { name: "Check" }).click(),
    ]);
    expect(res.status()).toBe(404);
    await expect(page.getByRole("alert")).toHaveText(
      "Model not found in the OpenRouter catalogue.",
    );
    await expect(page.getByLabel("Check a model")).toHaveValue("e2e/nope");
  });

  test("invalid input gives 400, makes no upstream call, escapes HTML", async ({
    request,
  }) => {
    await stub.resetCounts();
    for (const value of [
      "bad chars/x y",
      `e2e/${"x".repeat(101)}`,
      "nosep",
      "a/b/c",
      "<script>alert(1)</script>",
      '"><img src=x onerror=alert(1)>',
    ]) {
      const res = await request.post("/models/check", {
        form: { model: value },
      });
      expect(res.status(), value).toBe(400);
      const html = await res.text();
      expect(html).not.toContain("<script>alert(1)");
      expect(html).not.toContain("<img src=x");
    }
    const res = await request.post("/models/check", {
      form: { model: "<script>alert(1)</script>" },
    });
    expect(await res.text()).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(await stub.counts()).toEqual({
      catalogue: 0,
      endpoints: 0,
      probe: 0,
    });
  });

  test("catalogue unreachable and never seen gives 503", async ({
    request,
  }) => {
    await stub.set({ catalogueFail: 500 });
    const res = await request.post("/models/check", {
      form: { model: "e2e/neverseen503" },
    });
    expect(res.status()).toBe(503);
    expect(await res.text()).toContain("OpenRouter can&#39;t be reached");
  });
});
