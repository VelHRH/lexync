alter table public.lessons
add column library_id uuid,
add constraint lessons_library_id_learner_id_learning_language_id_fkey
  foreign key (library_id, learner_id, learning_language_id)
  references public.libraries(id, learner_id, learning_language_id) on delete set null (library_id),
add constraint lessons_library_id_source_check
  check (library_id is null or source = 'vocabulary'),
add constraint lessons_single_scope_check
  check (library_id is null or collection_id is null);

create index lessons_library_idx on public.lessons (library_id);

create or replace function public.lesson_scope_includes(
  p_collection_id uuid,
  p_library_id uuid,
  p_learning_vocabulary_entry_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.lesson_collection_includes(p_collection_id, p_learning_vocabulary_entry_id)
    and (
      p_library_id is null or exists (
        select 1
        from public.learning_vocabulary_entries
        where learning_vocabulary_entries.id = p_learning_vocabulary_entry_id
          and learning_vocabulary_entries.library_id = p_library_id
      )
    );
$$;

revoke all on function public.lesson_scope_includes(uuid, uuid, uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.start_or_resume_vocabulary_lesson(p_learning_language_id uuid, p_collection_id uuid DEFAULT NULL::uuid, p_library_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  current_learner_id uuid := auth.uid();
  selected_lesson_id uuid;
  selected_prompt text;
  selected_answer_language_tag text;
  selected_correct_answer text;
  selected_choices text[];
  selected_choice_sense_ids uuid[];
  selected_choice_vocabulary_entry_ids uuid[];
  selected_direction text;
  first_direction text := case when random() < 0.5 then 'recognition' else 'recall' end;
  minimum_target integer := 8;
  maximum_target integer := 12;
  target_count integer;
  active_sense_count bigint;
  collection_entry_count bigint;
  library_entry_count bigint;
  ordinal integer := 0;
  translation_ordinal integer := 0;
  cloze_target_count integer := 0;
  final_is_cloze boolean;
  setting_value text;
  selected_sense record;
  preferred_answer_language_tag text;
  selected_revealed_meaning text;
  selected_revealed_meaning_tag text;
  selected_revealed_example text;
  selected_revealed_example_translation text;
  selected_revealed_example_translation_tag text;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    current_learner_id::text || p_learning_language_id::text,
    0
  ));

  perform 1
  from public.learning_languages
  where id = p_learning_language_id and learner_id = current_learner_id
  for update;

  if not found then
    raise exception 'Learning Language is unavailable.';
  end if;

  preferred_answer_language_tag := public.preferred_answer_language(p_learning_language_id);

  if p_collection_id is not null and p_library_id is not null then
    raise exception 'A Lesson can be scoped to a Library or a Collection, not both.';
  end if;

  if p_library_id is not null then
    perform 1
    from public.libraries
    where id = p_library_id
      and learner_id = current_learner_id
      and learning_language_id = p_learning_language_id;

    if not found then
      raise exception 'Library is unavailable.';
    end if;
  end if;

  if p_collection_id is not null then
    perform 1
    from public.collections
    where id = p_collection_id
      and learner_id = current_learner_id
      and learning_language_id = p_learning_language_id;

    if not found then
      raise exception 'Collection is unavailable.';
    end if;
  end if;

  select id into selected_lesson_id
  from public.lessons
  where learner_id = current_learner_id
    and learning_language_id = p_learning_language_id
    and status = 'active'
  order by created_at desc, id desc
  limit 1
  for update;

  if selected_lesson_id is not null then
    perform public.lesson_prune_unavailable(selected_lesson_id, current_learner_id);
    perform 1
    from public.lessons
    where id = selected_lesson_id
      and learner_id = current_learner_id
      and status = 'active';

    if found then
      return public.lesson_payload(selected_lesson_id, current_learner_id);
    end if;

    selected_lesson_id := null;
  end if;

  if p_collection_id is not null then
    select count(*) into collection_entry_count
    from public.collection_memberships
    where collection_id = p_collection_id
      and learner_id = current_learner_id;

    if collection_entry_count < 8 then
      raise exception 'A Collection needs at least eight Vocabulary Entries to practise. Add % more.', 8 - collection_entry_count;
    end if;
  end if;

  if p_library_id is not null then
    select count(*) into library_entry_count
    from public.learning_vocabulary_entries
    where library_id = p_library_id
      and learner_id = current_learner_id;

    if library_entry_count < 8 then
      raise exception 'A Library needs at least eight Vocabulary Entries to practise. Add % more.', 8 - library_entry_count;
    end if;
  end if;

  setting_value := current_setting('app.lesson_min_questions', true);
  if setting_value is null then
    setting_value := current_setting('app.lesson_min_size', true);
  end if;
  begin
    minimum_target := setting_value::integer;
  exception when others then
    minimum_target := 8;
  end;
  if setting_value is null or minimum_target is null then
    minimum_target := 8;
  end if;

  setting_value := current_setting('app.lesson_max_questions', true);
  if setting_value is null then
    setting_value := current_setting('app.lesson_max_size', true);
  end if;
  begin
    maximum_target := setting_value::integer;
  exception when others then
    maximum_target := 12;
  end;
  if setting_value is null or maximum_target is null then
    maximum_target := 12;
  end if;

  if minimum_target < 2 or maximum_target < minimum_target or minimum_target > 1000 or maximum_target > 1000 then
    minimum_target := 8;
    maximum_target := 12;
  end if;

  select count(*) into active_sense_count
  from (
    select senses.id
    from public.senses
    join public.vocabulary_entries
      on vocabulary_entries.id = senses.vocabulary_entry_id
      and vocabulary_entries.learner_id = senses.learner_id
    join public.learning_vocabulary_entries
      on learning_vocabulary_entries.id = vocabulary_entries.learning_vocabulary_entry_id
      and learning_vocabulary_entries.learner_id = vocabulary_entries.learner_id
    where senses.learner_id = current_learner_id
      and vocabulary_entries.learning_language_id = p_learning_language_id
      and learning_vocabulary_entries.learning_language_id = p_learning_language_id
      and public.lesson_scope_includes(p_collection_id, p_library_id, learning_vocabulary_entries.id)
      and exists (
        select 1
        from public.translations
        where translations.sense_id = senses.id
          and translations.learner_id = senses.learner_id
          and length(btrim(translations.text)) > 0
      )
      and exists (
        select 1
        from public.senses as distractor_senses
        join public.vocabulary_entries as distractor_entries
          on distractor_entries.id = distractor_senses.vocabulary_entry_id
          and distractor_entries.learner_id = distractor_senses.learner_id
        join public.learning_vocabulary_entries as distractor_learning_entries
          on distractor_learning_entries.id = distractor_entries.learning_vocabulary_entry_id
          and distractor_learning_entries.learner_id = distractor_entries.learner_id
        join public.translations as distractor_translations
          on distractor_translations.sense_id = distractor_senses.id
          and distractor_translations.learner_id = distractor_senses.learner_id
        where distractor_senses.learner_id = current_learner_id
          and distractor_entries.learning_language_id = p_learning_language_id
          and distractor_learning_entries.learning_language_id = p_learning_language_id
          and public.lesson_scope_includes(p_collection_id, p_library_id, distractor_learning_entries.id)
          and distractor_entries.id <> vocabulary_entries.id
          and length(btrim(distractor_translations.text)) > 0
          and not exists (
            select 1
            from public.translations as reviewed_translations
            where reviewed_translations.sense_id = senses.id
              and reviewed_translations.learner_id = current_learner_id
              and reviewed_translations.translation_identity = distractor_translations.translation_identity
          )
      )
  ) as eligible_senses;

  if active_sense_count < 2 then
    raise exception 'At least two eligible Senses are required to start a Lesson.';
  end if;

  target_count := least(
    active_sense_count::integer,
    minimum_target + floor(random() * (maximum_target - minimum_target + 1))::integer
  );

  insert into public.lessons (learner_id, learning_language_id, status, total_count, collection_id, library_id)
  values (current_learner_id, p_learning_language_id, 'active', target_count, p_collection_id, p_library_id)
  returning id into selected_lesson_id;

  drop table if exists pg_temp.lesson_selected_senses;
  create temporary table lesson_selected_senses (
    ordinal integer not null,
    sense_id uuid not null,
    vocabulary_entry_id uuid not null,
    expression text not null,
    translation text not null,
    answer_language_tag text not null,
    cloze_prompt text,
    example_text text,
    example_translation text,
    example_translation_tag text,
    cloze_example_text text,
    cloze_example_translation text,
    cloze_example_translation_tag text,
    has_audio_clip boolean not null default false,
    is_cloze boolean not null default false,
    is_listening boolean not null default false
  ) on commit drop;

  insert into pg_temp.lesson_selected_senses (
    ordinal,
    sense_id,
    vocabulary_entry_id,
    expression,
    translation,
    answer_language_tag,
    cloze_prompt,
    example_text,
    example_translation,
    example_translation_tag,
    cloze_example_text,
    cloze_example_translation,
    cloze_example_translation_tag,
    has_audio_clip
  )
  select
    row_number() over (order by selected.practice_count, selected.random_order),
    selected.sense_id,
    selected.vocabulary_entry_id,
    selected.expression,
    selected.translation,
    selected.answer_language_tag,
    selected.cloze_prompt,
    selected.example_text,
    selected.example_translation,
    selected.example_translation_tag,
    selected.cloze_example_text,
    selected.cloze_example_translation,
    selected.cloze_example_translation_tag,
    selected.has_audio_clip
  from (
    select prioritized.*
    from (
      select
        candidates.*,
        row_number() over (
          order by candidates.practice_streak between 1 and 4 desc, candidates.practice_streak desc, candidates.random_order
        ) as finishing_rank
      from (
    select
      senses.id as sense_id,
      senses.vocabulary_entry_id,
      vocabulary_entries.expression,
      translation.text as translation,
      translation.answer_language_tag,
      count(lesson_attempts.id) as practice_count,
      count(lesson_attempts.id) filter (
        where lesson_attempts.is_correct
          and (last_incorrect.answered_at is null or lesson_attempts.answered_at > last_incorrect.answered_at)
      ) as practice_streak,
      random() as random_order,
      sense_example.example_text,
      sense_example.example_translation,
      sense_example.example_translation_tag,
      sense_example.cloze_example_text,
      sense_example.cloze_example_translation,
      sense_example.cloze_example_translation_tag,
      sense_example.cloze_prompt,
      learning_vocabulary_entries.audio_clip_path is not null as has_audio_clip
    from public.senses
    join public.vocabulary_entries
      on vocabulary_entries.id = senses.vocabulary_entry_id
      and vocabulary_entries.learner_id = senses.learner_id
    join public.learning_vocabulary_entries
      on learning_vocabulary_entries.id = vocabulary_entries.learning_vocabulary_entry_id
      and learning_vocabulary_entries.learner_id = vocabulary_entries.learner_id
    join lateral (
      select translations.text, translations.answer_language_tag
      from public.translations
      where translations.sense_id = senses.id
        and translations.learner_id = current_learner_id
        and length(btrim(translations.text)) > 0
      order by random()
      limit 1
    ) as translation on true
    left join lateral (
      select
        (array_agg(candidate.text order by candidate.untranslated, candidate.shuffle))[1] as example_text,
        (array_agg(candidate.translation_text order by candidate.untranslated, candidate.shuffle))[1] as example_translation,
        (array_agg(candidate.translation_tag order by candidate.untranslated, candidate.shuffle))[1] as example_translation_tag,
        (array_agg(candidate.text order by candidate.untranslated, candidate.shuffle) filter (where candidate.cloze_prompt is not null))[1] as cloze_example_text,
        (array_agg(candidate.translation_text order by candidate.untranslated, candidate.shuffle) filter (where candidate.cloze_prompt is not null))[1] as cloze_example_translation,
        (array_agg(candidate.translation_tag order by candidate.untranslated, candidate.shuffle) filter (where candidate.cloze_prompt is not null))[1] as cloze_example_translation_tag,
        (array_agg(candidate.cloze_prompt order by candidate.untranslated, candidate.shuffle) filter (where candidate.cloze_prompt is not null))[1] as cloze_prompt
      from (
        select
          examples.text,
          example_translation.text as translation_text,
          example_translation.answer_language_tag as translation_tag,
          example_translation.text is null as untranslated,
          random() as shuffle,
          public.lesson_cloze_prompt(examples.text, vocabulary_entries.expression) as cloze_prompt
        from public.sense_examples
        join public.examples
          on examples.id = sense_examples.example_id
          and examples.learner_id = sense_examples.learner_id
        left join lateral (
          select example_translations.text, example_translations.answer_language_tag
          from public.example_translations
          where example_translations.example_id = examples.id
            and example_translations.learner_id = current_learner_id
            and example_translations.answer_language_tag = preferred_answer_language_tag
            and length(btrim(example_translations.text)) > 0
          limit 1
        ) as example_translation on true
        where sense_examples.sense_id = senses.id
          and sense_examples.learner_id = current_learner_id
      ) as candidate
    ) as sense_example on true
    left join lateral (
      select max(incorrect.answered_at) as answered_at
      from public.lesson_attempts as incorrect
      where incorrect.sense_id = senses.id
        and incorrect.learner_id = current_learner_id
        and not incorrect.is_correct
    ) as last_incorrect on true
    left join public.lesson_attempts
      on lesson_attempts.sense_id = senses.id
      and lesson_attempts.learner_id = senses.learner_id
    where senses.learner_id = current_learner_id
      and vocabulary_entries.learning_language_id = p_learning_language_id
      and learning_vocabulary_entries.learning_language_id = p_learning_language_id
      and public.lesson_scope_includes(p_collection_id, p_library_id, learning_vocabulary_entries.id)
      and exists (
        select 1
        from public.senses as distractor_senses
        join public.vocabulary_entries as distractor_entries
          on distractor_entries.id = distractor_senses.vocabulary_entry_id
          and distractor_entries.learner_id = distractor_senses.learner_id
        join public.learning_vocabulary_entries as distractor_learning_entries
          on distractor_learning_entries.id = distractor_entries.learning_vocabulary_entry_id
          and distractor_learning_entries.learner_id = distractor_entries.learner_id
        join public.translations as distractor_translations
          on distractor_translations.sense_id = distractor_senses.id
          and distractor_translations.learner_id = distractor_senses.learner_id
        where distractor_senses.learner_id = current_learner_id
          and distractor_entries.learning_language_id = p_learning_language_id
          and distractor_learning_entries.learning_language_id = p_learning_language_id
          and public.lesson_scope_includes(p_collection_id, p_library_id, distractor_learning_entries.id)
          and distractor_entries.id <> vocabulary_entries.id
          and length(btrim(distractor_translations.text)) > 0
          and not exists (
            select 1
            from public.translations as reviewed_translations
            where reviewed_translations.sense_id = senses.id
              and reviewed_translations.learner_id = current_learner_id
              and reviewed_translations.translation_identity = distractor_translations.translation_identity
          )
      )
    group by senses.id, senses.vocabulary_entry_id, vocabulary_entries.expression, learning_vocabulary_entries.audio_clip_path,
      translation.text, translation.answer_language_tag,
      sense_example.example_text, sense_example.example_translation, sense_example.example_translation_tag,
      sense_example.cloze_example_text, sense_example.cloze_example_translation,
      sense_example.cloze_example_translation_tag, sense_example.cloze_prompt,
      last_incorrect.answered_at
      ) as candidates
    ) as prioritized
    order by
      prioritized.practice_streak between 1 and 4 and prioritized.finishing_rank <= ceil(target_count / 3.0) desc,
      prioritized.practice_streak >= 5,
      prioritized.practice_count,
      prioritized.random_order
    limit target_count
  ) as selected;

  select least(
    floor(target_count / 2.0)::integer,
    count(*) filter (where cloze_prompt is not null)::integer
  ) into cloze_target_count
  from pg_temp.lesson_selected_senses;

  update pg_temp.lesson_selected_senses
  set is_cloze = true
  where sense_id in (
    select sense_id
    from pg_temp.lesson_selected_senses
    where cloze_prompt is not null
    order by random()
    limit cloze_target_count
  );

  update pg_temp.lesson_selected_senses
  set is_listening = true
  where has_audio_clip
    and not is_cloze
    and random() < 1.0 / 3;

  for selected_sense in
    select * from pg_temp.lesson_selected_senses order by ordinal
  loop
    ordinal := ordinal + 1;
    selected_choice_sense_ids := null;
    selected_choice_vocabulary_entry_ids := null;
    selected_answer_language_tag := selected_sense.answer_language_tag;
    selected_correct_answer := selected_sense.translation;
    final_is_cloze := selected_sense.is_cloze;

    if final_is_cloze then
      selected_prompt := selected_sense.cloze_prompt;
      selected_correct_answer := selected_sense.expression;
      selected_answer_language_tag := null;

      with distractor_candidates as (
        select distinct on (identity)
          vocabulary_entries.expression as text,
          vocabulary_entries.id as vocabulary_entry_id,
          public.expression_identity(vocabulary_entries.expression) collate public.unicode_casefold as identity
        from public.vocabulary_entries
        join public.learning_vocabulary_entries
          on learning_vocabulary_entries.id = vocabulary_entries.learning_vocabulary_entry_id
          and learning_vocabulary_entries.learner_id = vocabulary_entries.learner_id
        where vocabulary_entries.learner_id = current_learner_id
          and vocabulary_entries.learning_language_id = p_learning_language_id
          and learning_vocabulary_entries.learning_language_id = p_learning_language_id
          and public.lesson_scope_includes(p_collection_id, p_library_id, learning_vocabulary_entries.id)
          and vocabulary_entries.id <> selected_sense.vocabulary_entry_id
          and length(btrim(vocabulary_entries.expression)) > 0
        order by identity, vocabulary_entries.id
      ), limited_distractors as (
        select text, vocabulary_entry_id
        from distractor_candidates
        where identity <> (public.expression_identity(selected_correct_answer) collate public.unicode_casefold)
        order by random()
        limit 3
      ), all_choices as (
        select selected_correct_answer as text, selected_sense.vocabulary_entry_id as vocabulary_entry_id, random() as shuffle
        union all
        select text, vocabulary_entry_id, random() as shuffle from limited_distractors
      )
      select array_agg(text order by shuffle, vocabulary_entry_id), array_agg(vocabulary_entry_id order by shuffle, vocabulary_entry_id)
      into selected_choices, selected_choice_vocabulary_entry_ids
      from all_choices;
      selected_direction := null;
    end if;

    if not final_is_cloze or cardinality(coalesce(selected_choices, array[]::text[])) < 2 then
      final_is_cloze := false;
      selected_choice_vocabulary_entry_ids := null;
      selected_answer_language_tag := selected_sense.answer_language_tag;
      selected_correct_answer := selected_sense.translation;
      translation_ordinal := translation_ordinal + 1;
      selected_direction := case
        when translation_ordinal = 1 then first_direction
        when translation_ordinal % 2 = 0 then case when first_direction = 'recognition' then 'recall' else 'recognition' end
        else first_direction
      end;

      if selected_sense.is_listening then
        selected_direction := 'recognition';
      end if;

      if selected_direction = 'recognition' then
        selected_prompt := selected_sense.expression;

        with distractor_candidates as (
          select distinct on (identity) text, identity, sense_id
          from (
            select distinct on (senses.id)
              translations.text,
              translations.translation_identity collate public.unicode_casefold as identity,
              senses.id as sense_id
            from public.translations
            join public.senses
              on senses.id = translations.sense_id
              and senses.learner_id = translations.learner_id
            join public.vocabulary_entries
              on vocabulary_entries.id = senses.vocabulary_entry_id
              and vocabulary_entries.learner_id = senses.learner_id
            join public.learning_vocabulary_entries
              on learning_vocabulary_entries.id = vocabulary_entries.learning_vocabulary_entry_id
              and learning_vocabulary_entries.learner_id = vocabulary_entries.learner_id
            where translations.learner_id = current_learner_id
              and senses.id <> selected_sense.sense_id
              and vocabulary_entries.id <> selected_sense.vocabulary_entry_id
              and vocabulary_entries.learning_language_id = p_learning_language_id
              and learning_vocabulary_entries.learning_language_id = p_learning_language_id
              and public.lesson_scope_includes(p_collection_id, p_library_id, learning_vocabulary_entries.id)
              and length(btrim(translations.text)) > 0
              and not exists (
                select 1
                from public.translations as reviewed_translations
                where reviewed_translations.sense_id = selected_sense.sense_id
                  and reviewed_translations.learner_id = current_learner_id
                  and reviewed_translations.translation_identity = translations.translation_identity
              )
            order by senses.id, random()
          ) as distractors
          order by identity, text
        ), limited_distractors as (
          select text, sense_id
          from distractor_candidates
          where identity <> (public.translation_identity(selected_correct_answer) collate public.unicode_casefold)
          order by random()
          limit 3
        ), all_choices as (
          select selected_correct_answer as text, selected_sense.sense_id as sense_id, random() as shuffle
          union all
          select text, sense_id, random() as shuffle from limited_distractors
        )
        select array_agg(text order by shuffle, sense_id), array_agg(sense_id order by shuffle, sense_id)
        into selected_choices, selected_choice_sense_ids
        from all_choices;
      else
        selected_prompt := selected_sense.translation;
        selected_correct_answer := selected_sense.expression;

        with distractor_candidates as (
          select distinct on (identity) text, identity, sense_id
          from (
            select distinct on (senses.id)
              vocabulary_entries.expression as text,
              public.expression_identity(vocabulary_entries.expression) collate public.unicode_casefold as identity,
              senses.id as sense_id
            from public.senses
            join public.vocabulary_entries
              on vocabulary_entries.id = senses.vocabulary_entry_id
              and vocabulary_entries.learner_id = senses.learner_id
            join public.learning_vocabulary_entries
              on learning_vocabulary_entries.id = vocabulary_entries.learning_vocabulary_entry_id
              and learning_vocabulary_entries.learner_id = vocabulary_entries.learner_id
            where senses.learner_id = current_learner_id
              and senses.id <> selected_sense.sense_id
              and vocabulary_entries.id <> selected_sense.vocabulary_entry_id
              and vocabulary_entries.learning_language_id = p_learning_language_id
              and learning_vocabulary_entries.learning_language_id = p_learning_language_id
              and public.lesson_scope_includes(p_collection_id, p_library_id, learning_vocabulary_entries.id)
              and length(btrim(vocabulary_entries.expression)) > 0
            order by senses.id, random()
          ) as distractors
          order by identity, text
        ), limited_distractors as (
          select text, sense_id
          from distractor_candidates
          where identity <> (public.expression_identity(selected_correct_answer) collate public.unicode_casefold)
          order by random()
          limit 3
        ), all_choices as (
          select selected_correct_answer as text, selected_sense.sense_id as sense_id, random() as shuffle
          union all
          select text, sense_id, random() as shuffle from limited_distractors
        )
        select array_agg(text order by shuffle, sense_id), array_agg(sense_id order by shuffle, sense_id)
        into selected_choices, selected_choice_sense_ids
        from all_choices;
      end if;
    end if;

    if cardinality(coalesce(selected_choices, array[]::text[])) < 2 then
      continue;
    end if;

    if final_is_cloze and preferred_answer_language_tag is not null then
      select string_agg(translations.text, ', ' order by translations.created_at, translations.id)
      into selected_revealed_meaning
      from public.translations
      where translations.sense_id = selected_sense.sense_id
        and translations.learner_id = current_learner_id
        and translations.answer_language_tag = preferred_answer_language_tag
        and length(btrim(translations.text)) > 0;
    else
      selected_revealed_meaning := null;
    end if;

    selected_revealed_meaning_tag := case when selected_revealed_meaning is null then null else preferred_answer_language_tag end;

    if final_is_cloze then
      selected_revealed_example := selected_sense.cloze_example_text;
      selected_revealed_example_translation := selected_sense.cloze_example_translation;
      selected_revealed_example_translation_tag := selected_sense.cloze_example_translation_tag;
    else
      selected_revealed_example := selected_sense.example_text;
      selected_revealed_example_translation := selected_sense.example_translation;
      selected_revealed_example_translation_tag := selected_sense.example_translation_tag;
    end if;

    insert into public.lesson_questions (
      lesson_id,
      learner_id,
      sense_id,
      ordinal,
      prompt,
      question_type,
      direction,
      answer_language_tag,
      choices,
      choice_sense_ids,
      choice_vocabulary_entry_ids,
      correct_answer,
      revealed_meaning,
      revealed_meaning_answer_language_tag,
      revealed_example,
      revealed_example_translation,
      revealed_example_translation_answer_language_tag
    ) values (
      selected_lesson_id,
      current_learner_id,
      selected_sense.sense_id,
      ordinal,
      selected_prompt,
      case when final_is_cloze then 'cloze' when selected_sense.is_listening then 'listening' else 'translation' end,
      case when final_is_cloze then null else selected_direction end,
      case when final_is_cloze then null else selected_answer_language_tag end,
      selected_choices,
      case when final_is_cloze then null else selected_choice_sense_ids end,
      case when final_is_cloze then selected_choice_vocabulary_entry_ids else null end,
      selected_correct_answer,
      selected_revealed_meaning,
      selected_revealed_meaning_tag,
      selected_revealed_example,
      selected_revealed_example_translation,
      selected_revealed_example_translation_tag
    );
  end loop;

  update public.lessons
  set total_count = (
    select count(*)
    from public.lesson_questions
    where lesson_id = selected_lesson_id
      and learner_id = current_learner_id
  )
  where id = selected_lesson_id
    and learner_id = current_learner_id;

  return public.lesson_payload(selected_lesson_id, current_learner_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.lesson_payload(p_lesson_id uuid, p_learner_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', lessons.id,
    'learning_language_id', lessons.learning_language_id,
    'source', lessons.source,
    'collection_id', lessons.collection_id,
    'collection_name', (
      select collections.name
      from public.collections as collections
      where collections.id = lessons.collection_id
        and collections.learner_id = p_learner_id
    ),
    'library_id', lessons.library_id,
    'library_name', (
      select libraries.name
      from public.libraries as libraries
      where libraries.id = lessons.library_id
        and libraries.learner_id = p_learner_id
    ),
    'status', lessons.status,
    'created_at', lessons.created_at,
    'completed_at', lessons.completed_at,
    'correct_count', lessons.correct_count,
    'total_count', lessons.total_count,
    'answered_count', (
      select count(*)
      from public.lesson_attempts as attempts
      where attempts.lesson_id = lessons.id
        and attempts.learner_id = p_learner_id
    ),
    'score', coalesce((
      select count(*) filter (where attempts.is_correct)::numeric / nullif(count(*), 0)
      from public.lesson_attempts as attempts
      where attempts.lesson_id = lessons.id
        and attempts.learner_id = p_learner_id
    ), 0),
    'questions', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', questions.id,
          'ordinal', questions.ordinal,
          'vocabulary_entry_id', questions.vocabulary_entry_id,
          'sense_id', questions.sense_id,
          'prompt', questions.prompt,
          'question_type', questions.question_type,
          'direction', questions.direction,
          'answer_language_tag', questions.answer_language_tag,
          'choices', to_jsonb(questions.choices),
          'selected_answer', questions.selected_answer,
          'continued_at', questions.continued_at,
          'correct_answer', case
            when questions.selected_answer is null then null
            else questions.correct_answer
          end,
          'revealed_meaning', case
            when questions.selected_answer is null then null
            else questions.revealed_meaning
          end,
          'revealed_meaning_answer_language_tag', case
            when questions.selected_answer is null then null
            else questions.revealed_meaning_answer_language_tag
          end,
          'revealed_example', case
            when questions.selected_answer is null then null
            else questions.revealed_example
          end,
          'revealed_example_translation', case
            when questions.selected_answer is null then null
            else questions.revealed_example_translation
          end,
          'revealed_example_translation_answer_language_tag', case
            when questions.selected_answer is null then null
            else questions.revealed_example_translation_answer_language_tag
          end,
          'audio_clip_path', case
            when questions.selected_answer is null and questions.question_type <> 'listening' then null
            else recording.audio_clip_path
          end,
          'audio_clip_duration_ms', case
            when questions.selected_answer is null and questions.question_type <> 'listening' then null
            else recording.audio_clip_duration_ms
          end,
          'audio_clip_expression', case
            when questions.selected_answer is null then null
            else recording.expression
          end,
          'is_correct', questions.is_correct,
          'answered_at', questions.answered_at
        ) order by questions.ordinal
      )
      from public.lesson_questions as questions
      left join lateral (
        select
          entries.audio_clip_path,
          entries.audio_clip_duration_ms,
          entries.expression
        from public.vocabulary_entries as bridge
        join public.learning_vocabulary_entries as entries
          on entries.id = bridge.learning_vocabulary_entry_id
          and entries.learner_id = bridge.learner_id
        where bridge.id = questions.vocabulary_entry_id
          and bridge.learner_id = questions.learner_id
          and entries.audio_clip_path is not null
      ) as recording on true
      where questions.lesson_id = lessons.id
        and questions.learner_id = p_learner_id
    ), '[]'::jsonb)
  )
  from public.lessons as lessons
  where lessons.id = p_lesson_id
    and lessons.learner_id = p_learner_id;
$function$;

CREATE OR REPLACE FUNCTION public.lesson_history(p_learning_language_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  current_learner_id uuid := (select auth.uid());
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if not exists (
    select 1
    from public.learning_languages
    where id = p_learning_language_id
      and learner_id = current_learner_id
  ) then
    raise exception 'Learning Language is unavailable.';
  end if;

  return jsonb_build_object(
    'lessons', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', sessions.id,
          'learning_language_id', sessions.learning_language_id,
          'learning_language_tag', languages.language_tag,
          'source', sessions.source,
          'collection_id', sessions.collection_id,
          'collection_name', (
            select collections.name
            from public.collections as collections
            where collections.id = sessions.collection_id
              and collections.learner_id = current_learner_id
          ),
          'library_id', sessions.library_id,
          'library_name', (
            select libraries.name
            from public.libraries as libraries
            where libraries.id = sessions.library_id
              and libraries.learner_id = current_learner_id
          ),
          'completed_at', sessions.completed_at,
          'correct_count', sessions.correct_count,
          'total_count', sessions.total_count,
          'questions', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'id', attempts.id,
                'question_id', questions.id,
                'sense_id', questions.sense_id,
                'ordinal', questions.ordinal,
                'prompt', questions.prompt,
                'question_type', questions.question_type,
                'direction', questions.direction,
                'selected_answer', attempts.selected_answer,
                'correct_answer', attempts.correct_answer,
                'is_correct', attempts.is_correct,
                'answered_at', attempts.answered_at
              ) order by questions.ordinal, questions.id
            )
            from public.lesson_attempts as attempts
            join public.lesson_questions as questions
              on questions.id = attempts.question_id
              and questions.lesson_id = attempts.lesson_id
              and questions.learner_id = attempts.learner_id
            where attempts.lesson_id = sessions.id
              and attempts.learner_id = current_learner_id
          ), '[]'::jsonb)
        ) order by sessions.completed_at desc, sessions.id desc
      )
      from public.lessons as sessions
      join public.learning_languages as languages
        on languages.id = sessions.learning_language_id
        and languages.learner_id = sessions.learner_id
      where sessions.learner_id = current_learner_id
        and sessions.status = 'completed'
    ), '[]'::jsonb),
    'sense_statistics', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'sense_id', statistics.sense_id,
          'expression', statistics.expression,
          'practice_count', statistics.practice_count,
          'last_practiced_at', statistics.last_practiced_at
        ) order by statistics.created_at, statistics.sense_id
      )
      from (
        select
          senses.id as sense_id,
          vocabulary_entries.expression,
          senses.created_at,
          count(practice.answered_at)::integer as practice_count,
          max(practice.answered_at) as last_practiced_at
        from public.senses
        join public.vocabulary_entries
          on vocabulary_entries.id = senses.vocabulary_entry_id
          and vocabulary_entries.learner_id = senses.learner_id
        join public.learning_vocabulary_entries
          on learning_vocabulary_entries.id = vocabulary_entries.learning_vocabulary_entry_id
          and learning_vocabulary_entries.learner_id = vocabulary_entries.learner_id
        left join lateral (
          select lesson_attempts.answered_at
          from public.lesson_attempts
          where lesson_attempts.sense_id = senses.id
            and lesson_attempts.learner_id = current_learner_id
          union all
          select review_participations.occurred_at
          from public.review_participations
          join public.cards
            on cards.id = review_participations.card_id
            and cards.learner_id = review_participations.learner_id
          where review_participations.learner_id = current_learner_id
            and cards.sense_id = senses.id
            and cards.learning_language_id = p_learning_language_id
        ) as practice on true
        where senses.learner_id = current_learner_id
          and vocabulary_entries.learning_language_id = p_learning_language_id
          and learning_vocabulary_entries.learning_language_id = p_learning_language_id
        group by senses.id, vocabulary_entries.expression, senses.created_at
      ) as statistics
    ), '[]'::jsonb)
  );
end;
$function$;

drop function public.start_or_resume_vocabulary_lesson(uuid, uuid);

revoke all on function public.start_or_resume_vocabulary_lesson(uuid, uuid, uuid) from public, anon;
grant execute on function public.start_or_resume_vocabulary_lesson(uuid, uuid, uuid) to authenticated;
