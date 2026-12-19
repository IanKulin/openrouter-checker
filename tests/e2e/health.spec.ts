import { test, expect } from "@playwright/test";

test("health reports app and database", async ({ request }) => {
  const res = await request.get("/health");
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ app_okay: true, database_okay: true });
});
