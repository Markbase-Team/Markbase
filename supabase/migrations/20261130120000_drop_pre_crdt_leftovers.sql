-- Drop what the documents model left behind when the CRDT became the truth.
--
-- Before docs.doc_crdt, a document was its row: doc_json (the ProseMirror
-- document at head), base_doc (the document at version 0) and an op-log of
-- step batches in docs.steps, replayed from base_doc to rebuild history.
-- The CRDT replaced all three — text, versions and comment anchors live in
-- the Y.Doc — and the last code that wrote them (PUT /docs/:id/content,
-- for the old folder mirror) is gone. History has not read docs.steps since
-- the pivot. What remains on the row is `content`, the searchable markdown
-- copy every write path keeps current, and the seed for a document that has
-- no CRDT yet.
--
-- The rest never got a reader:
--   - docs.suggestions: the suggestion table from the first collab schema;
--     suggestions were never built on it.
--   - docs.projects: documents linked to ticket projects; nothing links them.
--   - docs.folders and documents.folder_id: the per-owner folder tree that
--     vaults and vault-relative document paths replaced.
--   - docs.onboarding_seeded: the welcome document's "already seeded" marker.
--     The welcome document is now seeded once, when an account creates its
--     first vault (seedWelcomeDoc), and nothing reads or writes the marker.
--
-- Irreversible: docs.steps holds the pre-CRDT edit log of documents written
-- before the pivot. No surface shows it; their text is in their CRDT and in
-- `content`.

alter table docs.documents
  drop column if exists doc_json,
  drop column if exists base_doc,
  drop column if exists folder_id;

drop table if exists docs.steps;
drop table if exists docs.suggestions;
drop table if exists docs.projects;
drop table if exists docs.folders;
drop table if exists docs.onboarding_seeded;
