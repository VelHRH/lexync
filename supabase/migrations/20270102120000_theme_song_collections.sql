create function public.collect_theme_song_entry(p_library_id uuid, p_song text, p_captured jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_song text := btrim(coalesce(p_song, ''));
  song_collection public.collections%rowtype;
begin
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
$$;

revoke all on function public.collect_theme_song_entry(uuid, text, jsonb) from public, anon, authenticated;

create or replace function public.create_theme(
  p_learning_language_id uuid,
  p_description text,
  p_name text,
  p_source_kind text,
  p_source_position jsonb,
  p_entries jsonb,
  p_source jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  clean_name text := btrim(p_name);
  clean_description text := btrim(p_description);
  answer_tag text;
  entry_count integer;
  distinct_expression_count integer;
  created_library_id uuid;
  created_theme public.themes%rowtype;
  generated_entry jsonb;
  lesson jsonb;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if not public.has_theme_access() then
    raise exception 'Themes are a paid feature. Theme Access is required.';
  end if;

  perform 1
  from public.learning_languages
  where id = p_learning_language_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Learning Language is unavailable.';
  end if;

  if coalesce(clean_name, '') = '' then
    raise exception 'Theme name is required.';
  end if;

  if coalesce(clean_description, '') = '' then
    raise exception 'Describe the Theme.';
  end if;

  if p_source_kind is null or p_source_kind not in ('general_topic', 'music_artist') then
    raise exception 'Theme Source kind is unsupported.';
  end if;

  if p_source_kind = 'music_artist' and not public.music_theme_source_is_valid(p_source) then
    raise exception 'A music artist Theme needs its artist and songs.';
  end if;

  if p_source_position is null or jsonb_typeof(p_source_position) <> 'object' then
    raise exception 'Source Position is required.';
  end if;

  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'A first Theme Lesson needs between 8 and 12 new Senses.';
  end if;

  select
    count(*),
    count(distinct public.expression_identity(entry ->> 'expression'))
      filter (where length(btrim(coalesce(entry ->> 'expression', ''))) > 0
        and length(btrim(coalesce(entry ->> 'translation', ''))) > 0)
  into entry_count, distinct_expression_count
  from jsonb_array_elements(p_entries) as entry;

  if entry_count <> distinct_expression_count or entry_count < 8 or entry_count > 12 then
    raise exception 'A first Theme Lesson needs between 8 and 12 new Senses.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    current_learner_id::text || p_learning_language_id::text,
    0
  ));

  if exists (
    select 1
    from public.lessons
    where learner_id = current_learner_id
      and learning_language_id = p_learning_language_id
      and status = 'active'
  ) then
    raise exception 'Finish the Lesson in progress before starting a Theme.';
  end if;

  answer_tag := public.theme_answer_language(p_learning_language_id);

  insert into public.libraries (learner_id, learning_language_id, answer_language_tag, name, is_default)
  values (current_learner_id, p_learning_language_id, answer_tag, clean_name, false)
  returning id into created_library_id;

  insert into public.themes (learner_id, learning_language_id, library_id, name, description, source_kind, source, source_position)
  values (current_learner_id, p_learning_language_id, created_library_id, clean_name, clean_description, p_source_kind, case when p_source_kind = 'music_artist' then p_source else '{}'::jsonb end, p_source_position)
  returning * into created_theme;

  for generated_entry in select value from jsonb_array_elements(p_entries)
  loop
    perform public.collect_theme_song_entry(
      created_library_id,
      case when p_source_kind = 'music_artist' then generated_entry ->> 'song' end,
      public.capture_learning_language_entry(
        p_learning_language_id,
        answer_tag,
        generated_entry ->> 'expression',
        generated_entry ->> 'translation',
        generated_entry ->> 'example',
        null,
        false,
        generated_entry ->> 'exampleTranslation',
        created_library_id
      )
    );
  end loop;

  lesson := public.start_or_resume_vocabulary_lesson(p_learning_language_id, null, created_library_id);

  return jsonb_build_object(
    'theme', jsonb_build_object(
      'id', created_theme.id,
      'name', created_theme.name,
      'libraryId', created_theme.library_id,
      'sourceKind', created_theme.source_kind,
      'sourcePosition', created_theme.source_position
    ),
    'lesson', jsonb_build_object(
      'id', lesson ->> 'id',
      'source', lesson ->> 'source',
      'status', lesson ->> 'status'
    )
  );
end;
$$;

create or replace function public.continue_theme(p_theme_id uuid, p_source_position jsonb, p_entries jsonb, p_examples jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  selected_theme public.themes%rowtype;
  active_library_id uuid;
  active_lesson_found boolean := false;
  answer_tag text;
  entry_count integer;
  distinct_expression_count integer;
  minimum_target integer;
  generated_entry jsonb;
  generated_example jsonb;
  new_example_id uuid;
  lesson jsonb;
  review_only boolean := p_entries is null;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  select * into selected_theme
  from public.themes
  where id = p_theme_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Theme is unavailable.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    current_learner_id::text || selected_theme.learning_language_id::text,
    0
  ));

  select true, lessons.library_id into active_lesson_found, active_library_id
  from public.lessons
  where lessons.learner_id = current_learner_id
    and lessons.learning_language_id = selected_theme.learning_language_id
    and lessons.status = 'active'
  order by lessons.created_at desc, lessons.id desc
  limit 1;

  if coalesce(active_lesson_found, false) then
    if active_library_id is distinct from selected_theme.library_id then
      raise exception 'Finish the Lesson in progress before starting a Theme.';
    end if;

    lesson := public.start_vocabulary_lesson(selected_theme.learning_language_id, null, selected_theme.library_id, false);
    review_only := false;
  elsif review_only then
    select bounds.minimum into minimum_target from public.lesson_question_bounds() as bounds;

    if public.lesson_eligible_sense_count(
      current_learner_id,
      selected_theme.learning_language_id,
      null,
      selected_theme.library_id,
      public.include_learned_senses(),
      null
    ) < minimum_target then
      raise exception 'Lexync could not prepare your next Theme Lesson just now. Please try again.';
    end if;

    lesson := public.start_vocabulary_lesson(selected_theme.learning_language_id, null, selected_theme.library_id, false);
  else
    if not public.has_theme_access() then
      raise exception 'Themes are a paid feature. Theme Access is required.';
    end if;

    if p_source_position is null or jsonb_typeof(p_source_position) <> 'object' then
      raise exception 'Source Position is required.';
    end if;

    if jsonb_typeof(p_entries) <> 'array' then
      raise exception 'A Theme Lesson needs between 1 and 50 new Senses.';
    end if;

    select
      count(*),
      count(distinct public.expression_identity(entry ->> 'expression'))
        filter (where length(btrim(coalesce(entry ->> 'expression', ''))) > 0
          and length(btrim(coalesce(entry ->> 'translation', ''))) > 0)
    into entry_count, distinct_expression_count
    from jsonb_array_elements(p_entries) as entry;

    if entry_count <> distinct_expression_count or entry_count < 1 or entry_count > 50 then
      raise exception 'A Theme Lesson needs between 1 and 50 new Senses.';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(p_entries) as entry
      join public.theme_avoided_expressions(current_learner_id, selected_theme.learning_language_id, selected_theme.library_id) as avoided
        on avoided.expression_identity = public.expression_identity(entry ->> 'expression') collate public.unicode_casefold
    ) then
      raise exception 'Generated content repeats an Expression the Learner already has.';
    end if;

    if p_examples is not null and (jsonb_typeof(p_examples) <> 'array' or jsonb_array_length(p_examples) > 50) then
      raise exception 'A Theme Lesson takes at most 50 new Examples.';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(coalesce(p_examples, '[]'::jsonb)) as example
      where length(btrim(coalesce(example ->> 'example', ''))) = 0
        or not exists (
          select 1
          from public.senses
          join public.vocabulary_entries as bridge
            on bridge.id = senses.vocabulary_entry_id
            and bridge.learner_id = senses.learner_id
          join public.learning_vocabulary_entries as entries
            on entries.id = bridge.learning_vocabulary_entry_id
            and entries.learner_id = bridge.learner_id
          where senses.id::text = example ->> 'senseId'
            and senses.learner_id = current_learner_id
            and entries.library_id = selected_theme.library_id
        )
    ) then
      raise exception 'A new Example must belong to a Sense in the Theme Library.';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(coalesce(p_examples, '[]'::jsonb)) as example
      join public.sense_examples
        on sense_examples.sense_id::text = example ->> 'senseId'
        and sense_examples.learner_id = current_learner_id
      join public.examples
        on examples.id = sense_examples.example_id
        and examples.learner_id = sense_examples.learner_id
      where public.example_identity(examples.text) = public.example_identity(example ->> 'example')
    ) then
      raise exception 'A new Example repeats an Example its Sense already has.';
    end if;

    select answer_language_tag into answer_tag
    from public.libraries
    where id = selected_theme.library_id
      and learner_id = current_learner_id;

    for generated_entry in select value from jsonb_array_elements(p_entries)
    loop
      perform public.collect_theme_song_entry(
        selected_theme.library_id,
        case when selected_theme.source_kind = 'music_artist' then generated_entry ->> 'song' end,
        public.capture_learning_language_entry(
          selected_theme.learning_language_id,
          answer_tag,
          generated_entry ->> 'expression',
          generated_entry ->> 'translation',
          generated_entry ->> 'example',
          null,
          false,
          generated_entry ->> 'exampleTranslation',
          selected_theme.library_id
        )
      );
    end loop;

    for generated_example in select value from jsonb_array_elements(coalesce(p_examples, '[]'::jsonb))
    loop
      select resolved.resolved_example_id into new_example_id
      from public.resolve_example(current_learner_id, selected_theme.learning_language_id, generated_example ->> 'example') as resolved;

      insert into public.sense_examples (learner_id, sense_id, example_id)
      values (current_learner_id, (generated_example ->> 'senseId')::uuid, new_example_id)
      on conflict do nothing;

      if nullif(btrim(generated_example ->> 'exampleTranslation'), '') is not null then
        insert into public.example_translations (learner_id, example_id, text, answer_language_tag)
        values (current_learner_id, new_example_id, btrim(generated_example ->> 'exampleTranslation'), answer_tag)
        on conflict (learner_id, example_id, answer_language_tag) do nothing;
      end if;
    end loop;

    update public.themes
    set source_position = p_source_position,
      updated_at = now()
    where id = selected_theme.id
    returning * into selected_theme;

    lesson := public.start_vocabulary_lesson(selected_theme.learning_language_id, null, selected_theme.library_id, true);
  end if;

  return jsonb_build_object(
    'theme', jsonb_build_object(
      'id', selected_theme.id,
      'name', selected_theme.name,
      'libraryId', selected_theme.library_id,
      'sourceKind', selected_theme.source_kind,
      'sourcePosition', selected_theme.source_position
    ),
    'lesson', jsonb_build_object(
      'id', lesson ->> 'id',
      'source', lesson ->> 'source',
      'status', lesson ->> 'status'
    ),
    'reviewOnly', review_only
  );
end;
$$;
