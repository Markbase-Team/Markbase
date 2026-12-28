// The document a new account's tour happens in, and the lines of it the tour
// points at. The server writes it (packages/features/docs/src/server/welcome.ts)
// and the tour finds its way round it (ui/onboarding-tour.tsx), so the words
// both rely on are here.

/** Where the document lands in the account's first vault. */
export const TOUR_DOC_PATH = "What you can do with Markbase.md";

/** The document it links to and disagrees with. */
export const TOUR_FAQ_TITLE = "Beta FAQ";

/** Where the documents an account arrives with are: Markbase wrote them, not the account. */
export const FIRST_DOC_PATHS: readonly string[] = [TOUR_DOC_PATH, `${TOUR_FAQ_TITLE}.md`];

/** Words that are in the line an agent added a link to, and in no other. */
export const TOUR_LINK_LINE = "Testers can find answers";

/** The same, for the line an agent brought up to date. */
export const TOUR_OUTDATED_LINE = "The beta has room for";
