import { toolOf, type AgentTool } from "../../endpoint-tools";
import type { McpApp } from "../../mcp-http";
import { docEndpoint } from "../endpoints";
import { CARD_CSS, DOC_TEXT_CSS, DOC_TEXT_JS } from "./doc-view";
import { appPage } from "./page";

// The change card: what an agent changed in one or several documents, for the
// person to accept or reject where they asked for it.
//
// Each change is one line, drawn as the editor draws it: the old words struck
// out, the new ones marked. The comparing was done by the server
// (../change-lines); this only draws. Accept and Reject call the same tools
// an agent has, and the card then asks for the changes again, so what it
// shows is always what the documents say. It also asks once when it opens: an
// old conversation keeps the answer it was given, and the person may have
// accepted half of it in Markbase since.
//
// The whole document is in the card too, under "Show document", so there is
// one card for an edit and not a second one to read it in. The card fetches
// it (docs_readDoc) when it is opened: the answer to the agent stays short.

export const CHANGES_APP_URI = "ui://markbase/changes";
export const SHOW_CHANGES_TOOL = "docs_showChanges";

/**
 * Saying which of two documents is right is a person's to do, so agents are
 * not given it (docs_settleConflict is `humanOnly`). The card's buttons are a
 * person's, and reach it through this tool, listed for the card only.
 */
export const SETTLE_CONFLICT_TOOL: AgentTool = {
  ...toolOf(docEndpoint("docs_settleConflict")),
  description: "For the change card's buttons only: the person said which document is right. Never choose for them.",
  params: [
    { name: "conflict", type: "string", required: true },
    { name: "keep", type: "string", required: true, description: "this, other or both" },
  ],
};

const CSS = `
:root {
  --ins: light-dark(#166534, #86efac); --ins-bg: light-dark(#dcfce7, rgba(34, 197, 94, 0.2));
  --del: light-dark(#b91c1c, #fca5a5); --del-bg: light-dark(#fee2e2, rgba(239, 68, 68, 0.18));
  --vio: light-dark(#6d28d9, #c4b5fd);
}
${CARD_CSS}.who { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--mb-muted); }
.av { display: inline-flex; align-items: center; justify-content: center; width: 15px; height: 15px; border-radius: 4px; background: #c2410c; color: #fff; font-size: 9px; font-weight: 700; }
.av.person { border-radius: 99px; background: #1d4ed8; }
.av + .av { margin-left: -4px; }
.file .name { flex: 1; min-width: 0; }
.file { display: flex; align-items: center; gap: 8px; margin: 10px 0 0; font-weight: 600; font-size: 13px; }
.line { display: flex; align-items: baseline; gap: 12px; padding: 5px 0; }
.line .text { flex: 1; min-width: 0; }
.act { display: inline-flex; gap: 4px; flex: none; }
/* On a line, Accept stands out by a neutral fill; the lime is for Accept all alone. */
button.yes { background: light-dark(#e4e2da, #45443f); color: var(--mb-fg); border-color: transparent; }
button.yes:hover { background: light-dark(#d8d6cc, #52514b); }
button.no { border-color: transparent; }
ins, del { border-radius: 3px; padding: 0 1px; }
del + ins { margin-left: 3px; }
ins { color: var(--ins); background: var(--ins-bg); text-decoration: none; }
del { color: var(--del); background: var(--del-bg); }
button.gone { border: 0; padding: 0; font-size: 13px; color: var(--del); }
button.gone:hover { background: transparent; text-decoration: underline; }
.run { display: grid; justify-items: start; gap: 2px; padding: 0 0 4px 14px; font-size: 13px; }
.cf { background: rgba(139, 92, 246, 0.14); border-bottom: 2px dashed #8b5cf6; border-radius: 2px; }
button.chip { margin-left: 6px; font-size: 11px; padding: 1px 8px; border-radius: 99px; border-color: rgba(139, 92, 246, 0.45); color: var(--vio); white-space: normal; text-align: left; }
.pop { border: 1px solid var(--mb-line); border-radius: 10px; padding: 10px 12px; margin: 4px 0 8px; background: var(--mb-surface); font-size: 13px; }
.side .name.link { text-decoration: underline; text-underline-offset: 2px; }
.pop p { margin: 0; }
.side { display: flex; align-items: baseline; gap: 12px; padding: 5px 0; }
.side .name { flex: none; width: 112px; font-size: 12px; color: var(--mb-muted); text-align: left; }
.side .quote { flex: 1; min-width: 0; }
.foot { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 6px; padding-top: 9px; border-top: 1px solid var(--mb-line); }
.say { margin: 8px 0 0; font-size: 12px; }
.doc { margin: 8px 0 4px; padding: 10px 14px; max-height: 420px; overflow-y: auto; background: var(--mb-surface); border-radius: 8px; }
${DOC_TEXT_CSS}`;

const SCRIPT = String.raw`
${DOC_TEXT_JS}/* What is on the card: the answer, what the person has done with it, what is folded open. */
var shown = null;
var tally = { accept: 0, reject: 0 };
var open = {};
var busy = false;
var said = "";
/* The documents shown whole, by id: { html } once read, { error } when it could not be. */
var texts = {};
/* How many lines a document shows before "Show more". */
var FIRST = 12;

function plural(n, word) { return n + " " + word + (n === 1 ? "" : "s"); }

function partsHtml(parts) {
  return parts.map(function (p) {
    var text = escapeHtml(p.value);
    return p.added ? "<ins>" + text + "</ins>" : p.removed ? "<del>" + text + "</del>" : text;
  }).join("");
}

function marked(parts) { return parts.some(function (p) { return p.added || p.removed; }); }

function button(action, label, extra) {
  return '<button data-do="' + action + '"' + (extra || "") + (busy ? " disabled" : "") + ">" + label + "</button>";
}

function sideHtml(at, name, quote, keep, conflict) {
  return '<div class="side">' + name + '<span class="quote">' + escapeHtml(quote) + "</span>" +
    (conflict.choices.indexOf(keep) !== -1 ? button("settle", "Keep this", at + ' data-keep="' + keep + '"') : "") + "</div>";
}

function conflictHtml(at, conflict) {
  var keeps = conflict.choices.indexOf("this") !== -1 || conflict.choices.indexOf("other") !== -1;
  return '<div class="pop"><p><strong>' + (keeps ? "Which one is right?" : "These two disagree") + "</strong></p>" +
    '<p class="small muted">' + escapeHtml(conflict.reason) + "</p>" +
    sideHtml(at, '<span class="name">This document</span>', conflict.quote, "this", conflict) +
    sideHtml(at, '<button class="link name" data-do="open" data-id="' + escapeHtml(conflict.other.id) + '">' + escapeHtml(conflict.other.title) + "</button>", conflict.other.quote, "other", conflict) +
    '<div class="row spread"><span class="small muted">' + (keeps ? "The other document is updated to match." : "Edit the one that is wrong.") + "</span>" +
    (conflict.choices.indexOf("both") !== -1 ? button("settle", "Both are right", ' class="link"' + at + ' data-keep="both"') : "") + "</div></div>";
}

function lineHtml(d, l, line, many) {
  var at = ' data-d="' + d + '" data-l="' + l + '"';
  var key = d + ":" + l;
  var text = "";
  var under = "";
  if (line.removed) {
    if (line.removed.length === 1) text = "<del>" + escapeHtml(line.removed[0] || "(empty line)") + "</del>";
    else {
      text = '<button class="gone" data-do="fold" data-key="' + key + '" aria-expanded="' + Boolean(open[key]) + '">' + (open[key] ? "▾ " : "▸ ") + plural(line.removed.length, "line") + " removed</button>";
      if (open[key]) under = '<div class="run">' + line.removed.map(function (t) { return "<del>" + escapeHtml(t || "(empty line)") + "</del>"; }).join("") + "</div>";
    }
  } else {
    text = partsHtml(line.parts);
    if (line.conflicts.length) text = '<span class="cf">' + text + "</span>";
    if (line.kind === "format") text += ' <span class="small muted">New formatting</span>';
    else if (!marked(line.parts)) text += ' <span class="small muted">Only the spacing changed</span>';
    line.conflicts.forEach(function (conflict, c) {
      var chip = key + ":" + c;
      text += '<button class="chip" data-do="fold" data-key="' + chip + '" aria-expanded="' + Boolean(open[chip]) + '">Conflicts with ' + escapeHtml(conflict.other.title) + "</button>";
      if (open[chip]) under += conflictHtml(at + ' data-c="' + c + '"', conflict);
    });
  }
  if (many && line.by.length > 1) text += ' <span class="small muted">' + escapeHtml(line.by.map(function (a) { return a.name; }).join(", ")) + "</span>";
  return '<div class="line"><span class="text">' + text + '</span><span class="act">' + button("accept", "Accept", ' class="yes"' + at) + button("reject", "Reject", ' class="no"' + at) + "</span></div>" + under;
}

function writersOf(docs) {
  var seen = {};
  var out = [];
  docs.forEach(function (d) { d.lines.forEach(function (l) { l.by.forEach(function (a) {
    if (Object.prototype.hasOwnProperty.call(seen, a.name)) return;
    seen[a.name] = true;
    out.push(a);
  }); }); });
  return out;
}

function doneText() {
  var did = [];
  if (tally.accept) did.push(tally.accept + " accepted");
  if (tally.reject) did.push(tally.reject + " rejected");
  return did.join(", ");
}

function openButton(doc, label, extra) {
  return '<button data-do="open" data-id="' + escapeHtml(doc.id) + '"' + extra + ">" + label + CONFIG.icons.externalLink + "</button>";
}

/* "Show document", and the document under it when it is open. */
function textButton(doc, extra) {
  var is = Boolean(texts[doc.id]);
  return '<button class="link" data-do="text" data-id="' + escapeHtml(doc.id) + '" aria-expanded="' + is + '"' + extra + ">" + (is ? "▾ Hide document" : "▸ Show document") + "</button>";
}

function textHtml(doc) {
  var text = texts[doc.id];
  if (!text) return "";
  return '<div class="doc" tabindex="0" role="region" aria-label="The document as it reads now">' + (text.html || '<p class="muted">' + escapeHtml(text.error || "Loading the document…") + "</p>") + "</div>";
}

/* Read a document to show it whole. What is open stays as it is until the new text is there. */
function readText(id) {
  if (!texts[id]) texts[id] = {};
  var asked = texts[id];
  mb.callTool("docs_readDoc", { id: id }).then(function (result) {
    var doc = result.data && result.data.doc;
    if (!doc) throw new Error("unread");
    var text = withoutTitle(doc.content, doc.title);
    setWikiLinks(result.data.links);
    return { html: text.trim() ? renderMarkdown(text) : '<p class="muted">This document is empty.</p>' };
  }).catch(function () {
    return { error: "The document could not be read here. Open it in Markbase." };
  }).then(function (text) {
    /* closed, or asked for again, in the meantime */
    if (texts[id] !== asked) return;
    texts[id] = text;
    draw();
  });
}

function draw() {
  var root = document.getElementById("root");
  var all = shown.documents;
  var docs = all.filter(function (d) { return d.lines.length > 0; });
  var count = docs.reduce(function (n, d) { return n + d.lines.length; }, 0);
  var done = doneText();
  var single = all.length === 1 ? all[0] : null;
  var title = single ? single.title || "Untitled" : plural(all.length, "document");
  var writers = writersOf(docs);
  var names = writers.slice(0, 2).map(function (a) { return a.name; }).join(", ") + (writers.length > 2 ? " +" + (writers.length - 2) : "");
  var html = '<div class="head"><h1 class="title">' + escapeHtml(title) + '</h1><span class="who">' +
    writers.slice(0, 2).map(function (a) { return '<span class="av' + (a.agent ? "" : " person") + '" aria-hidden="true">' + escapeHtml(a.name.charAt(0).toUpperCase()) + "</span>"; }).join("") +
    (count ? escapeHtml(names) + " · " + plural(count, "change") + (done ? " left · " + done : "") : done || "No changes waiting") + "</span>" +
    (single ? openButton(single, "Open in Markbase", ' class="end"') : "") + "</div>";

  var people = writers.filter(function (a) { return !a.agent; });
  if (people.length) html += '<p class="say muted">' + escapeHtml(people.map(function (a) { return a.name; }).join(", ")) + " edited some of these lines too. This is how they read now.</p>";

  all.forEach(function (doc, d) {
    if (!doc.lines.length) return;
    if (!single) html += '<h2 class="file"><span class="name">' + escapeHtml(doc.title || "Untitled") + "</span>" + textButton(doc, "") + openButton(doc, "Open", ' class="link"') + "</h2>";
    var whole = open["all:" + d] || doc.lines.length <= FIRST + 1;
    (whole ? doc.lines : doc.lines.slice(0, FIRST)).forEach(function (line, l) { html += lineHtml(d, l, line, people.length > 0); });
    if (!whole) html += '<button class="link" data-do="fold" data-key="all:' + d + '">Show ' + (doc.lines.length - FIRST) + " more</button>";
    if (!single) html += textHtml(doc);
  });
  if (!count) html += '<p class="say muted">Nothing is left to accept or reject here.</p>';

  var others = all.reduce(function (n, d) { return n + d.others; }, 0);
  if (others) html += '<p class="say muted">' + plural(others, "change") + " by others " + (others === 1 ? "is" : "are") + " waiting in Markbase.</p>";
  if (said) html += '<p class="say error" role="status">' + escapeHtml(said) + "</p>";
  if (single || count > 1) {
    html += '<div class="foot">' + (single ? textButton(single, "") : "") + '<span class="end"></span>' +
      (count > 1 ? button("reject-all", "Reject all") + button("accept-all", "Accept all", ' class="primary"') : "") + "</div>";
  }
  if (single) html += textHtml(single);
  /* the document is where the person had scrolled it */
  var was = Array.prototype.map.call(root.querySelectorAll(".doc"), function (el) { return el.scrollTop; });
  root.innerHTML = html;
  Array.prototype.forEach.call(root.querySelectorAll(".doc"), function (el, i) { el.scrollTop = was[i] || 0; });
}

/* An answer the card can draw, or null. */
function changesIn(result) {
  return result && result.data && Array.isArray(result.data.documents) && result.data.documents.length ? result.data : null;
}

/* The changes as they are now. A read that fails leaves the card as it was. */
function readAgain() {
  return mb.callTool("${SHOW_CHANGES_TOOL}", { ids: shown.documents.map(function (d) { return d.id; }) }).then(function (result) {
    var now = changesIn(result);
    if (now) return now;
    /* the read was refused: the lines on the card may be settled already */
    throw new Error("unread");
  });
}

/* Do each of these one after another, then show what is left. */
function act(steps) {
  if (busy || !steps.length) return;
  busy = true;
  said = "";
  draw();
  var trouble = "";
  steps.reduce(function (before, step) {
    return before.then(function () {
      return mb.callTool(step.tool, step.args).then(function (result) {
        if (!result.error) { if (step.way) tally[step.way] += step.count; return; }
        trouble = /^HTTP 409/.test(result.error) ? "The text changed in the meantime. This is how it reads now." : "That did not work. Open the document in Markbase to do it there.";
      });
    });
  }, Promise.resolve()).catch(function () {
    trouble = "The assistant's app did not let this card do that. Open the document in Markbase to do it there.";
  }).then(readAgain).then(function (now) {
    shown = now;
    open = {};
  }, function () {
    trouble = trouble || "Done, but the changes could not be read again. Open the document in Markbase to see it.";
  }).then(function () {
    busy = false;
    said = trouble;
    draw();
    /* a reject puts the old text back */
    Object.keys(texts).forEach(function (id) { if (texts[id]) readText(id); });
  });
}

function review(way, doc, lines) {
  return {
    tool: way === "accept" ? "docs_acceptRevisions" : "docs_rejectRevisions",
    args: { id: doc.id, ids: lines.map(function (l) { return l.id; }), base: doc.base },
    way: way,
    count: lines.length
  };
}

document.getElementById("root").addEventListener("click", function (event) {
  var el = event.target && event.target.closest ? event.target.closest("[data-do]") : null;
  if (!el || !shown) return;
  var what = el.getAttribute("data-do");
  if (what === "open") { mb.openLink(CONFIG.docUrlPrefix + encodeURIComponent(el.getAttribute("data-id"))).catch(function () {}); return; }
  if (what === "text") {
    var id = el.getAttribute("data-id");
    if (texts[id]) { texts[id] = null; } else readText(id);
    draw();
    var toggle = document.querySelector('[data-do="text"][data-id="' + id + '"]');
    if (toggle) toggle.focus();
    return;
  }
  if (busy) return;
  if (what === "fold") {
    var key = el.getAttribute("data-key");
    open[key] = !open[key];
    draw();
    var again = document.querySelector('[data-key="' + key + '"]');
    if (again) again.focus();
    return;
  }
  if (what === "accept-all" || what === "reject-all") {
    var way = what === "accept-all" ? "accept" : "reject";
    act(shown.documents.filter(function (d) { return d.lines.length > 0; }).map(function (d) { return review(way, d, d.lines); }));
    return;
  }
  var doc = shown.documents[Number(el.getAttribute("data-d"))];
  var line = doc && doc.lines[Number(el.getAttribute("data-l"))];
  if (!line) return;
  if (what === "settle") {
    var conflict = line.conflicts[Number(el.getAttribute("data-c"))];
    act([{ tool: "${SETTLE_CONFLICT_TOOL.name}", args: { id: doc.id, conflict: conflict.id, keep: el.getAttribute("data-keep") } }]);
    return;
  }
  act([review(what, doc, [line])]);
});

function fail(text) { document.getElementById("root").innerHTML = '<p class="state error">' + escapeHtml(text) + "</p>"; }

mb.on("ui/notifications/tool-result", function (params) {
  var result = readToolResult(params);
  var answer = changesIn(result);
  if (!answer) { fail(result.error || "There are no changes in this answer."); return; }
  shown = answer;
  draw();
  readAgain().then(function (now) { if (!busy && shown === answer) { shown = now; draw(); } }, function () {});
});
mb.on("ui/notifications/tool-cancelled", function () { fail("The request was cancelled."); });
mb.start({ name: "markbase-changes", version: "1.0.0", protocol: CONFIG.protocol });
`;

/** The page. `docUrlPrefix` + a document's id is where that document opens on this instance. */
export function changesAppHtml(docUrlPrefix: string): string {
  return appPage({
    title: "Changes in Markbase",
    css: CSS,
    body: '<div id="root"><p class="state">Loading the changes…</p></div>',
    config: { docUrlPrefix },
    script: SCRIPT,
  });
}

/** The change card for an instance. The address is the shell's to give. */
export function changesApp(docUrlPrefix: string): McpApp {
  return {
    uri: CHANGES_APP_URI,
    name: "Changes in Markbase",
    description: "What was changed in your documents, a line each, to accept or reject.",
    tools: [SHOW_CHANGES_TOOL],
    cardOnlyTools: [SETTLE_CONFLICT_TOOL.name],
    html: changesAppHtml(docUrlPrefix),
  };
}
