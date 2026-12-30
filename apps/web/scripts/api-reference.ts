import { ALL_ENDPOINTS, type DocEndpoint } from "@markbase/shared/docs/endpoints";

// The calls on the docs' API reference page, written from the endpoint
// registry, so the page says what the endpoints say. gen-docs.ts puts them
// where a page has the line below, which makes them part of the page's
// markdown: "Copy for agents", llms.txt and the outline have them too.

export const API_CALLS = "<!-- api-calls -->";

/**
 * The page's sections, in reading order: each call's id, and what a person
 * looks for it by. An endpoint's own summary is written for the agent that
 * picks a tool from it.
 */
export const API_SECTIONS: readonly { title: string; calls: Readonly<Record<string, string>> }[] = [
  {
    title: "Vaults",
    calls: {
      docs_listVaults: "List your vaults",
      docs_createVault: "Create a vault",
      docs_readVault: "Read a vault",
      docs_renameVault: "Rename a vault",
      docs_deleteVault: "Delete a vault and every document in it",
      docs_convertFolderToVault: "Turn a folder into a vault",
      docs_listAssets: "List images and files",
      docs_vaultKnown: "List what a vault's connections have seen",
    },
  },
  {
    title: "Documents",
    calls: {
      docs_listDocs: "List your documents",
      docs_searchDocs: "Search titles and text",
      docs_createDoc: "Create a document",
      docs_readDoc: "Read a document",
      docs_editDoc: "Edit a passage",
      docs_renameDoc: "Rename a document",
      docs_deleteDoc: "Move a document to the trash",
      docs_listTrash: "List a vault's trash",
      docs_untrashDoc: "Take a document out of the trash",
    },
  },
  {
    title: "Track changes",
    calls: {
      docs_acceptRevisions: "Accept changes",
      docs_rejectRevisions: "Reject changes",
      docs_setTracking: "Turn track changes on or off",
    },
  },
  {
    title: "History and status",
    calls: {
      docs_docTimeline: "Read a document's timeline",
      docs_docAt: "Read an earlier version",
      docs_docDiff: "Compare two versions",
      docs_restoreDoc: "Restore an earlier version",
      docs_docStatus: "Read a document's status",
      docs_verifyDoc: "Confirm the text is right",
      docs_analytics: "See who read and wrote a document",
    },
  },
  {
    title: "Comments",
    calls: {
      docs_listComments: "List comments",
      docs_addComment: "Add a comment",
      docs_resolveComment: "Resolve or reopen a comment",
    },
  },
  {
    title: "Sharing and publishing",
    calls: {
      docs_listLinks: "List share links",
      docs_createLink: "Create a share link",
      docs_deleteLink: "Remove a share link",
      docs_publishStatus: "See if a document is published",
      docs_publish: "Publish a document to the web",
      docs_unpublish: "Take a published document offline",
    },
  },
  {
    title: "Properties and views",
    calls: {
      docs_setProperty: "Set a property",
      docs_saveView: "Save a view",
      docs_listViews: "List saved views",
      docs_queryView: "Find documents with a view",
      docs_updateWhere: "Set properties on every document a view finds",
    },
  },
  {
    title: "Webhooks",
    calls: {
      docs_createWebhook: "Take events from GitHub or Grafana OnCall",
      docs_listWebhooks: "List webhooks",
    },
  },
  {
    title: "Dreams",
    calls: {
      docs_startRun: "Start a run",
      docs_listRuns: "List a vault's runs",
      docs_readRun: "Read one run",
      docs_stopRun: "Stop a run",
      docs_listFindings: "List where documents disagree",
      docs_listPages: "List the dream's pages",
      docs_readPage: "Read one of its pages",
      docs_savePage: "Save an answer as a page",
      docs_setDreamSettings: "Turn nightly dreams on or off",
    },
  },
  {
    title: "Your account",
    calls: {
      me_whoami: "See whose key this is",
      me_readProfile: "Read the account's name",
    },
  },
];

/** Calls the page leaves out on purpose: an agent in a chat makes them. */
export const NOT_IN_REFERENCE: readonly string[] = ["docs_getStarted", "docs_showWork", "docs_showChanges"];

/** Calls that are no agent's tools, since they spend a person's credit, but that a person's own program makes. */
export const FOR_PROGRAMS: readonly string[] = ["docs_startRun", "docs_stopRun", "docs_setDreamSettings"];

/** The reference as markdown: a heading for each section, and a smaller one for each call. */
export function apiReference(endpoints: readonly DocEndpoint[] = ALL_ENDPOINTS): string {
  const byId = new Map(endpoints.map((e) => [e.id, e]));
  // A parameter's description may name another call by its tool name, which a program never sees.
  const cell = (text: string) =>
    text
      .replace(/\b(?:docs|me)_[a-zA-Z]+\b/g, (id) => (byId.has(id) ? `\`${byId.get(id)!.method} ${byId.get(id)!.path}\`` : id))
      .replace(/\|/g, "\\|");

  const call = (id: string, title: string): string => {
    const e = byId.get(id);
    if (!e) throw new Error(`The API reference names ${id}, which is no endpoint`);
    const lines = [`#### ${title}`, "", `\`${e.method} ${e.path}\``];
    if (e.params?.length) {
      lines.push("", "| Takes | |", "| --- | --- |");
      for (const p of e.params) lines.push(`| ${p.required ? `**${p.name}**` : p.name} | ${cell(p.description ?? "")} |`);
    }
    return lines.join("\n");
  };

  return API_SECTIONS.map(({ title, calls }) =>
    [`## ${title}`, ...Object.entries(calls).map(([id, name]) => call(id, name))].join("\n\n"),
  ).join("\n\n");
}
