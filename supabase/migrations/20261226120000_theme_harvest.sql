create or replace function public.theme_top_up_plan(p_theme_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  selected_theme public.themes%rowtype;
  active_lesson_id uuid;
  active_library_id uuid;
  minimum_target integer;
  maximum_target integer;
  available_count bigint;
  new_minimum integer;
  new_maximum integer;
  generate_minimum integer;
  includes_learned boolean := public.include_learned_senses();
  upcoming_lesson_ordinal integer;
  example_pause integer := public.lesson_example_pause();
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

  select lessons.id, lessons.library_id into active_lesson_id, active_library_id
  from public.lessons
  where lessons.learner_id = current_learner_id
    and lessons.learning_language_id = selected_theme.learning_language_id
    and lessons.status = 'active'
  order by lessons.created_at desc, lessons.id desc
  limit 1;

  select bounds.minimum, bounds.maximum into minimum_target, maximum_target from public.lesson_question_bounds() as bounds;
  select bounds.minimum, bounds.maximum into new_minimum, new_maximum from public.theme_lesson_new_sense_bounds() as bounds;

  upcoming_lesson_ordinal := public.lesson_upcoming_start_ordinal(current_learner_id, selected_theme.learning_language_id);

  available_count := public.lesson_eligible_sense_count(
    current_learner_id,
    selected_theme.learning_language_id,
    null,
    selected_theme.library_id,
    includes_learned,
    upcoming_lesson_ordinal
  );
  generate_minimum := greatest(new_minimum, minimum_target - available_count::integer);

  return jsonb_build_object(
    'id', selected_theme.id,
    'name', selected_theme.name,
    'description', selected_theme.description,
    'learningLanguageId', selected_theme.learning_language_id,
    'libraryId', selected_theme.library_id,
    'sourceKind', selected_theme.source_kind,
    'source', selected_theme.source,
    'sourcePosition', selected_theme.source_position,
    'activeLessonId', active_lesson_id,
    'activeLessonInTheme', active_lesson_id is not null and active_library_id = selected_theme.library_id,
    'availableSenseCount', available_count,
    'minimumSenseCount', minimum_target,
    'newSenseMinimum', generate_minimum,
    'newSenseMaximum', greatest(new_maximum, generate_minimum),
    'avoidExpressions', coalesce((
      select jsonb_agg(avoided.expression order by avoided.expression)
      from public.theme_avoided_expressions(current_learner_id, selected_theme.learning_language_id, selected_theme.library_id) as avoided
    ), '[]'::jsonb),
    'shownExamples', coalesce((
      select jsonb_agg(recent.text order by recent.last_shown desc, recent.text)
      from (
        select shown.text, shown.last_shown
        from (
          select distinct on (examples.id) examples.text, showings.last_shown_lesson_ordinal as last_shown
          from public.examples
          join public.example_lesson_showings as showings
            on showings.example_id = examples.id
            and showings.learner_id = current_learner_id
          join public.sense_examples
            on sense_examples.example_id = examples.id
            and sense_examples.learner_id = current_learner_id
          join public.senses
            on senses.id = sense_examples.sense_id
            and senses.learner_id = current_learner_id
          join public.vocabulary_entries as bridge
            on bridge.id = senses.vocabulary_entry_id
            and bridge.learner_id = senses.learner_id
          join public.learning_vocabulary_entries as entries
            on entries.id = bridge.learning_vocabulary_entry_id
            and entries.learner_id = bridge.learner_id
          where examples.learner_id = current_learner_id
            and entries.library_id = selected_theme.library_id
          order by examples.id
        ) as shown
        order by shown.last_shown desc, shown.text
        limit 40
      ) as recent
    ), '[]'::jsonb),
    'sensesNeedingExamples', coalesce((
      select jsonb_agg(jsonb_build_object(
        'senseId', due.sense_id,
        'expression', due.expression,
        'translation', due.translation,
        'examples', due.examples
      ) order by due.last_shown nulls first, due.sense_id)
      from (
        select
          senses.id as sense_id,
          entries.expression,
          (
            select translations.text
            from public.translations
            where translations.sense_id = senses.id
              and translations.learner_id = current_learner_id
              and length(btrim(translations.text)) > 0
            order by translations.created_at, translations.id
            limit 1
          ) as translation,
          coalesce((
            select jsonb_agg(examples.text order by examples.created_at, examples.id)
            from public.sense_examples
            join public.examples
              on examples.id = sense_examples.example_id
              and examples.learner_id = sense_examples.learner_id
            where sense_examples.sense_id = senses.id
              and sense_examples.learner_id = current_learner_id
          ), '[]'::jsonb) as examples,
          showings.last_shown_lesson_ordinal as last_shown
        from public.senses
        join public.vocabulary_entries as bridge
          on bridge.id = senses.vocabulary_entry_id
          and bridge.learner_id = senses.learner_id
        join public.learning_vocabulary_entries as entries
          on entries.id = bridge.learning_vocabulary_entry_id
          and entries.learner_id = bridge.learner_id
        left join public.sense_lesson_showings as showings
          on showings.sense_id = senses.id
          and showings.learner_id = current_learner_id
        where senses.learner_id = current_learner_id
          and entries.library_id = selected_theme.library_id
          and (includes_learned or not public.sense_is_learned(senses.id, current_learner_id))
          and (
            showings.last_shown_lesson_ordinal is null
            or upcoming_lesson_ordinal - showings.last_shown_lesson_ordinal
              >= public.lesson_sense_pause(public.sense_practice_streak(senses.id, current_learner_id))
          )
          and exists (
            select 1
            from public.translations
            where translations.sense_id = senses.id
              and translations.learner_id = current_learner_id
              and length(btrim(translations.text)) > 0
          )
          and not exists (
            select 1
            from public.sense_examples
            left join public.example_lesson_showings as example_showings
              on example_showings.example_id = sense_examples.example_id
              and example_showings.learner_id = current_learner_id
            where sense_examples.sense_id = senses.id
              and sense_examples.learner_id = current_learner_id
              and (
                example_showings.last_shown_lesson_ordinal is null
                or upcoming_lesson_ordinal - example_showings.last_shown_lesson_ordinal >= example_pause
              )
          )
        order by showings.last_shown_lesson_ordinal nulls first, senses.id
        limit maximum_target
      ) as due
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.theme_top_up_plan(uuid) from public, anon;
grant execute on function public.theme_top_up_plan(uuid) to authenticated;

drop function public.continue_theme(uuid, jsonb, jsonb);

create function public.continue_theme(p_theme_id uuid, p_source_position jsonb, p_entries jsonb, p_examples jsonb default null)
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
      raise exception 'Lexync could not prepare your next Premium Lesson just now. Please try again.';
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
      raise exception 'A Premium Lesson needs between 1 and 50 new Senses.';
    end if;

    select
      count(*),
      count(distinct public.expression_identity(entry ->> 'expression'))
        filter (where length(btrim(coalesce(entry ->> 'expression', ''))) > 0
          and length(btrim(coalesce(entry ->> 'translation', ''))) > 0)
    into entry_count, distinct_expression_count
    from jsonb_array_elements(p_entries) as entry;

    if entry_count <> distinct_expression_count or entry_count < 1 or entry_count > 50 then
      raise exception 'A Premium Lesson needs between 1 and 50 new Senses.';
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
      raise exception 'A Premium Lesson takes at most 50 new Examples.';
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
      perform public.capture_learning_language_entry(
        selected_theme.learning_language_id,
        answer_tag,
        generated_entry ->> 'expression',
        generated_entry ->> 'translation',
        generated_entry ->> 'example',
        null,
        false,
        generated_entry ->> 'exampleTranslation',
        selected_theme.library_id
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

revoke all on function public.continue_theme(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.continue_theme(uuid, jsonb, jsonb, jsonb) to authenticated;
