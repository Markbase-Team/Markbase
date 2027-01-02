// Server data layer for @markbase/docs — Supabase-backed, scoped to the `docs`
// schema. Pure capability logic (auth.ts) is testable on its own; the rest wraps
// the tables. Imported by the web app's /api/v1/docs route handlers.

export {
  capabilityFor,
  atLeast,
  type Capability,
  type Actor,
  type SignedInActor,
  adoptedFileActor,
  fileWriterOf,
  type FileWriter,
} from "./auth";
export {
  createDocument,
  getDocument,
  listDocumentsForUser,
  listSharedDocumentsForUser,
  searchDocuments,
  renameDocument,
  setDocumentPath,
  pathFollowingTitle,
  mirrorDocContent,
  deleteDocument,
  restoreDocument,
  getTrashedDocument,
  deleteDocumentGroup,
  listTabs,
  createTab,
  reorderTabs,
  type DocumentRow,
  type DocumentListRow,
  type SharedDocumentListRow,
  type TabRow,
  type DocSearchHit,
} from "./documents";
export {
  listVaultsForUser,
  getVault,
  userOwnsVault,
  userCanSeeVault,
  roleInVault,
  isInVault,
  mayPlace,
  mayShareIn,
  listTeamVaultsOfOthers,
  type VaultRole,
  createVault,
  renameVault,
  deleteVault,
  ensureDefaultVault,
  convertFolderToVault,
  type VaultRow,
} from "./vaults";
export {
  acceptVaultInvite,
  describeVaultPeople,
  inviteAddress,
  inviteToVault,
  listVaultInvites,
  makePersonalVault,
  makeTeamVault,
  readVaultInvite,
  removeFromVault,
  setMemberAccess,
  withdrawVaultInvite,
  type SharedChoice,
  type VaultInvite,
  type VaultPerson,
} from "./vault-team";
export { mailInvite } from "./vault-invite-mail";
export { assetsForDocument, docAssetsForTeam, assetsForPerson } from "./vault-team-images";
export { playWelcomeEdit, seedWelcomeDoc } from "./welcome";
export { createVaultForAccount, ensureFirstVault, DEFAULT_VAULT_NAME } from "./first-vault";
export {
  getUserDisplay,
  getUserProfile,
  setUserDisplayName,
  markConnectModalSeen,
  markDreamIntroAnswered,
  resolveName,
  DISPLAY_NAME_MAX,
  type UserProfile,
  type NameMetadata,
} from "./users";
export {
  publishDocument,
  publishVersions,
  type PublishVersions,
  unpublishDocument,
  getPublishedDoc,
  getPublishedTabs,
  listPublishedDocs,
} from "./publish";
export { NotForReaders, publishedLinks, publishedTabText, unpublishedSources } from "./publish";
export { docAssets, docAssetFor, type DocAsset } from "./doc-assets";
export { shownTo } from "./doc-images";
export {
  getDocAccess,
  teamDocs,
  getMembership,
  listMembershipsForUser,
  setMemberPath,
  removeMember,
  grantMember,
  listMembers,
  type MemberRow,
  type Membership,
} from "./members";
export {
  createLink,
  listLinks,
  getLinkByToken,
  revokeLink,
  type LinkMode,
  type LinkRow,
} from "./links";
export {
  listComments,
  createComment,
  setCommentResolved,
  type CommentRow,
} from "./comments";
export type { DiffSegment } from "@markbase/shared/docs/diff";
export {
  listAssets,
  getAssetByPath,
  putAsset,
  startAssetUpload,
  finishAssetUpload,
  isUploadId,
  replaceAsset,
  signAssetUrl,
  downloadAsset,
  deleteAsset,
  orphanAssetObjects,
  sweepOrphanAssets,
  ORPHAN_GRACE_MS,
  hashBytes,
  objectKey,
  ASSET_URL_TTL_SECONDS,
  type AssetRow,
} from "./assets";
export { roomForDocument, roomForFile, withinDocumentSize } from "./free-limits";
export { ownerDisplayName, forgetOwnerName } from "./owner-name";

// Who is asking, as an author. Takes what the handler layer read off the
// request (`Credentials`) — never the request: resolveActor turns the caller
// the gate attached into an actor; the two requireDoc* guards turn that into a
// capability on one document, or admit a share-link guest where the gate
// attached nobody.
export type { Credentials, ResolvedActor, DocAuth } from "./docs-auth";
export {
  resolveActor,
  requireDocEndpoint,
  requireDocCapability,
} from "./docs-auth";
export type { EditResult, Writer } from "./doc-crdt";
export { oncePerDoc, readDocCrdt, readDocWithArchive, editDocCrdt, personOf, versionCredit, indexPropertiesQuietly } from "./doc-crdt";
export { archivingOn, readArchive, withVersion, writeArchive } from "./version-archive";
export { listedVersions, olderTimelineEvents, olderTimelineNeed, timelineAnswer, timelineNeed, versionsFrom, type TimelineAsk } from "./timeline";
export { hookProvider, lastReadBy, recordHookEvent, recordedDocReads } from "./doc-reads";
export { showAgent } from "./show-agent";
export { nudgeAfterWrite, nudgeKindsFor } from "./sync-nudges";
export {
  loadCrdtSnapshot,
  saveCrdtSnapshot,
  broadcastCrdt,
  listCrdtChanges,
  type CrdtSnapshot,
  type CrdtSaveResult,
  type CrdtChanges,
} from "./crdt-store";
export type { Revived } from "./revive-doc";
export { reviveForFile } from "./revive-doc";
export { dispatchMentions } from "./dispatch-mentions";
export { addConfirmation, listConfirmations, type ConfirmationRecord } from "./confirmations";
export { createWebhook, getWebhook, githubRepositoryOf, listWebhooks, touchWebhook, type WebhookRow } from "./webhooks";
export { WEBHOOK_ADAPTERS, WEBHOOK_SOURCES, isWebhookSource, prNumberOf, type IncomingEvent, type Parsed, type WebhookSource, type WebhookSourceAdapter } from "./webhook-sources";
export { addDocEvents, knownInVault, listDocEvents, type KnownInVault, type NewDocEvent } from "./doc-events";
export { linkEvent, type DocLink } from "./resolve-events";
export { indexDocProperties } from "./properties";
export { queryDocuments } from "./query-documents";
export { findSavedView, listSavedViews, saveView, type SavedView, type SavedViewEntry } from "./saved-views";
export { textAndChange } from "./doc-history";
export { asNoNews, deleteDreamPage, docDreamOf, filesToRead, hiddenFromTeam, editAsDream, isByDream, livePages, saveDreamPage, type DreamEdit, type DreamPage, type SavedDreamPage } from "./dream-files";
export { revisionsAnswer, unconfirmedOf, type RevisionsAnswer, type Unconfirmed } from "./revisions";
export { restoreFromTrash, trashOf } from "./trash";
export { checkDream, endDreamOf, isAutomatic, saveEndedDreams, saveOwnDream, setAutomatic, startDream, startOwnDream, stopDream, vaultOfReadKey, type StartRefused } from "./dream";
export { OwnRunError, readOwnRun } from "./own-run";
export { startDueDreams } from "./auto-dream";
export { writeIndex } from "./dream-index";
export { dreamTemplates, type DreamTemplate } from "./dream-templates";
export { forgetOldSearches, noteSearch, searchesOf, SEARCHES_KEPT_DAYS } from "./agent-searches";
export { ANSWER_LINES, ANSWERS_BETWEEN_DREAMS, saveAnswer, type SaveOutcome } from "./saved-answers";
export { allowanceOf, hasDream, runOfVault, runsOf, spendingOf, dreamsOnFor, type DreamRunRow } from "./dream-runs";
export { dreamSourceChanges, dreamSourceFiles, dreamSourceHistory, dreamSourcePages, dreamSourceUsed, isUuid, MOST_FOUND, readDreamSource, searchDreamSource } from "./dream-source";
export { conflictsOf, findingsOf, openConflict, replacementOf, settleConflict, type ConflictOf, type ConflictSide } from "./conflicts";
export { dreamPrice, markdreamConfigured } from "./markdream";
export { isTurfWar, turfWarDoc } from "./turf-war-page";
export { takeBackTurf, takeTurfSquare, turfBotMove, turfWarFor, writeTurfEntry, type TurfMove, type TurfWarState } from "./turf-war";
export { nameTurfOwner, TurfRefused, turfTeams } from "./turf-war-names";
export { askHostedAgent, hasHostedAgent, hostedAllowance, hostedTranscript, hostedWorkerOf, listHostedChats, noteHostedChatDoc, stopHostedAgent, type HostedStart } from "./hosted-agent";
export { hostedDoc, runHostedTool } from "./hosted-tools";
export { lookAfterCalled } from "./agent-hooks";
