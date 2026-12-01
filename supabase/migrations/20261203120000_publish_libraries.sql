create table public.learner_profiles (
  learner_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  public_handle text not null check (public_handle ~ '^[A-Za-z0-9_-]{3,30}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index learner_profile_public_handle
on public.learner_profiles (lower(public_handle));

alter table public.learner_profiles enable row level security;

create policy learner_reads_own_profile on public.learner_profiles
for select
to authenticated
using ((select auth.uid()) = learner_id);

revoke all on public.learner_profiles from anon, authenticated;
grant select on public.learner_profiles to authenticated;

create or replace function public.public_handle()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select public_handle
  from public.learner_profiles
  where learner_id = auth.uid();
$$;

revoke all on function public.public_handle() from public, anon;
grant execute on function public.public_handle() to authenticated;

create or replace function public.set_public_handle(p_handle text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  clean_handle text := btrim(p_handle);
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if coalesce(clean_handle, '') !~ '^[A-Za-z0-9_-]{3,30}$' then
    raise exception 'A Public Handle uses 3 to 30 letters, digits, underscores or hyphens.';
  end if;

  if exists (
    select 1
    from public.learner_profiles
    where lower(public_handle) = lower(clean_handle)
      and learner_id <> current_learner_id
  ) then
    raise exception 'That Public Handle is taken.';
  end if;

  begin
    insert into public.learner_profiles (learner_id, public_handle)
    values (current_learner_id, clean_handle)
    on conflict (learner_id) do update
    set public_handle = excluded.public_handle,
        updated_at = now();
  exception
    when unique_violation then
      raise exception 'That Public Handle is taken.';
  end;

  return clean_handle;
end;
$$;

revoke all on function public.set_public_handle(text) from public, anon;
grant execute on function public.set_public_handle(text) to authenticated;

alter table public.libraries add column is_copy boolean not null default false;

alter table public.libraries
add constraint library_source_marks_copy check (source_library_id is null or is_copy);

create or replace function public.library_json(p_library public.libraries)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_library.id,
    'learning_language_id', p_library.learning_language_id,
    'name', p_library.name,
    'description', p_library.description,
    'answer_language_tag', p_library.answer_language_tag,
    'is_default', p_library.is_default,
    'visibility', p_library.visibility,
    'is_copy', p_library.is_copy,
    'entry_count', (
      select count(*)
      from public.learning_vocabulary_entries
      where learning_vocabulary_entries.library_id = p_library.id
        and exists (
          select 1
          from public.vocabulary_entries
          where vocabulary_entries.learning_vocabulary_entry_id = learning_vocabulary_entries.id
        )
    ),
    'collection_count', (
      select count(*)
      from public.collections
      where collections.library_id = p_library.id
    )
  );
$$;

revoke all on function public.library_json(public.libraries) from public, anon, authenticated;

create or replace function public.publish_library(p_library_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  selected_library public.libraries%rowtype;
  entry_count bigint;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  select *
  into selected_library
  from public.libraries
  where id = p_library_id
    and learner_id = current_learner_id
  for update;

  if not found then
    raise exception 'Library is unavailable.';
  end if;

  if selected_library.is_copy then
    raise exception 'A Library added from another Learner cannot be published.';
  end if;

  if not exists (select 1 from public.learner_profiles where learner_id = current_learner_id) then
    raise exception 'Choose a Public Handle before publishing a Library.';
  end if;

  entry_count := (public.library_json(selected_library)->>'entry_count')::bigint;

  if entry_count < 10 then
    raise exception 'A Library needs at least 10 Vocabulary Entries to be published. This one has %.', entry_count;
  end if;

  update public.libraries
  set visibility = 'published',
      updated_at = now()
  where id = selected_library.id
  returning * into selected_library;

  return public.library_json(selected_library);
end;
$$;

revoke all on function public.publish_library(uuid) from public, anon;
grant execute on function public.publish_library(uuid) to authenticated;

create or replace function public.unpublish_library(p_library_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  selected_library public.libraries%rowtype;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  update public.libraries
  set visibility = 'private',
      updated_at = now()
  where id = p_library_id
    and learner_id = current_learner_id
  returning * into selected_library;

  if not found then
    raise exception 'Library is unavailable.';
  end if;

  return public.library_json(selected_library);
end;
$$;

revoke all on function public.unpublish_library(uuid) from public, anon;
grant execute on function public.unpublish_library(uuid) to authenticated;
