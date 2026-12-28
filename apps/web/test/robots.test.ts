import { expect, it } from "vitest";
import robots from "../src/app/robots";

it("keeps crawlers out of the app, private links and the sign-in pages", () => {
  const { rules, sitemap } = robots();
  expect(rules).toEqual({
    userAgent: "*",
    allow: "/",
    disallow: ["/dashboard/", "/api/", "/d/", "/login", "/signup", "/forgot-password", "/reset-password"],
  });
  expect(sitemap).toMatch(/\/sitemap\.xml$/);
});
