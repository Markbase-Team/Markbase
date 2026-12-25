import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Avatar } from "../src/avatar";

// A person's circle: their initial, or their photo when there is one. Either
// way it is decoration, since their name is always written beside it.

describe("Avatar", () => {
  it("shows the first letter of the name", () => {
    const html = renderToStaticMarkup(<Avatar name=" jessie" />);
    expect(html).toContain(">j</span>");
    expect(html).toContain('aria-hidden="true"');
  });

  it("shows a question mark for an empty name", () => {
    expect(renderToStaticMarkup(<Avatar name="  " />)).toContain(">?</span>");
  });

  it("shows the photo instead of the initial, hidden from screen readers", () => {
    const html = renderToStaticMarkup(<Avatar name="Jessie" src="/blog/jessie.jpg" className="size-6" />);
    expect(html).toContain("<img ");
    expect(html).toContain('src="/blog/jessie.jpg"');
    expect(html).toContain('alt=""');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("size-6");
    expect(html).not.toContain(">J<");
  });
});
