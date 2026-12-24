-- The ticket-images and reader-pdfs buckets: uploads need a signed-in session,
-- and the public roles have no SELECT on storage.objects.
--
-- Both buckets are public, so a file opens by its URL without any policy
-- (getPublicUrl, which is how the board and the reader show them). SELECT on
-- storage.objects only adds listing a bucket, which nothing in the code does.
-- Uploads come from packages/shared/src/upload.ts with the browser's session.
drop policy if exists "ticket-images read" on storage.objects;
drop policy if exists "reader-pdfs read" on storage.objects;

drop policy if exists "ticket-images upload" on storage.objects;
create policy "ticket-images upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'ticket-images');

drop policy if exists "reader-pdfs upload" on storage.objects;
create policy "reader-pdfs upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'reader-pdfs');
