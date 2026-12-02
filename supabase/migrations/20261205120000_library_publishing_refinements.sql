alter table public.learner_profiles rename column public_handle to username;
alter index public.learner_profile_public_handle rename to learner_profile_username;
alter table public.learner_profiles rename constraint learner_profiles_public_handle_check to learner_profiles_username_check;
alter table public.learner_profiles add column username_confirmed boolean not null default true;

drop function public.public_handle();
drop function public.set_public_handle(text);

create or replace function public.generated_username(p_learner_id uuid, p_attempt integer default 0)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'learner-' || substr(replace(p_learner_id::text, '-', ''), 1, least(8 + p_attempt * 2, 22));
$$;

revoke all on function public.generated_username(uuid, integer) from public, anon, authenticated;

create or replace function public.create_learner_profile(p_learner_id uuid, p_requested text, p_confirmed boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested text := btrim(p_requested);
  candidate text;
  attempt integer := 0;
begin
  if coalesce(requested, '') ~ '^[A-Za-z0-9_-]{3,30}$' then
    candidate := requested;
  else
    candidate := public.generated_username(p_learner_id);
  end if;

  loop
    begin
      insert into public.learner_profiles (learner_id, username, username_confirmed)
      values (p_learner_id, candidate, p_confirmed)
      on conflict (learner_id) do nothing;
      return candidate;
    exception
      when unique_violation then
        if attempt >= 7 then
          raise;
        end if;
        attempt := attempt + 1;
        candidate := public.generated_username(p_learner_id, attempt);
    end;
  end loop;
end;
$$;

revoke all on function public.create_learner_profile(uuid, text, boolean) from public, anon, authenticated;

create or replace function public.create_learner_profile_on_sign_up()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.create_learner_profile(new.id, new.raw_user_meta_data->>'username', true);
  return new;
end;
$$;

revoke all on function public.create_learner_profile_on_sign_up() from public, anon, authenticated;

create trigger create_learner_profile_on_sign_up
after insert on auth.users
for each row execute function public.create_learner_profile_on_sign_up();

select public.create_learner_profile(users.id, null, false)
from auth.users
where not exists (
  select 1
  from public.learner_profiles
  where learner_profiles.learner_id = users.id
);

create or replace function public.username()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('username', username, 'confirmed', username_confirmed)
  from public.learner_profiles
  where learner_id = auth.uid();
$$;

revoke all on function public.username() from public, anon;
grant execute on function public.username() to authenticated;

create or replace function public.username_available(p_username text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (
    select 1
    from public.learner_profiles
    where lower(username) = lower(btrim(p_username))
      and learner_id is distinct from auth.uid()
  );
$$;

revoke all on function public.username_available(text) from public;
grant execute on function public.username_available(text) to anon, authenticated;

create or replace function public.set_username(p_username text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  clean_username text := btrim(p_username);
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if coalesce(clean_username, '') !~ '^[A-Za-z0-9_-]{3,30}$' then
    raise exception 'A username uses 3 to 30 letters, digits, underscores or hyphens.';
  end if;

  if not public.username_available(clean_username) then
    raise exception 'That username is taken.';
  end if;

  begin
    insert into public.learner_profiles (learner_id, username, username_confirmed)
    values (current_learner_id, clean_username, true)
    on conflict (learner_id) do update
    set username = excluded.username,
        username_confirmed = true,
        updated_at = now();
  exception
    when unique_violation then
      raise exception 'That username is taken.';
  end;

  return clean_username;
end;
$$;

revoke all on function public.set_username(text) from public, anon;
grant execute on function public.set_username(text) to authenticated;

alter table public.learning_vocabulary_entries
add column shared_audio_entry_id uuid references public.learning_vocabulary_entries(id) on delete set null;

create index learning_vocabulary_entries_shared_audio
on public.learning_vocabulary_entries (shared_audio_entry_id)
where shared_audio_entry_id is not null;

alter table public.learning_vocabulary_entries drop constraint learning_vocabulary_entries_audio_clip_path_key;
alter table public.learning_vocabulary_entries drop constraint learning_vocabulary_entries_audio_clip_check;

alter table public.learning_vocabulary_entries
add constraint learning_vocabulary_entries_audio_clip_check
  check (
    (audio_clip_path is null and audio_clip_duration_ms is null)
    or (
      audio_clip_path is not null
      and audio_clip_duration_ms is not null
      and audio_clip_duration_ms > 0
      and (
        shared_audio_entry_id is not null
        or audio_clip_path like learner_id::text || '/' || learning_language_id::text || '/' || id::text || '/%'
      )
    )
  );

create unique index learning_vocabulary_entries_own_audio_clip_path
on public.learning_vocabulary_entries (audio_clip_path)
where shared_audio_entry_id is null;

create or replace function public.sync_shared_audio_clips(p_source_entry_ids uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  update public.learning_vocabulary_entries as copies
  set audio_clip_path = shared.audio_clip_path,
      audio_clip_duration_ms = shared.audio_clip_duration_ms
  from (
    select
      sources.id,
      case when libraries.visibility = 'published' and not libraries.hidden then sources.audio_clip_path end as audio_clip_path,
      case when libraries.visibility = 'published' and not libraries.hidden then sources.audio_clip_duration_ms end as audio_clip_duration_ms
    from public.learning_vocabulary_entries as sources
    join public.libraries
      on libraries.id = sources.library_id
    where sources.id = any(p_source_entry_ids)
  ) as shared
  where copies.shared_audio_entry_id = shared.id
    and (
      copies.audio_clip_path is distinct from shared.audio_clip_path
      or copies.audio_clip_duration_ms is distinct from shared.audio_clip_duration_ms
    );
$$;

revoke all on function public.sync_shared_audio_clips(uuid[]) from public, anon, authenticated;

create or replace function public.sync_shared_audio_clips_from_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.sync_shared_audio_clips(array[new.id]);
  return null;
end;
$$;

revoke all on function public.sync_shared_audio_clips_from_entry() from public, anon, authenticated;

create trigger sync_shared_audio_clips_from_entry
after update of audio_clip_path, audio_clip_duration_ms, library_id on public.learning_vocabulary_entries
for each row
when (
  old.audio_clip_path is distinct from new.audio_clip_path
  or old.audio_clip_duration_ms is distinct from new.audio_clip_duration_ms
  or old.library_id is distinct from new.library_id
)
execute function public.sync_shared_audio_clips_from_entry();

create or replace function public.release_shared_audio_clips()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.learning_vocabulary_entries
  set audio_clip_path = null,
      audio_clip_duration_ms = null,
      shared_audio_entry_id = null
  where shared_audio_entry_id = old.id;

  return old;
end;
$$;

revoke all on function public.release_shared_audio_clips() from public, anon, authenticated;

create trigger release_shared_audio_clips
before delete on public.learning_vocabulary_entries
for each row execute function public.release_shared_audio_clips();

create or replace function public.sync_shared_audio_clips_from_library()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.sync_shared_audio_clips(array(
    select id
    from public.learning_vocabulary_entries
    where library_id = new.id
      and audio_clip_path is not null
  ));
  return null;
end;
$$;

revoke all on function public.sync_shared_audio_clips_from_library() from public, anon, authenticated;

create trigger sync_shared_audio_clips_from_library
after update of visibility, hidden on public.libraries
for each row
when (old.visibility is distinct from new.visibility or old.hidden is distinct from new.hidden)
execute function public.sync_shared_audio_clips_from_library();

create or replace function public.set_vocabulary_entry_audio_clip(
  p_learning_vocabulary_entry_id uuid,
  p_audio_clip_path text,
  p_audio_clip_duration_ms integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := (select auth.uid());
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  update public.learning_vocabulary_entries
  set audio_clip_path = nullif(btrim(coalesce(p_audio_clip_path, '')), ''),
      audio_clip_duration_ms = case when nullif(btrim(coalesce(p_audio_clip_path, '')), '') is null then null else p_audio_clip_duration_ms end,
      shared_audio_entry_id = null
  where id = p_learning_vocabulary_entry_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Vocabulary Entry is unavailable.';
  end if;
end;
$$;

revoke all on function public.set_vocabulary_entry_audio_clip(uuid, text, integer) from public, anon;
grant execute on function public.set_vocabulary_entry_audio_clip(uuid, text, integer) to authenticated;

create or replace function public.published_audio_clip(p_object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.learning_vocabulary_entries
    join public.libraries
      on libraries.id = learning_vocabulary_entries.library_id
    where learning_vocabulary_entries.audio_clip_path = p_object_name
      and learning_vocabulary_entries.shared_audio_entry_id is null
      and libraries.visibility = 'published'
      and not libraries.hidden
  );
$$;

revoke all on function public.published_audio_clip(text) from public, anon;
grant execute on function public.published_audio_clip(text) to authenticated;

create policy learner_reads_published_audio_clip_objects on storage.objects
for select to authenticated
using (
  bucket_id = 'vocabulary-audio-clips'
  and public.published_audio_clip(name)
);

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
    ),
    'add_count', public.library_add_count(p_library.id),
    'source_author_username', (
      select learner_profiles.username
      from public.library_adds
      join public.learner_profiles
        on learner_profiles.learner_id = library_adds.author_id
      where library_adds.copy_library_id = p_library.id
    )
  );
$$;

revoke all on function public.library_json(public.libraries) from public, anon, authenticated;

create or replace function public.catalogue_card_json(p_library public.libraries)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_library.id,
    'name', p_library.name,
    'description', p_library.description,
    'learning_language_tag', (
      select language_tag
      from public.learning_languages
      where id = p_library.learning_language_id
    ),
    'answer_language_tag', p_library.answer_language_tag,
    'author_username', (
      select username
      from public.learner_profiles
      where learner_id = p_library.learner_id
    ),
    'entry_count', (
      select count(distinct learning_vocabulary_entry_id)
      from public.shareable_library_senses(p_library.id)
    ),
    'collection_count', (
      select count(*)
      from public.collections
      where collections.library_id = p_library.id
    ),
    'audio_clip_count', (
      select count(*)
      from public.learning_vocabulary_entries
      where learning_vocabulary_entries.audio_clip_path is not null
        and learning_vocabulary_entries.id in (
          select learning_vocabulary_entry_id from public.shareable_library_senses(p_library.id)
        )
    ),
    'add_count', public.library_add_count(p_library.id),
    'published_at', p_library.published_at,
    'added', exists (
      select 1
      from public.library_adds
      where library_adds.learner_id = auth.uid()
        and library_adds.source_library_id = p_library.id
    ),
    'own', p_library.learner_id = auth.uid()
  );
$$;

revoke all on function public.catalogue_card_json(public.libraries) from public, anon, authenticated;

drop function public.catalogue_language_pairs();
drop function public.catalogue_libraries(text, text, text, text, text, integer);

create or replace function public.catalogue_libraries(
  p_learning_language_tag text,
  p_query text default null,
  p_sort text default 'popular',
  p_cursor text default null,
  p_limit integer default 24
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  page_size integer := least(greatest(coalesce(p_limit, 24), 1), 100);
  learning_tag text := public.canonical_language_tag(btrim(p_learning_language_tag));
  search_text text := nullif(lower(btrim(regexp_replace(normalize(coalesce(p_query, ''), nfc), '\s+', ' ', 'g'))), '');
  sort_order text := coalesce(p_sort, 'popular');
  cursor_add_count bigint;
  cursor_published_at timestamptz;
  cursor_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.';
  end if;

  if sort_order not in ('popular', 'newest') then
    raise exception 'The Catalogue sort is unavailable.';
  end if;

  if p_cursor is not null then
    begin
      cursor_add_count := split_part(p_cursor, '|', 1)::bigint;
      cursor_published_at := split_part(p_cursor, '|', 2)::timestamptz;
      cursor_id := split_part(p_cursor, '|', 3)::uuid;
    exception when others then
      raise exception 'The Catalogue cursor is invalid.';
    end;
  end if;

  return (
    with listed as (
      select
        libraries,
        public.library_add_count(libraries.id) as add_count,
        libraries.published_at,
        libraries.id
      from public.libraries
      join public.learning_languages
        on learning_languages.id = libraries.learning_language_id
      where libraries.visibility = 'published'
        and not libraries.hidden
        and learning_languages.language_tag = learning_tag
        and (search_text is null or strpos(lower(btrim(regexp_replace(normalize(libraries.name, nfc), '\s+', ' ', 'g'))), search_text) > 0)
        and exists (
          select 1
          from public.learner_profiles
          where learner_profiles.learner_id = libraries.learner_id
        )
    ), ranked as (
      select
        listed.*,
        case when sort_order = 'popular' then listed.add_count else 0 end as sort_count
      from listed
    ), page_rows as (
      select ranked.*
      from ranked
      where cursor_id is null
        or (ranked.sort_count, ranked.published_at, ranked.id) < (cursor_add_count, cursor_published_at, cursor_id)
      order by ranked.sort_count desc, ranked.published_at desc, ranked.id desc
      limit page_size + 1
    ), numbered as (
      select page_rows.*, row_number() over (order by page_rows.sort_count desc, page_rows.published_at desc, page_rows.id desc) as position
      from page_rows
    )
    select jsonb_build_object(
      'libraries', coalesce((
        select jsonb_agg(public.catalogue_card_json(numbered.libraries) order by numbered.position)
        from numbered
        where numbered.position <= page_size
      ), '[]'::jsonb),
      'next_cursor', (
        select numbered.sort_count::text || '|' || numbered.published_at::text || '|' || numbered.id::text
        from numbered
        where numbered.position = page_size
          and exists (select 1 from numbered as extra where extra.position = page_size + 1)
      )
    )
  );
end;
$$;

revoke all on function public.catalogue_libraries(text, text, text, text, integer) from public, anon;
grant execute on function public.catalogue_libraries(text, text, text, text, integer) to authenticated;

create or replace function public.preview_published_library(
  p_library_id uuid,
  p_cursor text default null,
  p_limit integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  selected_library public.libraries%rowtype;
  page_size integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  cursor_created_at timestamptz;
  cursor_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.';
  end if;

  selected_library := public.catalogue_library(p_library_id);

  if selected_library.id is null then
    raise exception 'Library is unavailable.';
  end if;

  if p_cursor is not null then
    begin
      cursor_created_at := split_part(p_cursor, '|', 1)::timestamptz;
      cursor_id := split_part(p_cursor, '|', 2)::uuid;
    exception when others then
      raise exception 'The preview cursor is invalid.';
    end;
  end if;

  return (
    with shared as (
      select * from public.shareable_library_senses(selected_library.id)
    ), page_rows as (
      select
        learning_vocabulary_entries.id,
        learning_vocabulary_entries.expression,
        learning_vocabulary_entries.audio_clip_path,
        learning_vocabulary_entries.audio_clip_duration_ms,
        learning_vocabulary_entries.created_at
      from public.learning_vocabulary_entries
      where learning_vocabulary_entries.id in (select learning_vocabulary_entry_id from shared)
        and (cursor_id is null or (learning_vocabulary_entries.created_at, learning_vocabulary_entries.id) > (cursor_created_at, cursor_id))
      order by learning_vocabulary_entries.created_at, learning_vocabulary_entries.id
      limit page_size + 1
    ), numbered as (
      select page_rows.*, row_number() over (order by page_rows.created_at, page_rows.id) as position
      from page_rows
    )
    select jsonb_build_object(
      'library', public.catalogue_card_json(selected_library),
      'collections', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'name', collections.name,
            'entry_count', (
              select count(*)
              from public.collection_memberships
              where collection_memberships.collection_id = collections.id
                and collection_memberships.learning_vocabulary_entry_id in (select learning_vocabulary_entry_id from shared)
            )
          ) order by collections.created_at, collections.id
        )
        from public.collections
        where collections.library_id = selected_library.id
      ), '[]'::jsonb),
      'entries', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'expression', numbered.expression,
            'audio_clip_path', numbered.audio_clip_path,
            'audio_clip_duration_ms', numbered.audio_clip_duration_ms,
            'senses', (
              select jsonb_agg(public.shared_sense_json(senses.id, selected_library.answer_language_tag) order by senses.created_at, senses.id)
              from shared
              join public.senses on senses.id = shared.sense_id
              where shared.learning_vocabulary_entry_id = numbered.id
            )
          ) order by numbered.position
        )
        from numbered
        where numbered.position <= page_size
      ), '[]'::jsonb),
      'next_cursor', (
        select numbered.created_at::text || '|' || numbered.id::text
        from numbered
        where numbered.position = page_size
          and exists (select 1 from numbered as extra where extra.position = page_size + 1)
      )
    )
  );
end;
$$;

revoke all on function public.preview_published_library(uuid, text, integer) from public, anon;
grant execute on function public.preview_published_library(uuid, text, integer) to authenticated;

create or replace function public.add_published_library(p_library_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  source_library public.libraries%rowtype;
  source_language_tag text;
  target_language_id uuid;
  pair_id uuid;
  copy_library public.libraries%rowtype;
  source_entry record;
  source_sense record;
  source_example record;
  source_collection record;
  copied_entry_id uuid;
  bridge_entry_id uuid;
  copied_sense_id uuid;
  copied_example_id uuid;
  copied_collection_id uuid;
  copied_entries jsonb := '{}'::jsonb;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  source_library := public.catalogue_library(p_library_id);

  if source_library.id is null then
    raise exception 'Library is unavailable.';
  end if;

  if source_library.learner_id = current_learner_id then
    raise exception 'You cannot add your own Library.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('library-add:' || current_learner_id::text || source_library.id::text, 0));

  if exists (
    select 1
    from public.library_adds
    where learner_id = current_learner_id
      and source_library_id = source_library.id
  ) then
    raise exception 'You already added this Library.';
  end if;

  select language_tag into source_language_tag
  from public.learning_languages
  where id = source_library.learning_language_id;

  perform pg_advisory_xact_lock(hashtextextended(current_learner_id::text || source_language_tag, 0));

  select id into target_language_id
  from public.learning_languages
  where learner_id = current_learner_id
    and language_tag = source_language_tag;

  if target_language_id is null then
    insert into public.learning_languages (learner_id, language_tag)
    values (current_learner_id, source_language_tag)
    returning id into target_language_id;
  end if;

  insert into public.learner_language_state (learner_id, active_learning_language_id)
  values (current_learner_id, target_language_id)
  on conflict (learner_id) do nothing;

  perform pg_advisory_xact_lock(hashtextextended('library:' || current_learner_id::text || target_language_id::text, 0));

  insert into public.libraries (learner_id, learning_language_id, answer_language_tag, name, description, is_default, is_copy, source_library_id)
  values (
    current_learner_id,
    target_language_id,
    source_library.answer_language_tag,
    source_library.name,
    source_library.description,
    not exists (
      select 1
      from public.libraries
      where learner_id = current_learner_id
        and learning_language_id = target_language_id
        and answer_language_tag = source_library.answer_language_tag
        and is_default
    ),
    true,
    source_library.id
  )
  returning * into copy_library;

  insert into public.study_pairs (learner_id, target_language_tag, reference_language_tag, is_primary)
  values (
    current_learner_id,
    source_language_tag,
    source_library.answer_language_tag,
    not exists (
      select 1
      from public.study_pairs
      where learner_id = current_learner_id
        and target_language_tag = source_language_tag
    )
  )
  on conflict (learner_id, target_language_tag, reference_language_tag) do nothing
  returning id into pair_id;

  if pair_id is null then
    select id into pair_id
    from public.study_pairs
    where learner_id = current_learner_id
      and target_language_tag = source_language_tag
      and reference_language_tag = source_library.answer_language_tag;
  end if;

  for source_entry in
    select learning_vocabulary_entries.id, learning_vocabulary_entries.expression, learning_vocabulary_entries.audio_clip_path, learning_vocabulary_entries.audio_clip_duration_ms
    from public.learning_vocabulary_entries
    where learning_vocabulary_entries.id in (
      select learning_vocabulary_entry_id from public.shareable_library_senses(source_library.id)
    )
    order by learning_vocabulary_entries.created_at, learning_vocabulary_entries.id
  loop
    insert into public.learning_vocabulary_entries (learner_id, learning_language_id, library_id, expression, shared_audio_entry_id, audio_clip_path, audio_clip_duration_ms)
    values (current_learner_id, target_language_id, copy_library.id, source_entry.expression, source_entry.id, source_entry.audio_clip_path, source_entry.audio_clip_duration_ms)
    returning id into copied_entry_id;

    copied_entries := copied_entries || jsonb_build_object(source_entry.id::text, copied_entry_id);

    insert into public.vocabulary_entries (learner_id, study_pair_id, library_id, expression)
    values (current_learner_id, pair_id, copy_library.id, source_entry.expression)
    returning id into bridge_entry_id;

    for source_sense in
      select senses.id
      from public.shareable_library_senses(source_library.id) as shared
      join public.senses on senses.id = shared.sense_id
      where shared.learning_vocabulary_entry_id = source_entry.id
      order by senses.created_at, senses.id
    loop
      insert into public.senses (learner_id, vocabulary_entry_id)
      values (current_learner_id, bridge_entry_id)
      returning id into copied_sense_id;

      insert into public.translations (learner_id, sense_id, text, answer_language_tag)
      select current_learner_id, copied_sense_id, translations.text, translations.answer_language_tag
      from public.translations
      where translations.sense_id = source_sense.id
        and translations.answer_language_tag = source_library.answer_language_tag
      order by translations.created_at, translations.id
      on conflict (learner_id, sense_id, answer_language_tag, translation_identity) do nothing;

      for source_example in
        select examples.id, examples.text
        from public.sense_examples
        join public.examples
          on examples.id = sense_examples.example_id
          and examples.learner_id = sense_examples.learner_id
        where sense_examples.sense_id = source_sense.id
        order by sense_examples.created_at, examples.id
      loop
        select resolved.resolved_example_id into copied_example_id
        from public.resolve_example(current_learner_id, target_language_id, source_example.text) as resolved;

        insert into public.sense_examples (learner_id, sense_id, example_id)
        values (current_learner_id, copied_sense_id, copied_example_id)
        on conflict do nothing;

        insert into public.example_translations (learner_id, example_id, text, answer_language_tag)
        select current_learner_id, copied_example_id, example_translations.text, example_translations.answer_language_tag
        from public.example_translations
        where example_translations.example_id = source_example.id
          and example_translations.answer_language_tag = source_library.answer_language_tag
        on conflict (learner_id, example_id, answer_language_tag) do nothing;
      end loop;
    end loop;
  end loop;

  for source_collection in
    select collections.id, collections.name, collections.created_at
    from public.collections
    where collections.library_id = source_library.id
    order by collections.created_at, collections.id
  loop
    insert into public.collections (learner_id, learning_language_id, library_id, name)
    values (current_learner_id, target_language_id, copy_library.id, source_collection.name)
    returning id into copied_collection_id;

    insert into public.collection_memberships (learner_id, collection_id, learning_language_id, learning_vocabulary_entry_id)
    select current_learner_id, copied_collection_id, target_language_id, (copied_entries->>collection_memberships.learning_vocabulary_entry_id::text)::uuid
    from public.collection_memberships
    where copied_entries ? collection_memberships.learning_vocabulary_entry_id::text
      and collection_memberships.collection_id = source_collection.id;
  end loop;

  insert into public.library_adds (learner_id, author_id, source_library_id, copy_library_id)
  values (current_learner_id, source_library.learner_id, source_library.id, copy_library.id);

  return public.library_json(copy_library) || jsonb_build_object('learning_language_tag', source_language_tag);
end;
$$;

revoke all on function public.add_published_library(uuid) from public, anon;
grant execute on function public.add_published_library(uuid) to authenticated;
