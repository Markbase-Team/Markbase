<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# One definition for every shared question

Some questions are asked all over the codebase: "is this the desktop app?",
"who is calling?", "how do I reach the API?". Each has exactly one function, in
`packages/shared` (or `packages/platform` when it needs a runtime), and every
caller imports it. Never re-derive one locally, even as a one-liner — the local
copy drifts, and the bug it causes shows up somewhere else.

| Question | Use | Not |
|---|---|---|
| Is this a page the desktop app renders? | `isDesktopApp()` — `@markbase/shared/host` | `/Electron\//.test(navigator.userAgent)`, reading `window.markbase` |
| Is this web page / request inside the desktop app's window? | `isDesktopUserAgent(ua)` — `@markbase/shared/host` | matching the user agent yourself |
| Is this a phone (not a narrow window)? | `usePhone()` — `@markbase/ui/use-phone`; from a user agent `isPhoneUserAgent(ua)` — `@markbase/shared/host` | matching `iPhone` / `Android` yourself, or `useIsMobile()` (that is the window's width) |
| Can this host do X (pick a folder, run an agent)? | the port: `useDocsPorts().vaults !== null` | "is it the desktop?" |
| Who is the caller (route handler)? | `callerFromHeaders(req.headers)` — `@markbase/shared/auth` | `req.headers.get("x-markbase-…")` |
| Call the API from UI | `api` — `@markbase/shared/api-client` | bare `fetch("/api/…")` |
| Did the API refuse the credential (sign in again)? | `isCredentialRefused(e)` — `@markbase/shared/api-client` (an `ApiError` carries the status) | matching `401` or "unauthorized" in the message |
| Record a funnel event | the funnel's `track(name, source)` (`defineFunnelEvents`) | posting to `/api/v1/funnel-events` by hand |
| Report an event to Google Analytics | a sign-up or an agent connected, from the server: `reportSignUp` / `reportAgentConnect` with `gaVisitor(cookies, userId)` — `@markbase/server/analytics/ga`; something only the page sees (a download): `gaEvent` / `reportMacDownload` — `@markbase/shared/analytics/ga`; the property id: `GA_MEASUREMENT_ID` | calling `window.gtag` yourself, posting to the Measurement Protocol by hand, reporting a sign-up from the page |
| Which partner sent this account, and what it gets (Hirey's 5,000 requests) | `usePartner()` — `@markbase/ui/partner`; on the server `partnerFor(userId)` — `@markbase/server/partners`; a link's partner: `partnerOfUtm(utm_source)` — `@markbase/shared/partners` | reading `partner_signups`, fetching `/api/v1/me/partner` yourself, matching `utm_source` to a name yourself |
| Link to the Mac download | `MAC_DOWNLOAD_URL` — `@markbase/shared/downloads`; from the public website `DOWNLOAD_PAGE`, which starts it and shows the community links | a hard-coded GitHub URL |
| Where does a document open (a path, a full link, the id back from a path)? | `documentPath`, `documentUrl`, `documentIdFromPath` — `@markbase/shared/document-url`; on a document an endpoint returns, `url: docLink(req, userId, doc, team)`, with `team` when they have it from their team's vault (`auth.team`, `teamDocs`), (`doc-link.ts` in `packages/features/docs/src/handlers`) | `/dashboard/documents/${id}` by hand, or returning a document to an agent without its `url` |
| What is this instance's own address, on the server? | `instanceUrlOf(req.headers)` — `@markbase/server/instance-url` (`instanceUrl()` in a page of `apps/web`) | reading `APP_URL` or the `host` header yourself |
| Which agents has this account connected? | `useConnectedAgents()` — `@markbase/ui/agents`; on the server `connectedAgents(ownerId)` — `@markbase/server/api-keys`; which agent a key is: `agentOfKey` — `@markbase/shared/connect-links` | fetching `/api/v1/me/agents` yourself, matching key names or providers yourself |
| Is this feature flag on for them? | `useFlag(name)` — `@markbase/ui/flags`; on the server `flagsFor(userId)` — `@markbase/server/flags`; a rail entry names `"flag"` in its manifest | reading `feature_flags`, fetching `/api/v1/me/flags` yourself |
| Shut ticket workers down from the server (one account, or everyone) | the `worker-stopped` flag in `feature_flags`: `POST /worker/claim` answers `WORKER_STOPPED_STATUS`, and a worker reads it as `WorkerApiError.stopped` — `@markbase/shared/worker-api` | revoking the key (a refused worker exits, and its service restarts it every few seconds), matching `410` yourself |
| Answer an error the handler did not plan for (the catch at the end) | `answerFailure(where, err, { kind })` — `@markbase/shared/failure`: the shared sentence and a code to the caller, the detail to the log | `Response.json({ error: err.message }, { status: 500 })`, or letting it throw |
| Is this database error the database being behind the build (a migration not applied)? | `schemaGap(error)` — `@markbase/shared/schema-behind` (`answerFailure` already tells both readers) | matching `42P01`, `23502` or "does not exist" yourself |
| Tell the error tracker about a failure | nothing: `answerFailure` and `logFailure` already do, through the reporter `apps/web/src/instrumentation.ts` sets from `SENTRY_DSN` (`setFailureReporter`) | posting to Sentry, or reading `SENTRY_DSN`, anywhere else |
| Is this JSON value an object? | `isJsonObject(v)` — `@markbase/shared/json` | a local `isRecord` / `isObject` |
| Check a secret a caller presents (invite code, webhook secret, signature) | `secretsMatch(given, expected)` — `@markbase/server/secrets` | `timingSafeEqual` by hand |
| An empty document as JSON (the editor's first frame) | `emptyDocJson()` — `@markbase/shared/docs` | `emptyDoc().toJSON()`, which a server page cannot pass to a client component |
| The lines of a text | `linesOf(text)` — `@markbase/shared/docs` | `split("\n")` with a trailing-newline fixup |
| Name an agent as its owner's ("Jessie's Claude") | `agentLabel(owner, provider)` — `@markbase/shared/attribution` | building the string; `agentName` (`@markbase/shared/docs`) is the tool's name alone |
| A document's front-matter fields (`covers`, `status`, …) | `readCoreFields(properties)` — `@markbase/shared/docs` | parsing `covers` yourself |
| Ask the server about a document from UI (status, timeline, analytics) | `useDocAnswer(docId, what)` — `@markbase/docs/ui` | a hook with its own fetch-on-change |
| Does this open document hold everything saved (before recording a version of it, or after a lost connection)? | `session.catchUp()` on its `SyncSession` (`packages/shared/src/docs/transport.ts`; in the editor, the pool entry's `session`): false means it may be behind | trusting that the live channel delivered every edit |
| A document's revisions (track changes: what is not accepted yet, who made it), and accepting or rejecting them | always for someone, since what they typed is none to them: `revisionsOf(doc, viewer)`, `acceptRevisions`, `rejectRevisions`, `acceptedMarkdown`, and for an edit a person has already decided on `applyAcceptedEdit` — `@markbase/shared/docs`; who the viewer is `personOf(actor)`, and an endpoint's answer `revisionsAnswer` — `@markbase/docs/server` | diffing against the last person's version, or splicing the markdown yourself |
| Whose is text no version has recorded yet, and recording it under its writers' names | `unrecordedEdits(doc)`, `recordEdits(doc, edits)` — `@markbase/shared/docs` (typists.ts); an editor names its typist through `VersionTracker` | `checkpoint` with the name of whoever is writing next, which credits them with it |
| The words of one changed line (a block or list item, with what is nested in it), and where an offset in them sits in the editor | `unitText(node)`, `unitWords(node)` — `@markbase/shared/docs` | joining a node's text nodes yourself: nested lines run together, and offsets stop matching |
| Which tools a vault takes webhooks from (GitHub, Grafana OnCall) | `WEBHOOK_SOURCES`, `isWebhookSource(v)` — `@markbase/shared/docs` | a list of source names of your own |
| A button that copies a value (a URL, a secret, a command) | `CopyButton` — `@markbase/ui/copy-button` (`iconOnly` beside a value) | a copy icon wired up by hand |
| Copy text as part of another action (publish, create a link) | `copyText(text, { copied, failed })` — `@markbase/ui/clipboard` | `navigator.clipboard.writeText` |
| Send a file into a vault (the editor, the sync daemon) | `uploadAssetFile(ports, file)` — `@markbase/shared/docs`: through the API when small, straight to storage above `DIRECT_UPLOAD_BYTES` (the host refuses a bigger request body), refused with a sentence above `MAX_ASSET_BYTES` | posting to `/api/v1/assets` yourself |
| Show a document's images (`![x](assets/x.png)` as a picture), on any surface, to any reader | the one route: `docAssetsPath(docId)` lists them with URLs (the editor's `useVaultMedia` lens), `docAssetHref` / `linkDocImages` for an `<img>` that cannot call the API (a published page) — `@markbase/shared/docs`; on the server `docAssets` / `docAssetFor` — `@markbase/docs/server` | listing the vault's assets to find them, signing a storage URL, a route of your own per surface |
| May this reader see an image the document names (or only its owner)? | `shownTo(account, doc)`, handed to `docAssets` (for someone in a team's vault `docAssetsForTeam`, `vault-team-images.ts`); a save says whose it is: `saveCrdtSnapshot(docId, state, { account, images })` — `packages/features/docs/src/server/doc-images.ts` | trusting that an image named in the text is one its owner chose to show, reading or writing `shown_images` yourself |
| Which file does Obsidian's `![[diagram.png]]` name, and is it a picture? | `embedResolver(files)` / `resolveEmbed` — `@markbase/shared/asset-refs` (attachment folder, beside the note, vault root, then by name); `imageRefs` (its `embed`) and `isEmbedTarget` — `@markbase/shared/docs`; markdown-it reads it through `wikiEmbedPlugin` | matching `![[` yourself, or resolving a bare name against one folder |
| Read a document's old versions on the server (a version's text, a diff, the timeline) | `readDocWithArchive(docId, seed, fn, need)` with `need` from `archiveRanges` (each version from its keyframe, the timeline's newest `TIMELINE_VERSIONS`), or for one version `withVersion(docId, index, run)` — `@markbase/docs/server`, with `versionText` / `stepsBetween` / `versionsSince` — `@markbase/shared/docs`; the timeline's answer is `timelineAnswer` / `olderTimelineEvents` | `readDocCrdt` with `versionContent` / `listVersions`, which see only the versions the CRDT still holds; reading every archived row |
| Answer from a document's whole history (status, line credit, who made it, the timeline's change count) | the running totals the CRDT keeps of its archived versions: `lastMeaningfulChangeOf`, `lineCredit`, `firstVersionOf`, `changesThrough` — `@markbase/shared/docs` (history-totals.ts) | walking every version, or reading the archive for it |
| Is this text a citation (`[title](doc): "quote"`), and what does it quote? | `citationQuotesAt(textAfterLink)`, `isCitationTarget(href)` — `@markbase/shared/docs/citations` (the editor's `CitationChip` and the published page both use it) | a regex of your own for links followed by quotes |
| Is this image target a video, and how is a document's video drawn (editor or published page)? | `isVideoTarget(target)` (in the editor `registry.isVideo(src)`, on a page `isVideoSrc(src)`) and `videoPlayerAttrs({ src, alt, title })` — `@markbase/shared/docs` | a list of video extensions of your own, a `<video>` with its own `controls`/`preload` choices |
| Write what the dream found to a vault | its own pages: `saveDreamPage(vaultId, page)`, `deleteDreamPage(vaultId, pageId)`; a passage of a person's document, as a change they can reject: `editAsDream(vaultId, docId, { quote, insert })` — `@markbase/docs/server` | setting or reading `is_dream` / `dream_page_id` yourself, writing a dream result with `editDocCrdt` or `createDocument` |
| Teach Markbase a piece of markdown CommonMark lacks (footnotes, `<br>` in a table, bold beside Chinese punctuation) | `markbaseRules` (`packages/shared/src/docs/markdown-rules.ts`): the editor and the published page both read it | a rule in `markdown.ts` or `html.ts` alone |
| Which bare addresses in a text are links (`https://…`, `www.…`, an email; not README.md) | `addressesIn(text)` — `@markbase/shared/docs/markdown-rules` | a URL regex of your own, or linkify-it with its defaults |
| Do two parsed documents read the same, however their markdown was typed? | `asSeen(node)` before comparing (`packages/shared/src/docs/inline-nesting.ts`) | comparing `node.toJSON()`, which also holds how each escape and line break was written |
| The brand's lime | `bg-primary` / `text-primary-foreground` (`--primary` in `@markbase/ui/theme.css`), `Button variant="accent"` for a panel's or page's one action | `bg-[#e5ff6e]`, `text-zinc-900` on the lime |
| The app's greys (bars, hover, lines, small text) | the theme's: `bg-sidebar` and `bg-sidebar-accent` for the bars and what is hovered in them, `bg-muted`, `border`, `text-muted-foreground` on the page (`@markbase/ui/theme.css`) | `bg-zinc-100`, `text-slate-600`, a grey hex |
| May the dream read this document (is it in the vault's Knowledge), and making it private or not | `inKnowledge(path, kind)` and `isPrivate(path, kind)`, with the vault's `kind`: in a personal vault Knowledge is everything but the root Private folder and the dream's own, in a team's it is the Knowledge folder alone; `intoPrivate(path, kind)`, `intoKnowledge(path, kind)`, `inPrivate(path)` for the folder itself, `KNOWLEDGE`, `PRIVATE_FOLDER`, and for the dream's own folder `inDreamFolder(path)` — `@markbase/shared/docs`. A second tab has no path of its own: ask with its document's (`placesInDatabase` in `dream-files.ts`). Does the vault have a dream at all, from UI: `useHasDream(vaultId)` (`use-has-dream.ts` in `packages/features/docs/src/ui`) | matching `"Private/"` yourself, a column that says it again (`dream_excluded` is unused and goes in a later migration), calling this "publishing" (that is the public web page) |
| Is this person in this vault, and as what (its owner, a member of the team)? Is the vault one person's or a team's? | `vaultIn(id, userId)` in a handler (`handlers/vaults.ts`; `ownVault` when only the owner may), `roleInVault(vault, userId)` / `isInVault(vaultId, userId)` — `@markbase/docs/server`; from UI `useVaultKind(vaultId)` (`use-vault-kind.ts` in `packages/features/docs/src/ui`) | comparing `owner_id` yourself, reading `docs.vault_members` |
| Who besides its author can open a document (shared by itself, or in their team's vault), and which documents can this person open? | `getDocAccess(docId, userId)`, `teamDocs(userId, docs)` — `@markbase/docs/server`; in SQL `docs.doc_access` and `docs.visible_documents(person, vault)` | reading `docs.members` to decide access (it holds only what was shared by itself), listing a vault's documents without asking for whom |
| Which images of a vault can this person see, and where are an image's bytes? | `assetsForPerson(vault, userId)` (`vault-team-images.ts`); `objectOf(asset)`, `signAssetUrl(asset)` (`assets.ts`: a person who left a team keeps images stored under its vault) | `listAssets(vaultId)` as an answer to a person, building a storage key from `vault_id` |
| Run a vault's dream, or ask how it is going | `startDream(vault)`, `checkDream(vaultId)` (it saves a run that has ended); is there a Zeroth at all: `zerothConfigured()` — `@markbase/docs/server` | calling Zeroth, or reading `ZEROTH_URL` or `docs.dreams` yourself |
| A vault's past runs, what each changed, stopping one, and may this account start another | from UI and any client the calls in `handlers/dream-runs.ts` (`dreamRunsPath(vaultId, run?)`); on the server `runsOf(vaultId)`, `runOfVault(vaultId, run)`, `stopDream(vaultId, run)`, and `startDream`'s `refused` (the free run: `mayRun` in `dream-runs.ts`, lifted by the `unlimited-dreams` flag) — `@markbase/docs/server` | reading `docs.dream_runs`, counting runs yourself, calling `/vaults/:id/dream` (it goes in a later release) |
| Everything a dream found in a vault, and the pages it keeps | `findingsOf(vaultId)`, `livePages(vaultId)` — `@markbase/docs/server` | reading `docs.dream_findings`, listing documents with `is_dream` |
| What a run of the dream may read of a vault (what changed, a folder, a search, a file, its history) | the endpoints under `/api/v1/dream`, answered by `dream-source.ts` in `packages/features/docs/src/server` with the key of that run; what changed since the last run is `dream-changes.ts` | sending Zeroth a document, reading `docs.dream_changes` yourself |
| Find the documents of a vault closest to some words | `searchVault(vaultId, searchWords(text), page)` (`search-vault.ts` in `packages/features/docs/src/server`), and check that the caller may see each one | an `ilike` of your own, reading the vault to look through it |
| Which passages of a document another document contradicts, and saying which stands | `useConflicts(docId, enabled)` (`use-conflicts.ts` in `packages/features/docs/src/ui`), drawn by `DocConflicts`; on the server `conflictsOf(docId)`, `settleConflict(...)` — `@markbase/docs/server`, and check that the caller can open the other document too | reading `docs.dream_findings`, showing a conflict as a comment |
| What does markdown typed into the editor become (`**bold**`, `[link](url)`, `- [ ] `)? | `typedMarkdown(line)` and the rules beside it (`typed-markdown.ts` in `packages/features/docs/src/ui`), which ask the document's own parser through `inlineTokens(line)` — `@markbase/shared/docs`; each shortcut is a case in `markdown-shortcuts.test.tsx` | a TipTap input rule with a pattern of its own, which formats what the saved file does not |
| Find a passage of markdown in the open editor | `quoteRangeIn(doc, quoteAsRead(markdown))` — `@markbase/shared/docs` | stripping the markdown yourself |
| Keep the caret where it is when the editor's content is replaced | `caretText(doc)`, `posToCaretOffset`, `caretOffsetToPos` with `mapSelectionThroughEdit` — `@markbase/shared/docs` | offsets into `docText`, which leaves out images and empty blocks |
| What was copied from the editor, as markdown | `copiedMarkdown(slice)` (`copied-markdown.ts` in `packages/features/docs/src/ui`) | putting the editor's nodes in a document of `docSchema`: the editor's schema is its own, and it throws |
| Is this image's address a signed URL to a vault's file, which a document must not keep? | `isSignedAssetUrl(src)` — `@markbase/shared/docs`; content pasted with such images goes through `pasteWithForeign` (`foreign-images.ts` in `packages/features/docs/src/ui`) | matching the storage URL yourself, saving the URL |
| What is in a vault's trash, and taking a document out of it | `trashOf(vaultId, userId)` (a team's vault shows each person their own), `restoreFromTrash(docId, ownerId)` — `@markbase/docs/server`; the window is `TrashDialog` (`trash-dialog.tsx` in `packages/features/docs/src/ui`) | clearing `deleted_at` yourself |
| Point a person at a control of the page (a tour, "click this next") | `TourPointer` — `@markbase/ui/tour-pointer`; the steps of the first-document tour are `TOUR_STEPS` (`onboarding-tour.tsx` in `packages/features/docs/src/ui`), and the words both it and the server need are in `packages/shared/src/docs/tour.ts` | a coach mark or highlight ring of your own, the tour document's title or lines typed again |
| Ask a person to connect an agent (the connect step), from UI | `requestConnect()` — `onboarding-flow.tsx` in `packages/features/docs/src/ui` | a second connect dialog in the documents surface |
| Is Claude signed in on this Mac, and signing in to it, from UI | `useClaudeSignedIn(agent)`, `ClaudeSignInDialog` (inside the connect step, `ClaudeSignIn`) — `claude-sign-in.tsx` in `packages/features/docs/src/ui` | a sign-in window or form of your own |
| A document's comments, on the server | `listComments(doc)`, `createComment({ doc, ... })`, `setCommentResolved(doc, id, resolved, by)` — `@markbase/docs/server`: they are in the document's CRDT, where the panel shows them | reading or writing the table `docs.comments` (it holds only what the API wrote before 2026-12-24) |
| Change a document's text on the server | `editDocCrdt(docId, seed, { actor }, fn)` — `@markbase/docs/server`: edits of one document that arrive together share a save (`in-turn.ts`), so `fn` may run more than once and must change nothing but the Y.Doc | loading a snapshot, changing it and calling `saveCrdtSnapshot` yourself, a side effect in `fn` |
| Work that many readers of one open document would repeat | `oncePerDoc(work)` with `readDocCrdt` — `@markbase/docs/server` | deriving it again for each request |
| Who is writing in this document right now, and what they just did | `movesAfter(doc, index)`, `liveView(moves, text, now)` — `@markbase/shared/docs` (live-writers.ts); in the editor `useLiveWriters(docId, enabled)` | reading `last_seen` of a session |
| What is an agent doing on this page before it has changed anything (reading, thinking, writing), and showing it | `showAgent(docId, auth, doing, { quote })` — `@markbase/docs/server` tells whoever has the page open (only of an agent that can edit); in the editor `useAgentsHere(docId, enabled)`, drawn by `DocAgents` (`doc-agents.ts`). It says only what was seen or what the agent reported (`docs_showWork`), and is stored nowhere: `packages/shared/src/docs/agent-activity.ts` | a guess from the time of its last edit, a table or a channel of your own |
| A small panel opened from a button | `Popover` — `@markbase/ui/popover` | an absolutely positioned box |
| A person's circle beside their name | `Avatar` — `@markbase/ui/avatar` | a round span with an initial |
| Where does an invite to a vault open? | `vaultInvitePath(token)`, `inviteUrl(...)` — `@markbase/shared/document-url` | building `/v/…` by hand |

Before writing a helper, search for one (`git grep`) and add a row here when
you create a new shared one. A rule only holds if a test checks it:
`packages/shared/test/package-boundary.test.ts` fails the build on a local
desktop check, a `next/*` import or a `window.markbase` read in a package — add
a check there when you add a row that can be broken.

# Expand and contract: drop one release after the last reader

A column or table is dropped one release after the last code that used it is
deployed, never in the same PR. The PR that stops reading and writing it
ships first; the migration that drops it comes in a later PR, once that code
is in production. The other direction is the same: a column the new code
needs is added nullable or with a default, in a PR before the one that writes
it, and `set not null` waits until every row has a value and the old code is
gone.

Why: the code and the schema do not move together. `migrate.yml` applies the
migrations before Vercel promotes the code, but the build serving production
in the minute between is the old one, a rollback brings old code back against
the new schema, and a self-hosted instance runs `db push` whenever it pulls.
With one release between the two, either order is safe. On 2026-11-30
https://github.com/Markbase-Team/Markbase/pull/113 dropped `doc_json`, a NOT
NULL column, from the insert and from the schema in one PR; the code
deployed, the migration did not run, and every document create failed for
nine hours (https://github.com/Markbase-Team/Markbase/pull/114 has the
account). A migration that drops, retypes, truncates or adds `not null` gets
its tables dumped by `migrate.yml` before it runs
(`scripts/destructive-migrations.mjs` is the definition), and its PR says
which release removed the last reader.
