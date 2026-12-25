-- What the dream needs now that it reads a vault from Markbase.
--
-- Zeroth no longer keeps a copy of a vault: a run reads the documents and the
-- dream's pages over a read-only API, with a key made for that run, and what
-- it has to remember for the next one is kept here. So a dream has no project
-- in Zeroth, and no document's text is kept a second time
-- (docs.dream_texts goes in a later migration, once no code reads it).
--
-- Adds only, and lets project_id be null: the code that is live goes on
-- working. No code reads or writes the new columns yet.

alter table docs.dreams
  alter column project_id drop not null,
  -- What the last run gave to remember: a fingerprint of each document it
  -- read, where each page is, which pairs were compared, and the passages in
  -- them that disagree. Sent back with the next run.
  add column memory jsonb,
  -- The key the run in progress reads the vault with. Null when none is.
  add column read_key text;

comment on column docs.dreams.memory is 'What the dream remembers between runs. Quotes the passages that disagree, so a document made private is taken out of it.';
comment on column docs.dreams.read_key is 'Reads this vault, and nothing else, until the run ends.';

-- The whole anchor of every passage a finding is about, as Zeroth gave them:
-- the words, a little of what is around them and the line. Null for a finding
-- saved before this, which has only the quotes in its other columns.
alter table docs.dream_findings
  add column targets jsonb,
  add column evidence jsonb;
