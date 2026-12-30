import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { COMMUNITY_LINKS } from "@markbase/shared/community";
import { brandMail } from "../src/brand-mail";

// Every email of ours in one look: the logo, the title, one button, and on the
// hosted app the community and the company's address.

const MAIL = {
  preview: "Soon & sure",
  title: "Hello <you>",
  bodyHtml: "A <b>bold</b> line.",
  button: { label: "Go", url: "https://markbase.so/v/tok?a=1&b=2" },
  note: "Quiet",
  reason: "Because",
};
const images = (html: string) => [...html.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1]);

describe("brandMail", () => {
  it("says what it was given, with what people typed escaped", () => {
    const html = brandMail(MAIL);
    for (const part of ["Soon &amp; sure", "Hello &lt;you&gt;</h1>", MAIL.bodyHtml, 'href="https://markbase.so/v/tok?a=1&amp;b=2"', ">Go</a>", "Quiet", "Because"]) expect(html).toContain(part);
    expect(html).not.toContain("<you>");
  });

  it("ends with the community and the company's address", () => {
    const html = brandMail(MAIL);
    for (const { href } of COMMUNITY_LINKS) expect(html).toContain(`href="${href}"`);
    expect(html).toContain("Shumbird Inc.");
  });

  it("draws only images the app serves", () => {
    const found = images(brandMail(MAIL));
    expect(found).toHaveLength(1 + COMMUNITY_LINKS.length);
    for (const src of found) {
      const path = src.replace("https://markbase.so/", "");
      expect(existsSync(fileURLToPath(new URL(`../../../../apps/web/public/${path}`, import.meta.url))), path).toBe(true);
    }
  });

  it("is a team's own on their instance: its images, and neither our community nor our address", () => {
    const html = brandMail({ ...MAIL, button: { label: "Go", url: "https://docs.example.com/v/tok" } });
    expect(images(html)).toEqual(["https://docs.example.com/email/logo.png"]);
    expect(html).not.toMatch(/Come say hi|Shumbird/);
  });
});
