import { describe, expect, it } from "vitest";
import { agentTools } from "../../src/docs/agent-tools";
import { EMBED_TOOLS, appApp } from "../../src/docs/apps/app-app";
import { EMBED_READY_MESSAGE } from "../../src/embed-cookies";
import { CHANGES_APP_URI, SETTLE_CONFLICT_TOOL, SHOW_CHANGES_TOOL, changesApp, changesAppHtml } from "../../src/docs/apps/changes-app";
import { DOC_TEXT_JS, DOC_VIEW_JS } from "../../src/docs/apps/doc-view";
import { DOC_APP_TOOLS, DOC_APP_URI, docApp, docAppHtml } from "../../src/docs/apps/doc-app";
import { VIEW_LIB_JS, scriptJson } from "../../src/docs/apps/page";
import { START_APP_URI, startApp, startAppHtml } from "../../src/docs/apps/start-app";
import { GET_STARTED_TOOL, MCP_INSTRUCTIONS, MCP_PROMPTS, startSuggestions } from "../../src/docs/onboarding";
import { toolRequest } from "../../src/endpoint-tools";
import { answerMcp, type JsonObject, type McpHost } from "../../src/mcp-http";

// The cards an agent's app shows in the conversation. Two things are under
// test: that what a card draws cannot be turned into markup or a link by the
// text of a document, and that each page is the whole of what runs — nothing
// is fetched, so the host's "no network" policy is the right one for it.

interface ViewLib {
  escapeHtml(s: string): string;
  safeHref(url: string): string;
  renderMarkdown(md: string): string;
  setWikiLinks(links?: ({ name: string; title: string; url: string } | null)[]): void;
  readToolResult(params: {
    content?: { type: string; text: string }[];
    isError?: boolean;
    structuredContent?: { [key: string]: string };
  }): { data?: { [key: string]: string | { [key: string]: string } }; error?: string };
}

// The page's text handling has no page in it, so it runs here as it will there.
const lib: ViewLib = new Function(`${VIEW_LIB_JS}; return { escapeHtml, safeHref, renderMarkdown, setWikiLinks, readToolResult };`)();

describe("what a card draws from a document's text", () => {
  it("escapes markup, wherever it sits", () => {
    const html = lib.renderMarkdown('# <script>alert(1)</script>\n\nA <img src=x onerror=alert(1)> b\n\n- <b>item</b>\n\n| <i>h</i> |\n| --- |\n| <s>c</s> <u onclick=alert(1)>d</u> |');
    expect(html).not.toMatch(/<(script|img|b|i|s|u)[\s>]/);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("escapes code, fenced and inline, without reading it as markdown", () => {
    const html = lib.renderMarkdown("```html\n<a href=\"x\">**b**</a>\n```\n\nUse `<br>` here");
    expect(html).toContain("<pre><code>&lt;a href=&quot;x&quot;&gt;**b**&lt;/a&gt;</code></pre>");
    expect(html).toContain("<code>&lt;br&gt;</code>");
  });

  it("keeps http, https and mailto links, as something the host is asked to open", () => {
    const html = lib.renderMarkdown("[site](https://example.com/a?b=1&c=2) and [mail](mailto:a@example.com)");
    expect(html).toContain('<a data-href="https://example.com/a?b=1&amp;c=2" role="link" tabindex="0">site</a>');
    expect(html).toContain('data-href="mailto:a@example.com"');
    // Never a real href: a card does not navigate, it asks.
    expect(html).not.toContain(" href=");
  });

  it("drops every other kind of link, keeping its words", () => {
    const html = lib.renderMarkdown("[x](javascript:alert(1)) [y](data:text/html,hi) [z](//evil.example) [w](vbscript:x)");
    expect(html).not.toContain("data-href");
    expect(html).toContain("x");
    expect(lib.safeHref(" JAVASCRIPT:alert(1)")).toBe("");
    expect(lib.safeHref("https://markbase.so/x")).toBe("https://markbase.so/x");
  });

  it("cannot be broken out of a link's address", () => {
    const html = lib.renderMarkdown('[a](https://example.com/"onmouseover="alert(1))');
    expect(html).not.toMatch(/onmouseover="/);
  });

  it("does not load images: their text stands in", () => {
    const html = lib.renderMarkdown("![a chart](https://example.com/c.png)");
    expect(html).toBe("<p>a chart</p>");
  });

  it("draws the markdown people write", () => {
    const html = lib.renderMarkdown(
      "# Title\n\nSome **bold**, *italic* and ~~gone~~ text.\n\n- one\n- [x] done\n- [ ] todo\n\n1. first\n2. second\n\n> quoted\n\n---\n\n| A | B |\n| --- | --- |\n| 1 | 2 |"
    );
    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain("<strong>bold</strong>, <em>italic</em> and <del>gone</del>");
    expect(html).toContain("<ul><li>one</li>");
    expect(html).toContain('<span class="box done"></span>done');
    expect(html).toContain("<ol><li>first</li><li>second</li></ol>");
    expect(html).toContain("<blockquote><p>quoted</p></blockquote>");
    expect(html).toContain("<hr>");
    expect(html).toContain("<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>");
  });

  it("draws a [[link]] as its document's title, or the words given, and opens it", () => {
    lib.setWikiLinks([{ name: "a&b", title: "A <&> B", url: "https://markbase.so/d/1" }, { name: "bad", title: "Bad", url: "javascript:x" }, null]);
    const a = '<a data-href="https://markbase.so/d/1" role="link" tabindex="0">';
    expect(lib.renderMarkdown("[[a&b]] [[a&b#top|here]]")).toBe(`<p>${a}A &lt;&amp;&gt; B</a> ${a}here</a></p>`);
    expect(lib.renderMarkdown("[[bad]] [[gone]] [[toString]]")).toBe("<p>Bad gone toString</p>");
    lib.setWikiLinks(undefined);
    expect(lib.renderMarkdown("[[a&b]] `[[c]]`")).toBe("<p>a&amp;b <code>[[c]]</code></p>");
  });

  it("leaves snake_case and 2*3*4 alone", () => {
    expect(lib.renderMarkdown("call docs_read_doc and 2*3*4")).toBe("<p>call docs_read_doc and 2*3*4</p>");
  });
});

describe("how a card reads a tool's answer", () => {
  it("takes the JSON the tool answered with", () => {
    expect(lib.readToolResult({ content: [{ type: "text", text: '{"doc":{"id":"d1"}}' }], isError: false })).toEqual({
      data: { doc: { id: "d1" } },
    });
  });

  it("says what went wrong for a refusal", () => {
    expect(lib.readToolResult({ content: [{ type: "text", text: "HTTP 404\n{}" }], isError: true })).toEqual({ error: "HTTP 404\n{}" });
  });

  it("does not draw an answer it cannot read", () => {
    expect(lib.readToolResult({ content: [{ type: "text", text: "not json" }] }).error).toBeTruthy();
    expect(lib.readToolResult({}).error).toBeTruthy();
  });
});

describe("each card's page", () => {
  const pages = {
    doc: docAppHtml("https://markbase.so/dashboard/documents/"),
    start: startAppHtml({
      docUrlPrefix: "https://markbase.so/dashboard/documents/",
      documentsUrl: "https://markbase.so/dashboard/documents",
    }),
    changes: changesAppHtml("https://markbase.so/open?doc="),
  };

  it.each(Object.entries(pages))("%s is self-contained: nothing is loaded from anywhere", (_name, html) => {
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/<img\b/i);
    expect(html).not.toMatch(/<iframe\b/i);
    expect(html).not.toMatch(/@import|url\(/i);
    expect(html).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon/);
  });

  it.each(Object.entries(pages))("%s's scripts parse", (_name, html) => {
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts).toHaveLength(4);
    for (const script of scripts) expect(() => new Function(script)).not.toThrow();
  });

  it.each(Object.entries(pages))("%s speaks to its host and never follows a link itself", (_name, html) => {
    expect(html).toContain('"ui/initialize"');
    expect(html).toContain('"ui/notifications/initialized"');
    expect(html).toContain('"ui/open-link"');
    expect(html).not.toMatch(/window\.open|location\.(href|assign|replace)/);
  });

  it("carries the instance's address, and that address cannot end the script it sits in", () => {
    expect(pages.doc).toContain('"docUrlPrefix":"https://markbase.so/dashboard/documents/"');
    const hostile = docAppHtml('https://x.example/</script><script>alert(1)</script>');
    expect(hostile.match(/<script>/g)).toHaveLength(4);
    expect(hostile).toContain("\\u003c/script>");
    expect(scriptJson({ a: "</script>" })).toBe('{"a":"\\u003c/script>"}');
  });

  it("the Get started card sends a suggestion as the person's message", () => {
    expect(pages.start).toContain('"ui/message"');
    expect(pages.start).toContain('role: "user"');
  });
});

describe("the cards and the tools they show", () => {
  const tools = agentTools().map((t) => t.name);

  it("point at tools that exist", () => {
    for (const tool of [...DOC_APP_TOOLS, GET_STARTED_TOOL, SHOW_CHANGES_TOOL, "docs_acceptRevisions", "docs_rejectRevisions"]) expect(tools).toContain(tool);
  });

  it("are named and addressed as the host will ask for them", () => {
    const doc = docApp("https://markbase.so/dashboard/documents/");
    const start = startApp({ docUrlPrefix: "https://markbase.so/dashboard/documents/", documentsUrl: "https://markbase.so/dashboard/documents" });
    expect(doc.uri).toBe(DOC_APP_URI);
    // Not docs_readDoc: an agent reads before and after an edit, and each read was one more card.
    expect(doc.tools).toEqual(["docs_createDoc"]);
    expect(start.uri).toBe(START_APP_URI);
    expect(start.tools).toEqual(["docs_getStarted"]);
    expect(new Set([doc.uri, start.uri]).size).toBe(2);
  });
});

describe("the change card", () => {
  const app = changesApp("https://markbase.so/open?doc=");

  it("draws docs_showChanges, and keeps settling a conflict out of the model's tools", () => {
    expect(app.uri).toBe(CHANGES_APP_URI);
    expect(app.tools).toEqual([SHOW_CHANGES_TOOL]);
    expect(app.cardOnlyTools).toEqual(["docs_settleConflict"]);
    expect(agentTools().map((t) => t.name)).not.toContain("docs_settleConflict");
  });

  it("names the conflict apart from the document, whose id the path takes", () => {
    expect(toolRequest(SETTLE_CONFLICT_TOOL, { id: "d1", conflict: "f1", keep: "this" })).toEqual({
      method: "POST",
      path: "/docs/d1/conflicts",
      body: JSON.stringify({ conflict: "f1", keep: "this" }),
    });
  });

  it("has the whole document in it, read when it is opened", () => {
    expect(app.html).toContain('mb.callTool("docs_readDoc", { id: id })');
    expect(app.html).toContain("Show document");
    // Its [[links]] are read as titles, as in the document card.
    expect(app.html).toContain("setWikiLinks(result.data.links);\n    return { html:");
  });

  it("is asked for once, after the last edit, wherever the agent reads about editing", () => {
    const describe = (name: string) => agentTools().find((t) => t.name === name)?.description ?? "";
    expect(describe("docs_editDoc")).toContain("call `docs_showChanges` once");
    expect(describe(SHOW_CHANGES_TOOL)).toMatch(/as your last call.*not after each edit/);
    expect(MCP_INSTRUCTIONS).toContain("call docs_showChanges once");
  });
});

describe("what a newly connected person is offered", () => {
  it("is the three things to try: summarize, review, share", () => {
    expect(startSuggestions(null).map((s) => s.title)).toEqual([
      "Summarize this conversation as a document",
      "Review a document and comment on it",
      "Share a document with someone",
    ]);
  });

  it("names the newest document when there is one, and asks which when there is none", () => {
    const some = startSuggestions("Welcome to Markbase");
    expect(some[1].prompt).toContain('"Welcome to Markbase"');
    expect(some[2].prompt).toContain('"Welcome to Markbase"');
    const none = startSuggestions(null);
    expect(none[1].prompt).toContain("ask me which");
    expect(none[2].prompt).toContain("ask me which");
    for (const s of none) expect(s.prompt).toMatch(/Markbase/);
  });

  it("asks for a review without an edit, and says what to do when sharing is refused", () => {
    const [, review, share] = startSuggestions("Plan");
    expect(review.prompt).toContain("Do not edit the text");
    expect(share.prompt).toMatch(/view, comment or edit/);
    expect(share.prompt).toMatch(/Share button/);
  });

  it("tells the agent which tool to begin with, and that tool exists", () => {
    expect(MCP_INSTRUCTIONS).toContain(GET_STARTED_TOOL);
    for (const name of MCP_INSTRUCTIONS.match(/docs_[A-Za-z]+/g) ?? []) expect(agentTools().map((t) => t.name)).toContain(name);
  });

  it("tells the agent when to reach for Markbase, not only how", () => {
    // Earlier work: look in their documents before answering from memory.
    expect(MCP_INSTRUCTIONS).toMatch(/earlier work/);
    expect(MCP_INSTRUCTIONS).toContain("docs_searchDocs");
    // Something worth keeping: offer to save it, and save unasked only when asked.
    expect(MCP_INSTRUCTIONS).toMatch(/offer to save it as a Markbase document/);
    expect(MCP_INSTRUCTIONS).toMatch(/do not save a document they did not ask for/);
    // And not everywhere: a conversation about something else is left alone.
    expect(MCP_INSTRUCTIONS).toMatch(/do not bring Markbase up/);
    // Text nobody accepted is asked about, not relied on.
    expect(MCP_INSTRUCTIONS).toMatch(/`unconfirmed` text, ask the person/);
  });

  it("stays short, since every connection reads it", () => {
    expect(MCP_INSTRUCTIONS.length).toBeLessThanOrEqual(2000);
  });

  it("says the same in the tools the agent picks between", () => {
    const describe = (name: string) => agentTools().find((t) => t.name === name)?.description ?? "";
    expect(describe("docs_searchDocs")).toMatch(/earlier work/);
    expect(describe("docs_listDocs")).toMatch(/without naming one/);
    expect(describe("docs_createDoc")).toMatch(/come back to/);
    expect(describe("docs_createDoc")).toMatch(/offer first/);
  });

  it("has starters with distinct names", () => {
    expect(new Set(MCP_PROMPTS.map((p) => p.name)).size).toBe(MCP_PROMPTS.length);
  });

  it("names each starter so it works as a Claude Code slash command", () => {
    // `/mcp__markbase-docs__<name>`: lowercase words joined by underscores.
    for (const p of MCP_PROMPTS) expect(p.name).toMatch(/^[a-z]+(_[a-z]+)*$/);
  });

  it("says Markbase in every starter, so the agent knows where to look", () => {
    for (const p of MCP_PROMPTS) expect(p.text).toMatch(/Markbase/);
  });

  it("offers the mid-work starters right after get started", () => {
    expect(MCP_PROMPTS.slice(0, 4).map((p) => p.name)).toEqual([
      "get_started",
      "save_to_markbase",
      "find_related",
      "write_document",
    ]);
  });

  it("saves as it stands, asks which part when unclear, and looks before writing", () => {
    const by = (name: string) => MCP_PROMPTS.find((p) => p.name === name)?.text ?? "";
    expect(by("save_to_markbase")).toMatch(/as it stands/);
    expect(by("save_to_markbase")).toMatch(/ask me first/);
    expect(by("find_related")).toMatch(/If nothing is related, say so/);
    expect(by("write_document")).toMatch(/First look in my Markbase documents/);
  });

  it("serves every starter by name, on both protocol versions", async () => {
    const host: McpHost = {
      name: "markbase-docs",
      version: "1.0.0",
      tools: () => [],
      call: async () => ({ ok: true, status: 200, body: "{}" }),
      prompts: MCP_PROMPTS,
    };
    const modern: JsonObject = {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {},
    };
    const listed = (await answerMcp({ jsonrpc: "2.0", id: 1, method: "prompts/list", params: {} }, host))?.result;
    expect(listed).toMatchObject({ prompts: MCP_PROMPTS.map((p) => ({ name: p.name, title: p.title })) });
    for (const p of MCP_PROMPTS) {
      const asked: JsonObject[] = [{ name: p.name }, { name: p.name, _meta: modern }];
      for (const params of asked) {
        const got = (await answerMcp({ jsonrpc: "2.0", id: 2, method: "prompts/get", params }, host))?.result;
        expect(got).toMatchObject({ messages: [{ role: "user", content: { type: "text", text: p.text } }] });
      }
    }
  });
});

describe("a link whose address has brackets in it", () => {
  it("is taken whole, so nothing is left behind", () => {
    expect(lib.renderMarkdown("[bad](javascript:alert(1)).")).toBe("<p>bad.</p>");
    expect(lib.renderMarkdown("[wiki](https://en.wikipedia.org/wiki/Markdown_(disambiguation))")).toContain(
      'data-href="https://en.wikipedia.org/wiki/Markdown_(disambiguation)"'
    );
  });
});

describe("the app card (the embed experiment)", () => {
  const app = appApp("https://markbase.so");

  it("frames only the instance, gets its sign-in through a card-only tool, and is opened by me_openApp", () => {
    expect(app.frameDomains).toEqual(["https://markbase.so"]);
    expect(app.cardOnlyTools).toEqual(["me_embedSession"]);
    expect(app.tools).toEqual(["me_openApp"]);
    expect(EMBED_TOOLS.map((t) => t.name)).toEqual(["me_openApp", "me_embedSession"]);
  });

  it("frames a hand-off address only if it is on the instance", () => {
    expect(app.html).toContain('url.indexOf(CONFIG.instance + "/") !== 0');
    expect(app.html).toContain('"instance":"https://markbase.so"');
  });

  it("loads nothing of its own from anywhere, and its scripts parse", () => {
    expect(app.html).not.toMatch(/<script[^>]+src=|<link\b|<img\b|\bfetch\(|XMLHttpRequest/);
    for (const m of app.html.matchAll(/<script>([\s\S]*?)<\/script>/g)) expect(() => new Function(m[1])).not.toThrow();
  });
});

describe("a card that frames the app, where the host may block it", () => {
  const app = appApp("https://markbase.so", "abc.claudemcpcontent.com");
  const doc = docApp("https://markbase.so/open?doc=", "https://markbase.so", "abc.claudemcpcontent.com");

  it("draws the document first: the app card reads it through the host", () => {
    expect(app.html).toContain('mb.callTool("docs_readDoc", { id: docId })');
    expect(app.html).toContain("function draw(result)");
  });

  it("loads the app hidden, shows it only once it says so, and takes it away otherwise", () => {
    for (const html of [app.html, doc.html]) {
      expect(html).toContain("iframe.app { position: fixed;");
      expect(html).toContain("visibility: hidden");
      expect(html).toContain(`event.data.type !== "${EMBED_READY_MESSAGE}"`);
      expect(html).toContain('frame.classList.add("ready")');
      expect(html).toContain("frame.remove();");
    }
  });

  it("opens full page only from a press, with the whole document there", () => {
    expect(doc.html).toContain('mb.setMode("fullscreen").then(function () {\n      draw(lastDrawn);');
    expect(doc.html).toContain('if (!full && body.scrollHeight > 400)');
    // Nothing asks for full page on its own.
    expect(app.html).not.toMatch(/mb\.on\("ui\/notifications\/tool-result"[\s\S]*?setMode\("fullscreen"\)[\s\S]*?mb\.start/);
  });

  it("offers the hand-off tool and the frame only with the embed on", () => {
    const off = docApp("https://markbase.so/open?doc=");
    expect(off.cardOnlyTools).toBeUndefined();
    expect(off.frameDomains).toBeUndefined();
    expect(off.html).not.toContain("function overlayApp(");
    expect(doc.cardOnlyTools).toEqual(["me_embedSession"]);
    expect(doc.frameDomains).toEqual(["https://markbase.so"]);
    for (const m of doc.html.matchAll(/<script>([\s\S]*?)<\/script>/g)) expect(() => new Function(m[1])).not.toThrow();
    for (const m of app.html.matchAll(/<script>([\s\S]*?)<\/script>/g)) expect(() => new Function(m[1])).not.toThrow();
  });
});

describe("the top of a document's card", () => {
  const withoutTitle = new Function(`${DOC_TEXT_JS}; return withoutTitle;`)() as (content: string, title: string) => string;

  it("says the title once: a first heading that repeats it is left out", () => {
    expect(withoutTitle("# Launch plan\n\nBeta opens.", "Launch plan").trim()).toBe("Beta opens.");
    expect(withoutTitle("# Launch plan", "Launch plan")).toBe("");
    expect(withoutTitle("# Another heading\n\nBeta opens.", "Launch plan")).toBe("# Another heading\n\nBeta opens.");
    expect(withoutTitle("Beta opens.\n\n# Launch plan", "Launch plan")).toBe("Beta opens.\n\n# Launch plan");
  });

  it("counts versions from 1, as the app does, and does not show the reader's own role", () => {
    expect(DOC_VIEW_JS).toContain('"Version " + (doc.version + 1)');
    expect(DOC_VIEW_JS).not.toMatch(/capability|ROLES|Owner/);
  });
});
