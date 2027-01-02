// @markbase/shared/docs — the collaborative-doc engine. Framework-agnostic and
// headless: the shared ProseMirror schema, markdown <-> doc, the step transform
// core, and comment anchoring. Imported by the web app's editor (client) and the
// edit API / authority (server) so both sides agree on schema, steps, and
// markdown.

// The Supabase Realtime DocPubSub. It implements the interface transport.ts
// defines and is handed its client, so it names neither the browser's nor the
// server's.
export {
  SupabaseDocPubSub,
  docTopic,
  bytesToBase64,
  base64ToBytes,
} from "./crdt-supabase";
export { VAULT_ACCESS, isVaultAccess, type VaultAccess } from "./capability";
export {
  retryingDb,
  isTransientDbError,
  type DbError,
  type DbResult,
} from "./db-retry";
// The API-side transport every client uses for snapshots since stage 2, and
// the merge the server performs on each save.
export {
  ApiCrdtTransport,
  CrdtChangesFeed,
  bearerCrdtRequest,
  CRDT_POLL_MS,
  type CrdtRequest,
  type ApiCrdtTransportOptions,
} from "./crdt-api";
export { bytesEqual, mergeSnapshot, type MergedSnapshot } from "./crdt-merge";

export { docSchema } from "./schema";
export { docExtensions, Frontmatter, SelectAllShortcut } from "./extensions";
export {
  markdownToDoc,
  docToMarkdown,
  docJsonToMarkdown,
  emptyDoc,
  emptyDocJson,
  docJsonIsValid,
  inlineTokens,
  deriveTitle,
  isUntitled,
  leadingH1,
  titleAbove,
  retitleLeadingH1,
  splitFrontmatter,
  withFrontmatterOf,
} from "./markdown";
export { docFileSlug, combineTabMarkdown } from "./download";
export { docExcerpt, EXCERPT_LENGTH } from "./excerpt";
export {
  saveDocFile,
  uploadAssetFile,
  DIRECT_UPLOAD_BYTES,
  MAX_ASSET_BYTES,
  type AssetUpload,
  type AssetUploadPorts,
  type AssetUploadResult,
  type FileSave,
  type FileSaveResult,
} from "./asset-upload";
export { applySteps } from "./steps";
export { quoteAsRead, quoteRangeIn, resolveQuoteToRange, docText, caretText, posToCaretOffset, caretOffsetToPos } from "./anchors";
export { offsetForShownQuote, shownRangeIn } from "./shown-quote";
export { mapPositionThroughEdit, mapSelectionThroughEdit } from "./selection";
export {
  anchoredEditToSteps,
  applyAnchoredEdit,
  type AnchoredEdit,
  type AnchoredEditPath,
} from "./agent";
export { type LastRead } from "./read-place";
export { diffCounts, diffSegments, diffToRead, diffTokens, type DiffSegment } from "./diff";
export { changeLines, withConflicts, type ChangeLine, type ChangesAnswer, type DocChangeLines } from "./change-lines";
export {
  DOC_ENDPOINTS,
  ACCOUNT_ENDPOINTS,
  ALL_ENDPOINTS,
  AGENT_ENDPOINTS,
  docEndpoint,
  type DocEndpoint,
  type HttpMethod,
  type EndpointScope,
  type EndpointParam,
  type ParamType,
} from "./endpoints";
export { renderEndpointsDoc } from "./skill-doc";
export {
  AGENT_TOOLS_PATH,
  agentTools,
  parseAgentTools,
  toolInputSchema,
  type AgentTool,
  type ToolInputSchema,
} from "./agent-tools";
export type { Author, Anchor, DocJSON, StepJSON, JSONValue } from "./types";
export { accountOf } from "./types";
export * from "./mentions";
export {
  createDoc,
  getMarkdown,
  setMarkdown,
  observeMarkdown,
  applyFastDiff,
  derivedDoc,
  encodeUpdate,
  applyUpdate,
  threeWayMerge,
  type Origin,
  type MergeResult,
} from "./crdt";
export {
  VaultDoc,
  VaultFolder,
  type FlushResult,
  type ApplyResult,
  type VaultFs,
} from "./vault";
export { createAnchor, resolveAnchor, isOrphaned, type CrdtAnchor } from "./anchor";
export { createUndoManager } from "./undo";
export {
  snapshot,
  restore,
  stateVector,
  diffSince,
  mergeUpdates,
  applyRemote,
} from "./sync";
export { SyncSession, type DocStore, type DocPubSub } from "./transport";
export {
  VaultSync,
  type AgentCredit,
  type VaultSyncFs,
  type VaultBaseStore,
  type VaultSyncOpenOptions,
} from "./vault-sync";
export { EditorBinding, EDITOR_ORIGIN, type EditorBridge } from "./editor-binding";
export { VersionTracker } from "./version-tracker";
export { noteTypist, recordEdits, unrecordedEdits, type UnrecordedEdit } from "./typists";
export { openEditorDoc, type OpenedDoc } from "./editor-doc";
export {
  addComment,
  addReply,
  listCommentThreads,
  resolveComment,
  deleteComment,
  commentRanges,
  offsetForQuote,
  commentHighlightRanges,
  watchComments,
  type CommentView,
} from "./doc-comments";
export {
  appendVersion,
  ownHistory,
  checkpoint,
  listVersions,
  versionContent,
  versionCount,
  versionDiff,
  shouldCheckpoint,
  restoreVersionContent,
  restoreVersion,
  KEYFRAME_EVERY,
  agentName,
  versionCreditText,
  versionContents,
  archivedCount,
  keyframeOf,
  ArchivedVersionError,
  type VersionMeta,
  type VersionCredit,
  type VersionEntry,
} from "./versions";
export {
  archiveOldVersions,
  archiveRanges,
  mergeRanges,
  stepsBetween,
  versionText,
  versionsSince,
  timelineVersion,
  timelineWindow,
  KEEP_VERSIONS,
  ARCHIVE_AT,
  KEEP_AT_MOST,
  TIMELINE_VERSIONS,
  type ArchivedVersion,
  type ArchivePolicy,
  type ArchiveRange,
} from "./version-archive";
export {
  changesThrough,
  currentTotals,
  heldSteps,
  historyTotals,
  firstVersionOf,
  lastMeaningfulChangeOf,
  type CreditRun,
  type HistoryTotals,
  type VersionStep,
} from "./history-totals";
export {
  AgentsHere,
  agentActivity,
  DRAFT_LIMIT,
  QUOTE_LIMIT,
  type AgentActivity,
  type AgentDoing,
  type AgentHere,
} from "./agent-activity";
export {
  editsAfter,
  LIVE_FOR_MS,
  liveView,
  movesAfter,
  teamOf,
  teamsIn,
  teamsWithLines,
  type LiveTeam,
  type LiveView,
  type LiveWriter,
  type Move,
  type WholeEdit,
} from "./live-writers";
export * from "./turf-war";
export * from "./hosted-agent";
export {
  addAgentReads,
  mergeAgentReads,
  listAgentReads,
  watchAgentReads,
  lineCredit,
  writerText,
  readerText,
  docAnalytics,
  type DocAnalyticsReport,
  type AgentReadReport,
  type WriterShareReport,
  type CreditedRangeReport,
  type AgentReadTally,
  type LineWriter,
  type CreditedRange,
  type WriterShare,
  type LineCredit,
} from "./analytics";
export {
  imageRefs,
  rewriteImageRefs,
  isExternalRef,
  docAssetsPath,
  docAssetHref,
  linkDocImages,
  isVideoTarget,
  isImageTarget,
  isEmbedTarget,
  embedSize,
  videoPlayerAttrs,
  type VideoPlayerAttr,
  isVideoSrc,
  docAssetTargetOf,
  isMediaFileType,
  assetPathFor,
  MediaRegistry,
  isSignedAssetUrl,
  selectOrphans,
  type ImageRef,
  type StoredObject,
  type AssetLink,
  type MarkdownLens,
} from "./media";
export { chooseRevival, type RevivalCandidate, type Revival } from "./revive";
export { pinnedText, pinnedVersion, pinVersion, pinText, publishedMarkdown, behindPublished } from "./publish-pin";
export { acceptedTexts, mapAccepted, readReview, readReviewNote, writeReviewNote, type ReviewState } from "./review-state";
export {
  pendingRevisions,
  acceptRevisions,
  applyAcceptedEdit,
  rejectRevisions,
  setTracking,
  ensureReview,
  revisionsOf,
  acceptedMarkdown,
  RevisionError,
  textFingerprint,
  type Revision,
  type RevisionKind,
  type PendingRevisions,
} from "./revisions";
export {
  CORE_FIELDS,
  DOC_STATUSES,
  AUDIENCES,
  docStatus,
  asMeaningfulChange,
  readCoreFields,
  lastMeaningfulChange,
  meaningOf,
  trustOf,
  timestampMs,
  type CoreField,
  type CoreFields,
  type DocStatus,
  type Audience,
  type ActorRef,
  type Confirmation,
  type FieldWarning,
  type Trust,
  type DocStatusReport,
  type VersionText,
  type VersionWriter,
  type MeaningfulChange,
} from "./doc-status";
export { withFrontmatterField } from "./frontmatter-edit";
export {
  timelineOf,
  eventsOfVersions,
  eventLine,
  githubUrlOf,
  isCard,
  isWebhookSource,
  WEBHOOK_SOURCES,
  type NewWebhookSecret,
  type VaultKnown,
  type WebhookConnection,
  type WebhookSource,
  changedBlocks,
  forEachChangeUnit,
  type ChangeUnit,
  mentionOf,
  stepOf,
  durationText,
  versionActor,
  confirmationActor,
  type DocEvent,
  type DocEventKind,
  type DocEventSource,
  type DocEventFields,
  type EventActor,
  type EventLine,
  type LinkReason,
  type StoredDocEvent,
  type Timeline,
  type TimelineConfirmation,
  type TimelineInput,
  type TimelineVersion,
} from "./doc-events";
export {
  inlineChanges,
  lineHistory,
  baselineOf,
  changesFor,
  nameFor,
  changeAuthors,
  unitText,
  unitWords,
  type ChangeTouch,
  type ChangesFrom,
  type InlineChanges,
  type InlineChangesMode,
  type RemovedRun,
  type TextRun,
  type TimelineWithChanges,
  type UnitChange,
  type UnitChangeKind,
  type VersionWriterAt,
} from "./inline-changes";
export {
  VIEW_NAME_RE,
  dayIn,
  dayOf,
  fieldValue,
  globToRegExp,
  matches,
  parseViewSpec,
  pathsMatch,
  requiredProperties,
  resolveValue,
  resolveValues,
  runView,
  viewFromYaml,
  viewPath,
  viewToYaml,
  type Condition,
  type Op,
  type Scalar,
  type ViewContext,
  type ViewDoc,
  type ViewResult,
  type ViewRow,
  type ViewSpec,
} from "./views";
export type { TrashedDoc, VaultTrash } from "./trash";
export { DREAM_CREDIT_DAYS } from "./dream";
export type { ConflictChoice, DocConflict, DocConflicts, DocDream, DocOutOfDate, DreamFinding, DreamPageStatus, DreamPageSummary, DreamPassage, DreamRunDetail, DreamCredit, DreamMonth, DreamRuns, DreamRunStatus, DreamRunSummary, DreamSpending, DreamStatus, VaultDream } from "./dream";
export { keepRejected, noteRejected, rejectedOn, sourcesOfChange, withoutRejected, type RejectedChange } from "./rejected";
export { filledFolder, filledPath, filledWithout, isFilledIn, READY_MADE, saysNothingFound, TEMPLATE_FOLDER, type ReadyMade } from "./templates";
export { DREAM_FOLDER, inDreamFolder, inKnowledge, inPrivate, intoKnowledge, intoPrivate, isPrivate, isTemplate, KNOWLEDGE, knowledgeOnceVault, PRIVATE_FOLDER, INDEX_NAME, INDEX_PATH, type VaultKind } from "./knowledge";
export { FIRST_DOC_PATHS, TOUR_DOC_PATH, TOUR_FAQ_TITLE, TOUR_LINK_LINE, TOUR_OUTDATED_LINE } from "./tour";
export { fileDocument, fileKindNamed, fileOf, textFollowsFile, withFileText, type FileKind, type KeptFile } from "./office-file";
