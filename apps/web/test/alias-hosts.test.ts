import { describe, expect, it } from "vitest";
import nextConfig, { ALIAS_HOSTS } from "../next.config";

// The other domains we own for the name (markbase.org) are one permanent
// redirect, every path, to the app host: search engines then see one site,
// and a typed markbase.org reaches the landing page instead of the sign-in
// page it got as a host the app did not know.

type Redirect = { source: string; destination: string; permanent: boolean; has?: { type: string; value?: string }[] };

async function aliasRedirect(): Promise<Redirect> {
  const redirects = (await nextConfig.redirects!()) as Redirect[];
  const found = redirects.find((r) => r.permanent && r.source === "/:path*");
  if (!found) throw new Error("no alias redirect");
  return found;
}

describe("the alias domains", () => {
  it("name markbase.org", () => {
    expect(ALIAS_HOSTS).toEqual(["markbase.org"]);
  });

  it("send every path to the app host, permanently, with or without www", async () => {
    const redirect = await aliasRedirect();
    expect(redirect.destination).toBe("https://markbase.so/:path*");
    const host = redirect.has?.find((h) => h.type === "host");
    const pattern = new RegExp(`^${host?.value}$`);
    for (const h of ["markbase.org", "www.markbase.org"]) expect(h).toMatch(pattern);
    for (const h of ["markbase.so", "skills.markbase.so", "markbaseXorg", "markbase.org.evil.com"]) expect(h).not.toMatch(pattern);
  });

  it("come before the skills-host redirects, which keep their own host", async () => {
    const redirects = (await nextConfig.redirects!()) as Redirect[];
    expect(redirects[0]).toEqual(await aliasRedirect());
    for (const r of redirects.slice(1)) expect(r.has?.[0]?.value ?? "").not.toContain("markbase.org");
  });
});
