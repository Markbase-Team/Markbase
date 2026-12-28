// A document, drawn by a card: what the document card shows, and what the app
// card shows while (or instead of) the real app. Drawn from a tool's answer
// (`{ doc: { id, title, content, … }, capability? }`), escaped, with nothing
// loaded from anywhere — so it shows in any host, whatever sites it allows.
//
// "Open full page" asks the host for full page (from the press, which Claude
// requires) and shows the whole document there. Where the card may frame the
// app (CONFIG.instance), it also lays the real app over the document
// (./frame), which shows only if it loads. "Open in Markbase" opens the
// document through /open: the desktop app first, the website otherwise.

/**
 * What every card about a document shares: one line at the top (the title,
 * something muted, a small neutral button) and small buttons. The lime is for
 * the one action a card asks for, and opening the document is not it.
 */
export const CARD_CSS = `
body { padding: 14px 16px; }
button { font-size: 12px; font-weight: 500; line-height: 1.4; padding: 3px 9px; border-radius: 6px; gap: 5px; color: var(--mb-muted); white-space: nowrap; }
button:hover { color: var(--mb-fg); }
button.primary, button.primary:hover { color: var(--mb-accent-fg); }
button svg.icon { width: 11px; height: 11px; }
button.link { border: 0; padding: 3px 0; }
button.link:hover { background: transparent; }
.head { display: flex; align-items: center; gap: 4px 8px; flex-wrap: wrap; padding-bottom: 10px; border-bottom: 1px solid var(--mb-line); }
.head h1.title { font-size: 14px; font-weight: 600; }
.head .muted { font-size: 12px; }
.end { margin-left: auto; }
`;

/** How the text of a document looks in a card, inside `.doc`. */
export const DOC_TEXT_CSS = `
.doc > :first-child { margin-top: 0; }
.doc { font-size: 13.5px; }
.doc h1 { font-size: 16px; } .doc h2 { font-size: 14.5px; } .doc h3, .doc h4, .doc h5, .doc h6 { font-size: 13.5px; }
.doc h1, .doc h2, .doc h3, .doc h4, .doc h5, .doc h6 { font-weight: 600; line-height: 1.35; margin: 14px 0 4px; }
.doc p, .doc ul, .doc ol, .doc blockquote, .doc pre, .doc table { margin: 6px 0; }
.doc > :last-child { margin-bottom: 0; }
.doc ul, .doc ol { padding-left: 22px; }
.doc li.task { list-style: none; margin-left: -22px; display: flex; gap: 8px; align-items: baseline; }
.doc .box { width: 12px; height: 12px; flex: none; border: 1px solid var(--mb-muted); border-radius: 3px; transform: translateY(2px); }
.doc .box.done { position: relative; background: var(--mb-fg); border-color: var(--mb-fg); }
.doc .box.done::after { content: ""; position: absolute; left: 3px; top: 0; width: 3px; height: 6px; border: solid light-dark(#fff, #1a1a19); border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); }
.doc blockquote { margin-left: 0; padding-left: 12px; border-left: 3px solid var(--mb-line); color: var(--mb-muted); }
.doc code { font-family: var(--font-mono, ui-monospace, Menlo, monospace); font-size: 12.5px; background: var(--mb-surface); border-radius: 4px; padding: 1px 4px; }
.doc pre { background: var(--mb-surface); border-radius: var(--mb-radius); padding: 10px 12px; overflow-x: auto; }
.doc pre code { background: none; padding: 0; }
.doc hr { border: 0; border-top: 1px solid var(--mb-line); margin: 16px 0; }
.doc table { border-collapse: collapse; display: block; overflow-x: auto; }
.doc th, .doc td { border: 1px solid var(--mb-line); padding: 4px 8px; text-align: left; }
`;

export const DOC_VIEW_CSS = `
${CARD_CSS}.doc { position: relative; margin-top: 12px; }
.doc.clamped { max-height: 360px; overflow: hidden; }
.doc.clamped::after {
  content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 72px; pointer-events: none;
  background: linear-gradient(transparent, var(--color-background-primary, light-dark(#ffffff, #1f1f1e)));
}
.more { margin-top: 8px; }
${DOC_TEXT_CSS}/* Full page: a reading column, the whole document. */
:root[data-mode="fullscreen"] #root { max-width: 760px; margin: 0 auto; }
`;

export const DOC_TEXT_JS = String.raw`
/* The text without a first heading that only says the title again: the card has it on top. */
function withoutTitle(content, title) {
  var text = String(content || "");
  var first = /^\s*#\s+(.*?)\s*#*\s*(?:\n|$)/.exec(text);
  return first && first[1] === String(title || "").trim() ? text.slice(first[0].length) : text;
}
`;

export const DOC_VIEW_JS = String.raw`
${DOC_TEXT_JS}var lastDrawn = null;

function when(iso) {
  var date = new Date(iso);
  if (isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function draw(result) {
  lastDrawn = result;
  var root = document.getElementById("root");
  var doc = result.data && result.data.doc;
  if (result.error || !doc || typeof doc.id !== "string") {
    root.innerHTML = '<p class="state error">' + escapeHtml(result.error || "There is no document in this answer.") + "</p>";
    return;
  }
  setWikiLinks(result.data.links);
  var full = mb.mode() === "fullscreen";
  var facts = [];
  /* counted from 1, as the app shows them; the API counts from 0 */
  if (typeof doc.version === "number") facts.push("Version " + (doc.version + 1));
  var updated = when(doc.updated_at);
  if (updated) facts.push(updated);
  var text = withoutTitle(doc.content, doc.title);

  root.innerHTML =
    '<div class="head">' +
      '<h1 class="title">' + escapeHtml(doc.title || "Untitled") + "</h1>" +
      '<span class="muted">' + escapeHtml(facts.join(" · ")) + "</span>" +
      '<span class="row end">' +
        (!full && mb.canExpand() ? '<button id="full">' + CONFIG.icons.maximize + "Open full page</button>" : "") +
        '<button id="open">Open in Markbase' + CONFIG.icons.externalLink + "</button>" +
      "</span>" +
    "</div>" +
    '<div class="doc" id="doc">' + (text.trim() ? renderMarkdown(text) : '<p class="muted">This document is empty.</p>') + "</div>" +
    '<div class="more" id="more" hidden><button class="link" id="toggle">' + CONFIG.icons.chevronDown + "<span>Show more</span></button></div>";

  /* Full page, from the press: the whole document, and the real app over it if it loads. */
  var fullButton = document.getElementById("full");
  if (fullButton) fullButton.addEventListener("click", function () {
    mb.setMode("fullscreen").then(function () {
      draw(lastDrawn);
      if (typeof overlayApp === "function") overlayApp(doc.id);
    }, function () {});
  });

  document.getElementById("open").addEventListener("click", function () {
    mb.openLink(CONFIG.docUrlPrefix + encodeURIComponent(doc.id)).catch(function () {});
  });

  /* In the conversation a long document is cut short; full page shows it all. */
  var body = document.getElementById("doc");
  if (!full && body.scrollHeight > 400) {
    body.classList.add("clamped");
    document.getElementById("more").hidden = false;
    document.getElementById("toggle").addEventListener("click", function () {
      var clamped = body.classList.toggle("clamped");
      this.querySelector("span").textContent = clamped ? "Show more" : "Show less";
    });
  }
}

/* The host moving the card (to full page and back) redraws it from the same answer. */
mb.on("ui/notifications/host-context-changed", function () { if (lastDrawn) draw(lastDrawn); });
`;
