-- Which images a document shows to people other than its owner.
--
-- A document shows an image of its vault by naming it, and anyone who may edit
-- the document can type a name. So a name another person adds must not open the
-- owner's image. This holds the names that count, once somebody else has
-- changed which images a document shows; null (every row, today) means all the
-- images in its text. packages/features/docs/src/server/doc-images.ts keeps it.

alter table docs.documents add column shown_images text[];

-- Add names to a document's list, starting it from `base` when it has none.
-- One statement, so two saves at once both count.
create function docs.show_images(doc uuid, base text[], added text[])
returns void
language sql
set search_path = ''
as $$
  update docs.documents d
  set shown_images = array(select distinct unnest(coalesce(d.shown_images, show_images.base) || show_images.added))
  where d.id = show_images.doc;
$$;

revoke all on function docs.show_images(uuid, text[], text[]) from public, anon, authenticated;
grant execute on function docs.show_images(uuid, text[], text[]) to service_role;
