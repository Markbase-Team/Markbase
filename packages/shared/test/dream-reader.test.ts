import { describe, expect, it } from "vitest";
import { dreamForReaders } from "../src/docs/dream-reader";

const ID = "3f0c1111-2222-4333-8444-555566667777";
const paths: Record<string, string> = { open: "/p/open-1", "open page": "/p/open-2" };
const read = (text: string) => dreamForReaders(text, (t) => paths[t] ?? null);

describe("a dream page for readers outside its vault", () => {
  it("says what it says, without the sources they cannot open", () => {
    expect(read(`It costs $5. [Plan [v2]](${ID}): "it costs $5, but Sam wants $9", "again" [Other](b%20c.md#x): "other"\n\n- Free. [Bad](%zz): "x"`)).toEqual({
      text: "It costs $5.\n\n- Free.",
      unpublished: [ID, "b c.md", "%zz"],
    });
    expect(read(`See [Plan](https://markbase.so/dashboard/documents/${ID}?vault=1) for more.`)).toEqual({ text: "See for more.", unpublished: [ID] });
  });

  it("links a source that is published, without its quote", () => {
    expect(read('Open. [Open](open): "a private draft of it"\nToo. [It](<open page>): "y"')).toEqual({ text: "Open. [Open](/p/open-1)\nToo. [It](/p/open-2)", unpublished: [] });
  });

  it("leaves out what rests on a change nobody has accepted", () => {
    expect(read("One.\n\n- Not accepted yet: the 2 lines below.\n- Two.\n\n- Three.\n- Four.\nNot accepted yet: the line below.\nFive.\nNot accepted yet: the next sentence.\nSix.\nSeven.").text).toBe("One.\n\n\n- Four.\nSeven.");
  });

  it("names no page that is not published", () => {
    expect(read("Ask [[secret|the team]] about [[secret-plan]], or [[open]].\n\nSee also: [[secret]], [[open]]").text).toBe("Ask the team about, or [[open]].\n\nSee also: [[open]]");
    expect(read("See also: [[secret]]\n- [[secret]]").text).toBe("");
  });

  it("leaves everything else as it was", () => {
    const text = '# A  title\n\n![x](assets/x.png) and [the site](https://example.com/a "t"): "quoted"\n\nSee also: [[open]]\n\n---';
    expect(read(text)).toEqual({ text, unpublished: [] });
  });
});
