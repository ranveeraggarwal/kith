-- Enforce upper character-length bounds on friend and note text columns.

alter table public.friends
  drop constraint if exists friends_first_name_max_length;
alter table public.friends
  add constraint friends_first_name_max_length
  check (char_length(first_name) <= 100);

alter table public.friends
  drop constraint if exists friends_last_name_or_tag_max_length;
alter table public.friends
  add constraint friends_last_name_or_tag_max_length
  check (last_name_or_tag is null or char_length(last_name_or_tag) <= 100);

alter table public.friends
  drop constraint if exists friends_pinned_context_max_length;
alter table public.friends
  add constraint friends_pinned_context_max_length
  check (char_length(pinned_context) <= 5000);

alter table public.notes
  drop constraint if exists notes_content_html_max_length;
alter table public.notes
  add constraint notes_content_html_max_length
  check (char_length(content_html) <= 100000);

alter table public.notes
  drop constraint if exists notes_content_text_max_length;
alter table public.notes
  add constraint notes_content_text_max_length
  check (char_length(content_text) <= 100000);
