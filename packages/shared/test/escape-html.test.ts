import { expect, it } from "vitest";
import { escapeHtml } from "../src/escape-html";

it("leaves nothing that could open a tag or close an attribute", () => {
  expect(escapeHtml(`<a href="x">Tom & Jerry's</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry's&lt;/a&gt;");
});
