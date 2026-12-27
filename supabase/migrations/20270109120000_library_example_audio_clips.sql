alter table public.examples
  add column shared_audio_example_id uuid references public.examples(id) on delete set null;

create index examples_shared_audio
on public.examples (shared_audio_example_id)
where shared_audio_example_id is not null;

alter table public.examples drop constraint examples_audio_clip_check;

alter table public.examples
  add constraint examples_audio_clip_check check (
    (audio_clip_path is null and audio_clip_duration_ms is null)
    or (
      audio_clip_path is not null
      and audio_clip_duration_ms is not null
      and audio_clip_duration_ms > 0
      and (
        shared_audio_example_id is not null
        or audio_clip_path like learner_id::text || '/examples/' || id::text || '/%'
      )
    )
  );

drop index public.examples_audio_clip_path;

create unique index examples_own_audio_clip_path
on public.examples (audio_clip_path)
where audio_clip_path is not null and shared_audio_example_id is null;

create index examples_audio_clip_path
on public.examples (audio_clip_path)
where audio_clip_path is not null;

create or replace function public.published_example(p_example_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.sense_examples
    join public.senses
      on senses.id = sense_examples.sense_id
      and senses.learner_id = sense_examples.learner_id
    join public.vocabulary_entries
      on vocabulary_entries.id = senses.vocabulary_entry_id
      and vocabulary_entries.learner_id = senses.learner_id
    join public.libraries
      on libraries.id = vocabulary_entries.library_id
    where sense_examples.example_id = p_example_id
      and libraries.visibility = 'published'
      and not libraries.hidden
      and exists (
        select 1
        from public.translations
        where translations.sense_id = senses.id
          and translations.learner_id = senses.learner_id
          and translations.answer_language_tag = libraries.answer_language_tag
      )
  );
$$;

revoke all on function public.published_example(uuid) from public, anon, authenticated;

create or replace function public.sync_shared_example_audio_clips(p_source_example_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('lexync.syncing_example_audio_clips', 'on', true);

  update public.examples as copies
  set audio_clip_path = shared.audio_clip_path,
      audio_clip_duration_ms = shared.audio_clip_duration_ms
  from (
    select
      sources.id,
      case when public.published_example(sources.id) then sources.audio_clip_path end as audio_clip_path,
      case when public.published_example(sources.id) then sources.audio_clip_duration_ms end as audio_clip_duration_ms
    from public.examples as sources
    where sources.id = any(p_source_example_ids)
  ) as shared
  where copies.shared_audio_example_id = shared.id
    and (
      copies.audio_clip_path is distinct from shared.audio_clip_path
      or copies.audio_clip_duration_ms is distinct from shared.audio_clip_duration_ms
    );

  perform set_config('lexync.syncing_example_audio_clips', '', true);
end;
$$;

revoke all on function public.sync_shared_example_audio_clips(uuid[]) from public, anon, authenticated;

create or replace function public.stop_following_example_audio_clip()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('lexync.syncing_example_audio_clips', true), '') = 'on' then
    return new;
  end if;

  if old.text is distinct from new.text then
    new.audio_clip_path := null;
    new.audio_clip_duration_ms := null;
  end if;

  new.shared_audio_example_id := null;
  return new;
end;
$$;

revoke all on function public.stop_following_example_audio_clip() from public, anon, authenticated;

create trigger stop_following_example_audio_clip
before update on public.examples
for each row
when (
  old.shared_audio_example_id is not null
  and old.shared_audio_example_id is not distinct from new.shared_audio_example_id
  and (
    old.audio_clip_path is distinct from new.audio_clip_path
    or old.audio_clip_duration_ms is distinct from new.audio_clip_duration_ms
    or old.text is distinct from new.text
  )
)
execute function public.stop_following_example_audio_clip();

create or replace function public.sync_shared_example_audio_clips_from_example()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.sync_shared_example_audio_clips(array[new.id]);
  return null;
end;
$$;

revoke all on function public.sync_shared_example_audio_clips_from_example() from public, anon, authenticated;

create trigger sync_shared_example_audio_clips_from_example
after update of audio_clip_path, audio_clip_duration_ms on public.examples
for each row
when (
  old.audio_clip_path is distinct from new.audio_clip_path
  or old.audio_clip_duration_ms is distinct from new.audio_clip_duration_ms
)
execute function public.sync_shared_example_audio_clips_from_example();

create or replace function public.release_shared_example_audio_clips()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.examples
  set audio_clip_path = null,
      audio_clip_duration_ms = null,
      shared_audio_example_id = null
  where shared_audio_example_id = old.id;

  return old;
end;
$$;

revoke all on function public.release_shared_example_audio_clips() from public, anon, authenticated;

create trigger release_shared_example_audio_clips
before delete on public.examples
for each row execute function public.release_shared_example_audio_clips();

create or replace function public.sync_shared_example_audio_clips_from_library()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.sync_shared_example_audio_clips(array(
    select distinct sense_examples.example_id
    from public.vocabulary_entries
    join public.senses
      on senses.vocabulary_entry_id = vocabulary_entries.id
      and senses.learner_id = vocabulary_entries.learner_id
    join public.sense_examples
      on sense_examples.sense_id = senses.id
      and sense_examples.learner_id = senses.learner_id
    where vocabulary_entries.library_id = new.id
  ));
  return null;
end;
$$;

revoke all on function public.sync_shared_example_audio_clips_from_library() from public, anon, authenticated;

create trigger sync_shared_example_audio_clips_from_library
after update of visibility, hidden on public.libraries
for each row
when (old.visibility is distinct from new.visibility or old.hidden is distinct from new.hidden)
execute function public.sync_shared_example_audio_clips_from_library();

create or replace function public.sync_shared_example_audio_clips_from_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.sync_shared_example_audio_clips(array(
    select distinct sense_examples.example_id
    from public.senses
    join public.sense_examples
      on sense_examples.sense_id = senses.id
      and sense_examples.learner_id = senses.learner_id
    where senses.vocabulary_entry_id = new.id
  ));
  return null;
end;
$$;

revoke all on function public.sync_shared_example_audio_clips_from_entry() from public, anon, authenticated;

create trigger sync_shared_example_audio_clips_from_entry
after update of library_id on public.vocabulary_entries
for each row
when (old.library_id is distinct from new.library_id)
execute function public.sync_shared_example_audio_clips_from_entry();

create or replace function public.sync_shared_example_audio_clips_from_inserted_links()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.sync_shared_example_audio_clips(array(select distinct example_id from new_links));
  return null;
end;
$$;

revoke all on function public.sync_shared_example_audio_clips_from_inserted_links() from public, anon, authenticated;

create trigger sync_shared_example_audio_clips_from_inserted_links
after insert on public.sense_examples
referencing new table as new_links
for each statement execute function public.sync_shared_example_audio_clips_from_inserted_links();

create or replace function public.sync_shared_example_audio_clips_from_deleted_links()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.sync_shared_example_audio_clips(array(select distinct example_id from old_links));
  return null;
end;
$$;

revoke all on function public.sync_shared_example_audio_clips_from_deleted_links() from public, anon, authenticated;

create trigger sync_shared_example_audio_clips_from_deleted_links
after delete on public.sense_examples
referencing old table as old_links
for each statement execute function public.sync_shared_example_audio_clips_from_deleted_links();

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
  ) or exists (
    select 1
    from public.examples
    where examples.audio_clip_path = p_object_name
      and examples.shared_audio_example_id is null
      and public.published_example(examples.id)
  );
$$;

revoke all on function public.published_audio_clip(text) from public, anon;
grant execute on function public.published_audio_clip(text) to authenticated;

create or replace function public.shared_sense_json(p_sense_id uuid, p_answer_language_tag text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'translations', coalesce((
      select jsonb_agg(translations.text order by translations.created_at, translations.id)
      from public.translations
      where translations.sense_id = p_sense_id
        and translations.answer_language_tag = p_answer_language_tag
    ), '[]'::jsonb),
    'examples', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'text', examples.text,
          'audio_clip_path', examples.audio_clip_path,
          'audio_clip_duration_ms', examples.audio_clip_duration_ms,
          'translations', coalesce((
            select jsonb_agg(example_translations.text order by example_translations.created_at, example_translations.id)
            from public.example_translations
            where example_translations.example_id = examples.id
              and example_translations.answer_language_tag = p_answer_language_tag
          ), '[]'::jsonb)
        ) order by sense_examples.created_at, examples.id
      )
      from public.sense_examples
      join public.examples
        on examples.id = sense_examples.example_id
        and examples.learner_id = sense_examples.learner_id
      where sense_examples.sense_id = p_sense_id
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.shared_sense_json(uuid, text) from public, anon, authenticated;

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
        select examples.id, examples.text, examples.audio_clip_path, examples.audio_clip_duration_ms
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

        update public.examples
        set shared_audio_example_id = source_example.id,
            audio_clip_path = source_example.audio_clip_path,
            audio_clip_duration_ms = source_example.audio_clip_duration_ms
        where examples.id = copied_example_id
          and examples.learner_id = current_learner_id
          and examples.audio_clip_path is null
          and examples.shared_audio_example_id is null;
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
