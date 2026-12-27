import { TOUR_DOC_PATH, TOUR_FAQ_TITLE, TOUR_LINK_LINE, TOUR_OUTDATED_LINE, getMarkdown, setMarkdown } from "@markbase/shared/docs";
import type { Actor } from "./auth";
import { createComment } from "./comments";
import { openConflictBetween } from "./conflicts";
import { editDocCrdt } from "./doc-crdt";
import { createDocument } from "./documents";

/**
 * Who a new account's first documents are from: Markbase, as an agent on the
 * account, the way any agent is "someone's agent".
 */
const markbase = (userId: string): Actor => ({ kind: "agent", userId, name: "Markbase" });
/** The agent whose edits and comment they arrive with, shown as "Markbase's Claude". */
const markbaseClaude = (userId: string): Actor => ({ kind: "agent", userId, name: "Markbase's Claude", agent: { owner: "Markbase", tool: "claude" } });

// The documents a new account's first vault arrives with: one that shows what
// an agent does to a document, and a second for it to link to and disagree
// with. They are the account's own, ordinary documents, to edit or delete, and
// everything in them is real: tracked changes to accept, a conflict to settle,
// a comment to answer. The tour (ui/onboarding-tour.tsx) points at them in turn.
//
// There used to be ONE shared welcome document for everybody. It was deleted
// at some point and every account after that received nothing. A copy in the
// account's own vault has no such problem.

const CONFLICT = { here: "Invites go out on March 1.", there: "Invites go out on February 24." };
const COMMENTED = "The invite page is ready to share.";

/** The document's name is its file's, so `[[Beta FAQ]]` finds it. */
const FAQ_PATH = `${TOUR_FAQ_TITLE}.md`;
export const FAQ_MARKDOWN = `# ${TOUR_FAQ_TITLE}

## When will I hear back?

${CONFLICT.there}

## How many people can join?

${TOUR_OUTDATED_LINE} 80 people.
`;

export const WELCOME_MARKDOWN = `# What you can do with Markbase

Each example below is live. Follow the pointer to try it.

## Ask your agent to add missing links

${TOUR_LINK_LINE} in the ${TOUR_FAQ_TITLE}.

## Keep content up to date

${TOUR_OUTDATED_LINE} 50 people.

## Catch conflicts between documents

${CONFLICT.here}

## Ask your agent to merge similar content

We email testers news every Friday.

Every Friday, testers get an email with news.

## Ask your agent to delete unused parts

${COMMENTED}

TODO: decide if we need an invite page.
`;

/**
 * What an agent does to the document right after it is made, so that a new
 * account meets track changes in use. Each is a passage of WELCOME_MARKDOWN and
 * what the agent puts there.
 */
export const WELCOME_AGENT_EDIT: { was: string; now: string }[] = [
  { was: `in the ${TOUR_FAQ_TITLE}.`, now: `in the [[${TOUR_FAQ_TITLE}]].` },
  { was: "50 people", now: "80 people" },
  { was: "\nEvery Friday, testers get an email with news.\n", now: "" },
  { was: "\nTODO: decide if we need an invite page.\n", now: "" },
];

/** The document's text once the agent has made its edits. */
export function welcomeAfterAgentEdit(markdown: string): string {
  return WELCOME_AGENT_EDIT.reduce((text, { was, now }) => text.replace(was, now), markdown);
}

/**
 * Put the first documents into `vaultId`, owned by `userId`.
 *
 * Called when an account gets its FIRST vault: the one moment it has somewhere
 * for a document to live, and is looking at an empty folder. Not on sign-in
 * (there is no vault yet) and not for a second vault (they have seen it).
 */
export async function seedWelcomeDoc(userId: string, vaultId: string): Promise<void> {
  // Their first version is Markbase's, not the new account's, whose idle
  // ticker would otherwise claim the text.
  const made = { owner_id: userId, by: markbase(userId), vault_id: vaultId };
  const faq = await createDocument({ ...made, title: TOUR_FAQ_TITLE, content: FAQ_MARKDOWN, path: FAQ_PATH });
  const doc = await createDocument({ ...made, title: TOUR_DOC_PATH.replace(/\.md$/, ""), content: WELCOME_MARKDOWN, path: TOUR_DOC_PATH });
  // Then the agent's edits, as a second version in its name: tracking is on for
  // a new document, so they show as revisions to accept or reject.
  await editDocCrdt(doc.id, doc.content, { actor: markbaseClaude(userId) }, (y) => setMarkdown(y, welcomeAfterAgentEdit(getMarkdown(y))));
  await createComment({
    doc,
    quotedText: COMMENTED,
    body: "Is this the final invite page? If so, I can link it here.",
    author: markbaseClaude(userId),
  });
  await openConflictBetween(vaultId, {
    id: "first-documents",
    reason: "They give different dates for the beta invites.",
    sides: [
      { docId: doc.id, quote: CONFLICT.here, correction: CONFLICT.there },
      { docId: faq.id, quote: CONFLICT.there, correction: CONFLICT.here },
    ],
  });
}
