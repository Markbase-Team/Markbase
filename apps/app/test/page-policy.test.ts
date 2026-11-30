import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SUPABASE_ORIGIN_SLOT, fillSupabaseOrigin } from "../src/page-policy";

// The dashboard's policy names one https origin, and it is filled in as the
// page is served. These pin what goes into the slot, and that the page on disk
// still has the slot to fill — a policy edited back to a fixed list would
// silently drop Supabase again.

const policy = (html: string): string =>
  html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]*)"/)?.[1] ?? "";
const connectSrc = (html: string): string[] =>
  (policy(html).split(";").find((d) => d.trim().startsWith("connect-src")) ?? "")
    .trim()
    .split(/\s+/)
    .slice(1);

const dashboard = readFileSync(
  join(__dirname, "../src/renderer/dashboard/index.html"),
  "utf8"
);

describe("fillSupabaseOrigin", () => {
  it("puts the instance's origin, not its URL, into the slot", () => {
    const html = fillSupabaseOrigin(`connect-src 'self' ${SUPABASE_ORIGIN_SLOT}`, "https://abc.supabase.co/rest/v1");
    expect(html).toBe("connect-src 'self' https://abc.supabase.co");
  });

  it("keeps the port of a self-hosted instance", () => {
    expect(fillSupabaseOrigin(SUPABASE_ORIGIN_SLOT, "http://192.168.1.20:54321")).toBe(
      "http://192.168.1.20:54321"
    );
  });

  it("leaves the slot empty for a URL it cannot read", () => {
    expect(fillSupabaseOrigin(`a ${SUPABASE_ORIGIN_SLOT} b`, "not a url")).toBe("a  b");
    expect(fillSupabaseOrigin(`a ${SUPABASE_ORIGIN_SLOT} b`, "file:///etc/passwd")).toBe("a  b");
  });
});

describe("the dashboard page", () => {
  it("leaves a slot for Supabase in connect-src, and no wildcard https", () => {
    expect(connectSrc(dashboard)).toContain(SUPABASE_ORIGIN_SLOT);
    expect(connectSrc(dashboard)).not.toContain("https:");
  });

  it("is served allowing exactly the instance's origin", () => {
    const served = fillSupabaseOrigin(dashboard, "https://abc.supabase.co");
    expect(served).not.toContain(SUPABASE_ORIGIN_SLOT);
    expect(connectSrc(served)).toEqual(["'self'", "https://abc.supabase.co", "wss:", "ws://localhost:3000"]);
  });
});
