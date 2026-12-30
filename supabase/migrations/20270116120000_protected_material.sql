alter table public.examples
  add column quotes_lyrics boolean not null default false;

alter table public.learning_vocabulary_entries
  add column from_library_copy boolean not null default false;

CREATE OR REPLACE FUNCTION public.collect_theme_song_entry(p_library_id uuid, p_song text, p_captured jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  clean_song text := btrim(coalesce(p_song, ''));
  song_collection public.collections%rowtype;
begin
  update public.examples
  set quotes_lyrics = true
  from public.sense_examples
  where sense_examples.example_id = examples.id
    and sense_examples.sense_id = (p_captured ->> 'senseId')::uuid
    and not examples.quotes_lyrics
    and exists (
      select 1
      from public.themes
      where themes.library_id = p_library_id
        and themes.source_kind = 'music_artist'
    );

  if clean_song = '' or p_captured ->> 'kind' is distinct from 'saved' then
    return;
  end if;

  select * into song_collection
  from public.collections
  where library_id = p_library_id
    and name = clean_song
  order by created_at, id
  limit 1;

  if not found then
    insert into public.collections (learner_id, learning_language_id, library_id, name)
    select libraries.learner_id, libraries.learning_language_id, libraries.id, clean_song
    from public.libraries
    where libraries.id = p_library_id
    returning * into song_collection;
  end if;

  insert into public.collection_memberships (learner_id, collection_id, learning_language_id, learning_vocabulary_entry_id)
  values (song_collection.learner_id, song_collection.id, song_collection.learning_language_id, (p_captured ->> 'vocabularyEntryId')::uuid)
  on conflict do nothing;
end;
$function$;

CREATE OR REPLACE FUNCTION public.add_prepared_theme_example(p_theme_id uuid, p_sense_id uuid, p_example theme_prepared_examples, p_answer_language_tag text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  added_example_id uuid;
begin
  perform set_config('lexync.prepared_example_id', p_example.id::text, true);
  perform set_config('lexync.synthesising_theme_id', case when p_example.audio_clip_path is null then p_theme_id::text else '' end, true);

  select public.add_theme_example(themes.learning_language_id, p_sense_id, p_example.text, p_example.translation, p_answer_language_tag)
  into added_example_id
  from public.themes
  where themes.id = p_theme_id;

  perform set_config('lexync.prepared_example_id', '', true);
  perform set_config('lexync.synthesising_theme_id', '', true);

  if p_example.prepared_sense_id is not null then
    update public.examples
    set quotes_lyrics = true
    where id = added_example_id
      and not quotes_lyrics
      and exists (
        select 1
        from public.themes
        where themes.id = p_theme_id
          and themes.source_kind = 'music_artist'
      );
  end if;

  if added_example_id = p_example.id and p_example.audio_clip_path is not null then
    update public.examples
    set audio_clip_path = p_example.audio_clip_path,
        audio_clip_duration_ms = p_example.audio_clip_duration_ms
    where id = added_example_id;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.merge_duplicate_examples(p_learner_id uuid, p_example_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  duplicate record;
begin
  for duplicate in
    with linked as (
      select distinct
        examples.id as example_id,
        examples.created_at,
        vocabulary_entries.learning_language_id,
        public.example_identity(examples.text) as identity
      from public.examples
      join public.sense_examples
        on sense_examples.example_id = examples.id
        and sense_examples.learner_id = examples.learner_id
      join public.senses
        on senses.id = sense_examples.sense_id
        and senses.learner_id = sense_examples.learner_id
      join public.vocabulary_entries
        on vocabulary_entries.id = senses.vocabulary_entry_id
        and vocabulary_entries.learner_id = senses.learner_id
      where examples.learner_id = p_learner_id
    ),
    targets as (
      select distinct learning_language_id, identity
      from linked
      where example_id = any(p_example_ids)
    ),
    ranked as (
      select
        linked.example_id,
        first_value(linked.example_id) over (
          partition by linked.learning_language_id, linked.identity
          order by linked.created_at, linked.example_id
        ) as survivor_id
      from linked
      join targets
        on targets.learning_language_id = linked.learning_language_id
        and targets.identity = linked.identity
    )
    select distinct ranked.example_id, ranked.survivor_id
    from ranked
    where ranked.example_id <> ranked.survivor_id
  loop
    update public.examples as survivor
    set quotes_lyrics = true
    from public.examples as merged
    where survivor.id = duplicate.survivor_id
      and not survivor.quotes_lyrics
      and merged.id = duplicate.example_id
      and merged.quotes_lyrics;

    delete from public.example_translations as kept
    using public.example_translations as incoming
    where kept.learner_id = p_learner_id
      and kept.example_id = duplicate.survivor_id
      and incoming.learner_id = p_learner_id
      and incoming.example_id = duplicate.example_id
      and incoming.answer_language_tag = kept.answer_language_tag
      and (incoming.created_at, incoming.id) > (kept.created_at, kept.id);

    update public.example_translations as incoming
    set example_id = duplicate.survivor_id
    where incoming.learner_id = p_learner_id
      and incoming.example_id = duplicate.example_id
      and not exists (
        select 1
        from public.example_translations as kept
        where kept.learner_id = p_learner_id
          and kept.example_id = duplicate.survivor_id
          and kept.answer_language_tag = incoming.answer_language_tag
      );

    insert into public.sense_examples (learner_id, sense_id, example_id, created_at)
    select p_learner_id, sense_examples.sense_id, duplicate.survivor_id, sense_examples.created_at
    from public.sense_examples
    where sense_examples.learner_id = p_learner_id
      and sense_examples.example_id = duplicate.example_id
    on conflict do nothing;

    update public.lesson_questions
    set revealed_example_id = duplicate.survivor_id
    where lesson_questions.learner_id = p_learner_id
      and lesson_questions.revealed_example_id = duplicate.example_id;

    update public.lesson_questions
    set cloze_example_id = duplicate.survivor_id
    where lesson_questions.learner_id = p_learner_id
      and lesson_questions.cloze_example_id = duplicate.example_id;

    delete from public.examples
    where examples.learner_id = p_learner_id
      and examples.id = duplicate.example_id;
  end loop;
end;
$function$;

create trigger sync_shared_example_audio_clips_from_protected_example
after update of quotes_lyrics on public.examples
for each row
when (old.quotes_lyrics is distinct from new.quotes_lyrics)
execute function public.sync_shared_example_audio_clips_from_example();

create or replace function public.mark_library_copy_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.libraries where libraries.id = new.library_id and libraries.is_copy) then
    new.from_library_copy := true;
  end if;

  return new;
end;
$$;

revoke all on function public.mark_library_copy_entry() from public, anon, authenticated;

create trigger mark_library_copy_entry
before insert or update of library_id on public.learning_vocabulary_entries
for each row execute function public.mark_library_copy_entry();

create or replace function public.carry_library_copy_origin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.learning_vocabulary_entries as target
  set from_library_copy = true
  from public.learning_vocabulary_entries as origin
  where target.id = new.learning_vocabulary_entry_id
    and not target.from_library_copy
    and origin.id = old.learning_vocabulary_entry_id
    and origin.from_library_copy;

  return null;
end;
$$;

revoke all on function public.carry_library_copy_origin() from public, anon, authenticated;

create trigger carry_library_copy_origin
after update on public.vocabulary_entries
for each row
when (old.learning_vocabulary_entry_id is distinct from new.learning_vocabulary_entry_id)
execute function public.carry_library_copy_origin();

CREATE OR REPLACE FUNCTION public.move_vocabulary_entries(p_vocabulary_entry_ids uuid[], p_destination_study_pair_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  current_learner_id uuid := auth.uid();
  destination_pair public.study_pairs%rowtype;
  source_pair public.study_pairs%rowtype;
  selected_entry public.vocabulary_entries%rowtype;
  destination_entry public.vocabulary_entries%rowtype;
  source_sense public.senses%rowtype;
  matching_sense_ids uuid[];
  matching_sense_id uuid;
  source_pair_id uuid;
  requested_count integer;
  destination_library_id uuid;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  requested_count := coalesce(cardinality(p_vocabulary_entry_ids), 0);
  if requested_count = 0 then
    raise exception 'Select at least one Vocabulary Entry.';
  end if;

  if (select count(distinct entry_id) from unnest(p_vocabulary_entry_ids) as entry(entry_id)) <> requested_count then
    raise exception 'Vocabulary Entry selection must be distinct.';
  end if;

  select * into destination_pair
  from public.study_pairs
  where id = p_destination_study_pair_id and learner_id = current_learner_id
  for update;

  if not found then
    raise exception 'Destination Study Pair is unavailable.';
  end if;

  if (
    select count(*)
    from public.vocabulary_entries
    where learner_id = current_learner_id and id = any(p_vocabulary_entry_ids)
  ) <> requested_count then
    raise exception 'Vocabulary Entry selection is unavailable.';
  end if;

  select (array_agg(distinct study_pair_id))[1], count(distinct study_pair_id)
  into source_pair_id, requested_count
  from public.vocabulary_entries
  where learner_id = current_learner_id and id = any(p_vocabulary_entry_ids);

  if requested_count <> 1 then
    raise exception 'Selected Vocabulary Entries must share one source Study Pair.';
  end if;

  if source_pair_id = destination_pair.id then
    raise exception 'Choose a different destination Study Pair.';
  end if;

  select * into source_pair
  from public.study_pairs
  where id = source_pair_id and learner_id = current_learner_id
  for update;

  if source_pair.reference_language_tag <> destination_pair.reference_language_tag then
    raise exception 'The destination must use the same Reference Language.';
  end if;

  if exists (
    select 1
    from public.senses
    where learner_id = current_learner_id
      and vocabulary_entry_id = any(p_vocabulary_entry_ids)
      and not exists (
        select 1
        from public.translations
        where learner_id = current_learner_id and sense_id = senses.id
      )
  ) then
    raise exception 'Every moved Sense needs at least one translation.';
  end if;

  for selected_entry in
    select *
    from public.vocabulary_entries
    where learner_id = current_learner_id and id = any(p_vocabulary_entry_ids)
    order by id
    for update
  loop
    destination_library_id := case
      when selected_entry.learning_language_id = destination_pair.learning_language_id then selected_entry.library_id
      else public.capture_library_id(current_learner_id, destination_pair.learning_language_id, destination_pair.reference_language_tag)
    end;

    select * into destination_entry
    from public.vocabulary_entries
    where learner_id = current_learner_id
      and study_pair_id = destination_pair.id
      and library_id = destination_library_id
      and expression_identity = selected_entry.expression_identity
    for update;

    if not found then
      update public.vocabulary_entries
      set study_pair_id = destination_pair.id,
          library_id = destination_library_id
      where id = selected_entry.id;
      continue;
    end if;

    update public.learning_vocabulary_entries as destination
    set from_library_copy = true
    from public.learning_vocabulary_entries as origin
    where destination.id = destination_entry.learning_vocabulary_entry_id
      and not destination.from_library_copy
      and origin.id = selected_entry.learning_vocabulary_entry_id
      and origin.from_library_copy;

    for source_sense in
      select *
      from public.senses
      where learner_id = current_learner_id
        and vocabulary_entry_id = selected_entry.id
      order by created_at, id
      for update
    loop
      select array_agg(distinct destination_translations.sense_id)
      into matching_sense_ids
      from public.translations as source_translations
      join public.translations as destination_translations
        on destination_translations.learner_id = current_learner_id
        and destination_translations.translation_identity = source_translations.translation_identity
      join public.senses as destination_senses
        on destination_senses.id = destination_translations.sense_id
        and destination_senses.learner_id = current_learner_id
        and destination_senses.vocabulary_entry_id = destination_entry.id
      where source_translations.learner_id = current_learner_id
        and source_translations.sense_id = source_sense.id;

      if coalesce(cardinality(matching_sense_ids), 0) > 1 then
        raise exception 'Moved translations match multiple destination Senses.';
      end if;

      matching_sense_id := matching_sense_ids[1];

      if matching_sense_id is null then
        update public.senses
        set vocabulary_entry_id = destination_entry.id
        where id = source_sense.id;
      else
        insert into public.translations (learner_id, sense_id, text)
        select current_learner_id, matching_sense_id, source_translations.text
        from public.translations as source_translations
        where source_translations.learner_id = current_learner_id
          and source_translations.sense_id = source_sense.id
          and not exists (
            select 1
            from public.translations as existing_translations
            where existing_translations.learner_id = current_learner_id
              and existing_translations.sense_id = matching_sense_id
              and existing_translations.translation_identity = source_translations.translation_identity
          );

        insert into public.sense_examples (learner_id, sense_id, example_id)
        select current_learner_id, matching_sense_id, source_links.example_id
        from public.sense_examples as source_links
        where source_links.learner_id = current_learner_id
          and source_links.sense_id = source_sense.id
        on conflict do nothing;

        delete from public.senses where id = source_sense.id;
      end if;
    end loop;

    delete from public.vocabulary_entries where id = selected_entry.id;
  end loop;

  return cardinality(p_vocabulary_entry_ids);
end;
$function$;

create or replace function public.sync_audio_clips_from_protected_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.sync_shared_audio_clips(array[new.id]);
  perform public.sync_shared_example_audio_clips(array(
    select distinct sense_examples.example_id
    from public.vocabulary_entries
    join public.senses
      on senses.vocabulary_entry_id = vocabulary_entries.id
      and senses.learner_id = vocabulary_entries.learner_id
    join public.sense_examples
      on sense_examples.sense_id = senses.id
      and sense_examples.learner_id = senses.learner_id
    where vocabulary_entries.learning_vocabulary_entry_id = new.id
  ));
  return null;
end;
$$;

revoke all on function public.sync_audio_clips_from_protected_entry() from public, anon, authenticated;

create trigger sync_audio_clips_from_protected_entry
after update on public.learning_vocabulary_entries
for each row
when (old.from_library_copy is distinct from new.from_library_copy)
execute function public.sync_audio_clips_from_protected_entry();

CREATE OR REPLACE FUNCTION public.sync_shared_audio_clips(p_source_entry_ids uuid[])
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update public.learning_vocabulary_entries as copies
  set audio_clip_path = shared.audio_clip_path,
      audio_clip_duration_ms = shared.audio_clip_duration_ms
  from (
    select
      sources.id,
      case when libraries.visibility = 'published' and not libraries.hidden and not sources.from_library_copy then sources.audio_clip_path end as audio_clip_path,
      case when libraries.visibility = 'published' and not libraries.hidden and not sources.from_library_copy then sources.audio_clip_duration_ms end as audio_clip_duration_ms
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
$function$;

CREATE OR REPLACE FUNCTION public.shareable_library_senses(p_library_id uuid)
 RETURNS TABLE(learning_vocabulary_entry_id uuid, sense_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select distinct learning_vocabulary_entries.id, senses.id
  from public.libraries
  join public.learning_vocabulary_entries
    on learning_vocabulary_entries.library_id = libraries.id
  join public.vocabulary_entries
    on vocabulary_entries.learning_vocabulary_entry_id = learning_vocabulary_entries.id
    and vocabulary_entries.learner_id = libraries.learner_id
  join public.senses
    on senses.vocabulary_entry_id = vocabulary_entries.id
    and senses.learner_id = libraries.learner_id
  where libraries.id = p_library_id
    and not learning_vocabulary_entries.from_library_copy
    and exists (
      select 1
      from public.translations
      where translations.sense_id = senses.id
        and translations.learner_id = libraries.learner_id
        and translations.answer_language_tag = libraries.answer_language_tag
    );
$function$;

CREATE OR REPLACE FUNCTION public.published_example(p_example_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.sense_examples
    join public.examples
      on examples.id = sense_examples.example_id
      and not examples.quotes_lyrics
    join public.senses
      on senses.id = sense_examples.sense_id
      and senses.learner_id = sense_examples.learner_id
    join public.vocabulary_entries
      on vocabulary_entries.id = senses.vocabulary_entry_id
      and vocabulary_entries.learner_id = senses.learner_id
    join public.learning_vocabulary_entries
      on learning_vocabulary_entries.id = vocabulary_entries.learning_vocabulary_entry_id
      and not learning_vocabulary_entries.from_library_copy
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
$function$;

CREATE OR REPLACE FUNCTION public.published_audio_clip(p_object_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.learning_vocabulary_entries
    join public.libraries
      on libraries.id = learning_vocabulary_entries.library_id
    where learning_vocabulary_entries.audio_clip_path = p_object_name
      and learning_vocabulary_entries.shared_audio_entry_id is null
      and not learning_vocabulary_entries.from_library_copy
      and libraries.visibility = 'published'
      and not libraries.hidden
  ) or exists (
    select 1
    from public.examples
    where examples.audio_clip_path = p_object_name
      and examples.shared_audio_example_id is null
      and public.published_example(examples.id)
  );
$function$;

CREATE OR REPLACE FUNCTION public.shared_sense_json(p_sense_id uuid, p_answer_language_tag text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        and not examples.quotes_lyrics
    ), '[]'::jsonb)
  );
$function$;

CREATE OR REPLACE FUNCTION public.add_published_library(p_library_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
          and not examples.quotes_lyrics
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
$function$;

create or replace function public.library_sharing_json(p_library public.libraries)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with entries as (
    select
      learning_vocabulary_entries.id,
      learning_vocabulary_entries.from_library_copy,
      learning_vocabulary_entries.id in (
        select learning_vocabulary_entry_id from public.shareable_library_senses(p_library.id)
      ) as shared
    from public.learning_vocabulary_entries
    where learning_vocabulary_entries.library_id = p_library.id
      and exists (
        select 1
        from public.vocabulary_entries
        where vocabulary_entries.learning_vocabulary_entry_id = learning_vocabulary_entries.id
      )
  )
  select jsonb_build_object(
    'entry_count', count(*),
    'shared_entry_count', count(*) filter (where entries.shared),
    'copied_entry_count', count(*) filter (where entries.from_library_copy),
    'untranslated_entry_count', count(*) filter (where not entries.shared and not entries.from_library_copy),
    'lyric_example_count', (
      select count(distinct examples.id)
      from public.shareable_library_senses(p_library.id) as shareable
      join public.sense_examples on sense_examples.sense_id = shareable.sense_id
      join public.examples on examples.id = sense_examples.example_id
      where examples.quotes_lyrics
    )
  )
  from entries;
$$;

revoke all on function public.library_sharing_json(public.libraries) from public, anon, authenticated;

create or replace function public.library_sharing(p_library_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  selected_library public.libraries%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.';
  end if;

  select * into selected_library
  from public.libraries
  where id = p_library_id
    and learner_id = auth.uid();

  if not found then
    raise exception 'Library is unavailable.';
  end if;

  return public.library_sharing_json(selected_library);
end;
$$;

revoke all on function public.library_sharing(uuid) from public, anon;
grant execute on function public.library_sharing(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.publish_library(p_library_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  current_learner_id uuid := auth.uid();
  selected_library public.libraries%rowtype;
  sharing jsonb;
  shared_count bigint;
  withheld_count bigint;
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

  sharing := public.library_sharing_json(selected_library);
  shared_count := (sharing->>'shared_entry_count')::bigint;
  withheld_count := (sharing->>'entry_count')::bigint - shared_count;

  if shared_count < 10 and withheld_count > 0 then
    raise exception 'A Library needs at least 10 Vocabulary Entries to be published, counting only those that would be shared. This one would share % of %.', shared_count, sharing->>'entry_count';
  end if;

  if shared_count < 10 then
    raise exception 'A Library needs at least 10 Vocabulary Entries to be published. This one has %.', shared_count;
  end if;

  update public.libraries
  set visibility = 'published',
      updated_at = now()
  where id = selected_library.id
  returning * into selected_library;

  return public.library_json(selected_library);
end;
$function$;

create or replace function public.protect_existing_material()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.examples
  set quotes_lyrics = true
  where not quotes_lyrics
    and exists (
      select 1
      from public.sense_examples
      join public.senses
        on senses.id = sense_examples.sense_id
        and senses.learner_id = sense_examples.learner_id
      join public.vocabulary_entries
        on vocabulary_entries.id = senses.vocabulary_entry_id
        and vocabulary_entries.learner_id = senses.learner_id
      join public.themes
        on themes.library_id = vocabulary_entries.library_id
      where sense_examples.example_id = examples.id
        and themes.source_kind = 'music_artist'
    );

  update public.learning_vocabulary_entries
  set from_library_copy = true
  where not from_library_copy
    and (
      shared_audio_entry_id is not null
      or exists (
        select 1
        from public.libraries
        where libraries.id = learning_vocabulary_entries.library_id
          and libraries.is_copy
      )
    );
$$;

revoke all on function public.protect_existing_material() from public, anon, authenticated;

select public.protect_existing_material();
