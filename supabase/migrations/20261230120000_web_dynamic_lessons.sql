create or replace function public.create_dynamic_lesson(
  p_learning_language_id uuid,
  p_questions jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := (select auth.uid());
  selected_lesson_id uuid;
  new_lesson_id uuid;
  setting_value text;
  minimum_target integer;
  maximum_target integer;
  question_count integer;
  distinct_prompt_count integer;
  item jsonb;
  position integer;
  question_type_value text;
  prompt_value text;
  direction_value text;
  answer_language_tag_value text;
  choices_value jsonb;
  choices_array text[];
  correct_answer_value text;
  passages_value jsonb;
  passage_item jsonb;
  new_question_id uuid;
  distinct_choice_count integer;
  correct_answer_count integer;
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

  select id into selected_lesson_id
  from public.lessons
  where learner_id = current_learner_id
    and learning_language_id = p_learning_language_id
    and status = 'active'
  order by created_at desc, id desc
  limit 1
  for update;

  if selected_lesson_id is not null then
    return public.lesson_payload(selected_lesson_id, current_learner_id);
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

  if p_questions is null or jsonb_typeof(p_questions) <> 'array' then
    raise exception 'Lesson questions are invalid.';
  end if;

  question_count := jsonb_array_length(p_questions);
  if question_count < minimum_target or question_count > maximum_target then
    raise exception 'Lesson questions are invalid.';
  end if;

  select count(distinct lower(btrim(value->>'prompt')))
  into distinct_prompt_count
  from jsonb_array_elements(p_questions) as elements(value);

  if distinct_prompt_count <> question_count then
    raise exception 'Lesson questions are invalid.';
  end if;

  for item in (
    select value
    from jsonb_array_elements(p_questions) as entries(value)
  ) loop
    question_type_value := item->>'question_type';
    prompt_value := item->>'prompt';
    direction_value := item->>'direction';
    answer_language_tag_value := item->>'answer_language_tag';
    choices_value := item->'choices';
    correct_answer_value := item->>'correct_answer';
    passages_value := item->'passages';

    if question_type_value is null or question_type_value not in ('translation', 'cloze') then
      raise exception 'Lesson questions are invalid.';
    end if;

    if prompt_value is null or length(btrim(prompt_value)) = 0 then
      raise exception 'Lesson questions are invalid.';
    end if;

    if choices_value is null or jsonb_typeof(choices_value) <> 'array'
      or jsonb_array_length(choices_value) < 2 or jsonb_array_length(choices_value) > 4 then
      raise exception 'Lesson questions are invalid.';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(choices_value) as elements(value)
      where jsonb_typeof(elements.value) <> 'string'
    ) then
      raise exception 'Lesson questions are invalid.';
    end if;

    select array_agg(value) into choices_array
    from jsonb_array_elements_text(choices_value) as elements(value);

    if exists (
      select 1
      from unnest(choices_array) as choice(value)
      where value is null or length(btrim(value)) = 0
    ) then
      raise exception 'Lesson questions are invalid.';
    end if;

    select count(distinct value) into distinct_choice_count
    from unnest(choices_array) as choice(value);

    if distinct_choice_count <> cardinality(choices_array) then
      raise exception 'Lesson questions are invalid.';
    end if;

    if correct_answer_value is null or length(btrim(correct_answer_value)) = 0 then
      raise exception 'Lesson questions are invalid.';
    end if;

    select count(*) into correct_answer_count
    from unnest(choices_array) as choice(value)
    where value = correct_answer_value;

    if correct_answer_count <> 1 then
      raise exception 'Lesson questions are invalid.';
    end if;

    if question_type_value = 'translation' then
      if direction_value is null or direction_value not in ('recognition', 'recall') then
        raise exception 'Lesson questions are invalid.';
      end if;
      if answer_language_tag_value is null or length(btrim(answer_language_tag_value)) = 0 then
        raise exception 'Lesson questions are invalid.';
      end if;
    else
      if direction_value is not null or answer_language_tag_value is not null then
        raise exception 'Lesson questions are invalid.';
      end if;
    end if;

    if passages_value is null or jsonb_typeof(passages_value) <> 'array'
      or (jsonb_array_length(passages_value) = 0 and not public.has_theme_access()) then
      raise exception 'Lesson questions are invalid.';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(passages_value) as elements(value)
      where elements.value->>'passage_id' is null
        or elements.value->>'material_id' is null
        or elements.value->>'passage_ordinal' is null
        or elements.value->>'similarity' is null
        or elements.value->>'passage_text' is null
        or length(btrim(elements.value->>'passage_text')) = 0
    ) then
      raise exception 'Lesson questions are invalid.';
    end if;
  end loop;

  insert into public.lessons (learner_id, learning_language_id, source, status, total_count, correct_count)
  values (current_learner_id, p_learning_language_id, 'dynamic', 'active', question_count, 0)
  returning id into new_lesson_id;

  position := 0;
  for item in (
    select value
    from jsonb_array_elements(p_questions) with ordinality as entries(value, ordinality)
    order by ordinality
  ) loop
    position := position + 1;

    question_type_value := item->>'question_type';
    prompt_value := item->>'prompt';
    direction_value := item->>'direction';
    answer_language_tag_value := item->>'answer_language_tag';
    choices_value := item->'choices';
    correct_answer_value := item->>'correct_answer';
    passages_value := item->'passages';

    select array_agg(value) into choices_array
    from jsonb_array_elements_text(choices_value) as elements(value);

    insert into public.lesson_questions (
      lesson_id,
      learner_id,
      sense_id,
      vocabulary_entry_id,
      ordinal,
      prompt,
      question_type,
      direction,
      answer_language_tag,
      choices,
      choice_sense_ids,
      choice_vocabulary_entry_ids,
      correct_answer
    ) values (
      new_lesson_id,
      current_learner_id,
      null,
      null,
      position,
      prompt_value,
      question_type_value,
      direction_value,
      answer_language_tag_value,
      choices_array,
      null,
      null,
      correct_answer_value
    )
    returning id into new_question_id;

    for passage_item in (
      select value
      from jsonb_array_elements(passages_value) as entries(value)
    ) loop
      insert into public.lesson_question_passages (
        lesson_id,
        question_id,
        learner_id,
        passage_id,
        material_id,
        passage_ordinal,
        similarity,
        passage_text
      ) values (
        new_lesson_id,
        new_question_id,
        current_learner_id,
        (passage_item->>'passage_id')::uuid,
        (passage_item->>'material_id')::uuid,
        (passage_item->>'passage_ordinal')::integer,
        (passage_item->>'similarity')::real,
        passage_item->>'passage_text'
      );
    end loop;
  end loop;

  return public.lesson_payload(new_lesson_id, current_learner_id);
end;
$$;
