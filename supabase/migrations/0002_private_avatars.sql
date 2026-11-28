-- Make the avatars Storage bucket private so friend photos require owner-scoped signed URLs.

update storage.buckets
set public = false
where id = 'avatars';

drop policy if exists "Avatar images are publicly readable" on storage.objects;
drop policy if exists "Users can list avatars in their own folder" on storage.objects;
drop policy if exists "Users can read avatars in their own folder" on storage.objects;

create policy "Users can read avatars in their own folder"
  on storage.objects for select
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
