-- Kith initial schema: friends, notes, RLS policies, and avatars storage bucket.

create extension if not exists pgcrypto;

-- Automatic updated_at timestamp trigger function.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. Friends table
create table if not exists public.friends (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  first_name text not null check (char_length(trim(first_name)) > 0),
  last_name_or_tag text,
  avatar_url text,
  pinned_context text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists friends_user_id_idx on public.friends(user_id);

drop trigger if exists friends_set_updated_at on public.friends;
create trigger friends_set_updated_at
before update on public.friends
for each row execute function public.set_updated_at();

-- 2. Notes table
create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  friend_id uuid not null references public.friends(id) on delete cascade,
  content_html text not null,
  content_text text not null,
  note_date date not null default current_date,
  is_meetup boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists notes_user_id_idx on public.notes(user_id);
create index if not exists notes_friend_timeline_idx
  on public.notes(friend_id, note_date desc, created_at desc);

drop trigger if exists notes_set_updated_at on public.notes;
create trigger notes_set_updated_at
before update on public.notes
for each row execute function public.set_updated_at();

-- 3. Row-Level Security (RLS)
alter table public.friends enable row level security;
alter table public.notes enable row level security;

drop policy if exists "Users can view their own friends" on public.friends;
create policy "Users can view their own friends"
  on public.friends for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own friends" on public.friends;
create policy "Users can insert their own friends"
  on public.friends for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own friends" on public.friends;
create policy "Users can update their own friends"
  on public.friends for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own friends" on public.friends;
create policy "Users can delete their own friends"
  on public.friends for delete
  using (auth.uid() = user_id);

drop policy if exists "Users can view their own notes" on public.notes;
create policy "Users can view their own notes"
  on public.notes for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert notes for their own friends" on public.notes;
create policy "Users can insert notes for their own friends"
  on public.notes for insert
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.friends f
      where f.id = friend_id and f.user_id = auth.uid()
    )
  );

drop policy if exists "Users can update their own notes" on public.notes;
create policy "Users can update their own notes"
  on public.notes for update
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.friends f
      where f.id = friend_id and f.user_id = auth.uid()
    )
  );

drop policy if exists "Users can delete their own notes" on public.notes;
create policy "Users can delete their own notes"
  on public.notes for delete
  using (auth.uid() = user_id);

-- 4. Storage bucket for friend avatars (user-scoped folders: {user_id}/{filename})
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  false,
  2097152,
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Avatar images are publicly readable" on storage.objects;
drop policy if exists "Users can list avatars in their own folder" on storage.objects;
create policy "Users can list avatars in their own folder"
  on storage.objects for select
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users can upload avatars in their own folder" on storage.objects;
create policy "Users can upload avatars in their own folder"
  on storage.objects for insert
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users can update avatars in their own folder" on storage.objects;
create policy "Users can update avatars in their own folder"
  on storage.objects for update
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users can delete avatars in their own folder" on storage.objects;
create policy "Users can delete avatars in their own folder"
  on storage.objects for delete
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
