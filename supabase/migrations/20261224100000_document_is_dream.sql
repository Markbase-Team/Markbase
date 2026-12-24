-- Which documents the dream wrote.
--
-- The dream reads a vault's documents and writes files of its own about them.
-- It may change only those files; anything it finds in a person's document is
-- a suggestion for a person. `is_dream` is what tells the two apart. It is a
-- column and not a front matter property because agents can edit front matter.
-- False by default, so a document nothing has marked is a person's and is
-- protected.
--
-- `dream_page_id` is the page in Zeroth that a dream file is a copy of. The
-- next run finds the file by it, so a page that is renamed keeps its file,
-- with its links, comments and history. A file that a person takes over as
-- their own has neither: the check below keeps a page id off their documents.
--
-- No code reads or writes these yet. The code that does ships after this.

alter table docs.documents
  add column is_dream boolean not null default false,
  add column dream_page_id text,
  add constraint documents_dream_page_is_dream check (dream_page_id is null or is_dream);

-- One file per page in a vault, a trashed one included: a page whose file a
-- person deleted must be found, so that it is not made again.
create unique index documents_dream_page on docs.documents (vault_id, dream_page_id)
  where dream_page_id is not null;
