-- Kith client-side E2EE vault schema (CLEAN-SLATE MIGRATION):
--
-- WARNING — DESTRUCTIVE ON EXISTING PLAINTEXT DATABASES:
--   When run on a database that still has the legacy plaintext `friends.first_name`
--   column, this migration TRUNCATES `public.notes` and `public.friends` before
--   dropping all plaintext columns. Back up or export any existing data first!
--
-- WARNING — PRE-EXISTING PLAINTEXT AVATARS IN STORAGE:
--   SQL migrations cannot safely delete files from Supabase Storage's underlying
--   object store (`storage.objects` is protected against direct SQL DELETE).
--   If your project already contains unencrypted avatar photos in the `avatars`
--   bucket, empty the `avatars` bucket via Supabase Dashboard -> Storage ->
--   `avatars` -> Empty bucket (or the Storage API) after running this migration.
--
-- What this migration does:
-- 1. Adds `public.user_vaults` for envelope-encrypted DEK wrapping (passphrase + recovery key).
-- 2. Replaces plaintext friend and note columns with opaque AES-256-GCM `encrypted_payload` columns.
-- 3. Restricts the private `avatars` Storage bucket to encrypted binary blobs (`application/octet-stream`).

-- 1. User vault metadata table (one vault per user; stores wrapped DEKs only)
create table if not exists public.user_vaults (
  user_id uuid primary key references auth.users(id) on delete cascade,
  kdf_algorithm text not null check (kdf_algorithm = 'PBKDF2-SHA256'),
  kdf_iterations integer not null check (kdf_iterations >= 300000 and kdf_iterations <= 5000000),
  passphrase_salt text not null check (char_length(passphrase_salt) between 16 and 128),
  wrapped_dek_passphrase text not null check (char_length(wrapped_dek_passphrase) between 32 and 1024),
  recovery_salt text not null check (char_length(recovery_salt) between 16 and 128),
  wrapped_dek_recovery text not null check (char_length(wrapped_dek_recovery) between 32 and 1024),
  key_version integer not null default 1 check (key_version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists user_vaults_set_updated_at on public.user_vaults;
create trigger user_vaults_set_updated_at
before update on public.user_vaults
for each row execute function public.set_updated_at();

alter table public.user_vaults enable row level security;

drop policy if exists "Users can view their own vault" on public.user_vaults;
create policy "Users can view their own vault"
  on public.user_vaults for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own vault" on public.user_vaults;
create policy "Users can insert their own vault"
  on public.user_vaults for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own vault" on public.user_vaults;
create policy "Users can update their own vault"
  on public.user_vaults for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own vault" on public.user_vaults;
create policy "Users can delete their own vault"
  on public.user_vaults for delete
  using (auth.uid() = user_id);

-- 2. Reset legacy plaintext rows only during the initial plaintext -> E2EE transition
do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'friends'
      and column_name = 'first_name'
  ) then
    truncate table public.notes, public.friends;
  end if;
end
$$;

-- 3. Convert `public.friends` to ciphertext-only storage
alter table public.friends
  drop constraint if exists friends_first_name_max_length,
  drop constraint if exists friends_last_name_or_tag_max_length,
  drop constraint if exists friends_pinned_context_max_length,
  drop column if exists first_name,
  drop column if exists last_name_or_tag,
  drop column if exists avatar_url,
  drop column if exists pinned_context;

alter table public.friends
  add column if not exists encrypted_payload text not null,
  add column if not exists key_version integer not null default 1;

alter table public.friends
  drop constraint if exists friends_encrypted_payload_length,
  add constraint friends_encrypted_payload_length
    check (char_length(encrypted_payload) > 0 and char_length(encrypted_payload) <= 65536),
  drop constraint if exists friends_key_version_positive,
  add constraint friends_key_version_positive
    check (key_version >= 1);

-- 4. Convert `public.notes` to ciphertext-only storage
drop index if exists public.notes_friend_timeline_idx;

alter table public.notes
  drop constraint if exists notes_content_html_max_length,
  drop constraint if exists notes_content_text_max_length,
  drop column if exists content_html,
  drop column if exists content_text,
  drop column if exists note_date,
  drop column if exists is_meetup;

alter table public.notes
  add column if not exists encrypted_payload text not null,
  add column if not exists key_version integer not null default 1;

alter table public.notes
  drop constraint if exists notes_encrypted_payload_length,
  add constraint notes_encrypted_payload_length
    check (char_length(encrypted_payload) > 0 and char_length(encrypted_payload) <= 300000),
  drop constraint if exists notes_key_version_positive,
  add constraint notes_key_version_positive
    check (key_version >= 1);

create index if not exists notes_friend_created_idx
  on public.notes(friend_id, created_at desc);

-- 5. Keep `avatars` bucket private and accept encrypted binary avatar payloads
update storage.buckets
set
  public = false,
  file_size_limit = 2202009,
  allowed_mime_types = array['application/octet-stream']
where id = 'avatars';
