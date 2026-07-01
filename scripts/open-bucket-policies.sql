-- Run this once in the Supabase Dashboard → SQL Editor.
-- Allows any authenticated user to read/write objects in the avatars and
-- chat-avatars buckets (the two buckets uploaded to directly from the
-- browser). The other buckets go through the backend's service-role
-- client, which already bypasses RLS.

drop policy if exists "avatars_all_authenticated" on storage.objects;
create policy "avatars_all_authenticated"
  on storage.objects for all
  to authenticated
  using (bucket_id = 'avatars')
  with check (bucket_id = 'avatars');

drop policy if exists "chat-avatars_all_authenticated" on storage.objects;
create policy "chat-avatars_all_authenticated"
  on storage.objects for all
  to authenticated
  using (bucket_id = 'chat-avatars')
  with check (bucket_id = 'chat-avatars');
