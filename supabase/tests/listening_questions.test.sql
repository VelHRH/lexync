begin;

select plan(17);

insert into auth.users (id) values
  ('25400000-0000-0000-0000-000000000001'),
  ('25400000-0000-0000-0000-000000000002');

set local role authenticated;
select set_config('app.lesson_min_questions', '8', true);
select set_config('app.lesson_max_questions', '8', true);

select set_config('request.jwt.claim.sub', '25400000-0000-0000-0000-000000000001', true);
select public.create_learning_language('es');
select set_config('test.recorded_ll', (select id::text from public.learning_languages where learner_id = auth.uid() and language_tag = 'es'), true);

select public.capture_learning_language_entry(current_setting('test.recorded_ll')::uuid, 'en', expression, 'gloss ' || expression)
from unnest(array['casa', 'perro', 'nube', 'libro', 'mesa', 'puerta', 'agua', 'camino']) as expression;

select public.set_vocabulary_entry_audio_clip(
  entries.id,
  entries.learner_id::text || '/' || entries.learning_language_id::text || '/' || entries.id::text || '/clip.webm',
  900
)
from public.learning_vocabulary_entries as entries
where entries.learner_id = auth.uid()
  and entries.expression in ('casa', 'perro', 'nube', 'libro');

create temporary table generated_questions (
  learner_id uuid,
  lesson_id uuid,
  question_id uuid,
  question_type text,
  direction text,
  answer_language_tag text,
  prompt text,
  correct_answer text,
  expression text,
  translation text,
  has_audio_clip boolean,
  collection_scoped boolean
) on commit drop;
grant all on generated_questions to authenticated;

create function pg_temp.generate_lessons(p_learning_language_id uuid, p_collection_id uuid, p_rounds integer)
returns void
language plpgsql
as $$
declare
  started_id uuid;
begin
  for round in 1..p_rounds loop
    started_id := (public.start_or_resume_vocabulary_lesson(p_learning_language_id, p_collection_id)->>'id')::uuid;
    insert into generated_questions
    select
      questions.learner_id,
      questions.lesson_id,
      questions.id,
      questions.question_type,
      questions.direction,
      questions.answer_language_tag,
      questions.prompt,
      questions.correct_answer,
      entries.expression,
      (select string_agg(translations.text, ',') from public.translations where translations.sense_id = questions.sense_id),
      entries.audio_clip_path is not null,
      p_collection_id is not null
    from public.lesson_questions as questions
    join public.vocabulary_entries as bridge on bridge.id = questions.vocabulary_entry_id and bridge.learner_id = questions.learner_id
    join public.learning_vocabulary_entries as entries on entries.id = bridge.learning_vocabulary_entry_id and entries.learner_id = bridge.learner_id
    where questions.lesson_id = started_id;
    perform public.discard_lesson(started_id);
  end loop;
end;
$$;

select pg_temp.generate_lessons(current_setting('test.recorded_ll')::uuid, null, 40);

select ok(
  (select count(*) from generated_questions where question_type = 'listening' and not collection_scoped) > 0,
  'Vocabulary Lessons over entries with Audio Clips contain Listening questions'
);
select is(
  (select count(*) from generated_questions where question_type = 'listening' and not has_audio_clip),
  0::bigint,
  'an entry without an Audio Clip never produces a Listening question'
);
select ok(
  (select count(*) from generated_questions where has_audio_clip and question_type = 'translation') > 0,
  'entries with an Audio Clip still produce the other question types'
);
select is(
  (select count(*) from generated_questions where question_type = 'listening' and (direction is distinct from 'recognition' or answer_language_tag is null or prompt <> expression or correct_answer <> translation)),
  0::bigint,
  'a Listening question asks the recognition Card: the Expression, answered by its translation'
);

select set_config('test.collection', (public.create_collection(current_setting('test.recorded_ll')::uuid, 'Recorded')->>'id'), true);
select public.add_collection_membership(current_setting('test.collection')::uuid, entries.id)
from public.learning_vocabulary_entries as entries
where entries.learner_id = auth.uid();

select pg_temp.generate_lessons(current_setting('test.recorded_ll')::uuid, current_setting('test.collection')::uuid, 40);

select ok(
  (select count(*) from generated_questions where question_type = 'listening' and collection_scoped) > 0,
  'Collection-scoped Vocabulary Lessons contain Listening questions too'
);

select set_config('request.jwt.claim.sub', '25400000-0000-0000-0000-000000000002', true);
select public.create_learning_language('es');
select set_config('test.silent_ll', (select id::text from public.learning_languages where learner_id = auth.uid() and language_tag = 'es'), true);
select public.capture_learning_language_entry(current_setting('test.silent_ll')::uuid, 'en', expression, 'gloss ' || expression)
from unnest(array['casa', 'perro', 'nube', 'libro', 'mesa', 'puerta', 'agua', 'camino']) as expression;

select pg_temp.generate_lessons(current_setting('test.silent_ll')::uuid, null, 20);

select is(
  (select count(*) from generated_questions where learner_id = auth.uid() and question_type = 'listening'),
  0::bigint,
  'a Learner with no Audio Clips is never asked a Listening question'
);

select throws_ok(
  $$select public.create_dynamic_lesson(current_setting('test.silent_ll')::uuid, (
    select jsonb_agg(jsonb_build_object(
      'question_type', 'listening',
      'prompt', 'casa',
      'direction', 'recognition',
      'answer_language_tag', 'en',
      'choices', jsonb_build_array('house', 'dog'),
      'correct_answer', 'house',
      'passages', jsonb_build_array(jsonb_build_object('passage_id', gen_random_uuid(), 'material_id', gen_random_uuid(), 'passage_ordinal', ordinal, 'similarity', 0.9, 'passage_text', 'A retrieved passage.'))
    ))
    from generate_series(1, 8) as ordinal
  ))$$,
  null,
  'a Dynamic Lesson never accepts a Listening question'
);

select set_config('request.jwt.claim.sub', '25400000-0000-0000-0000-000000000001', true);

create function pg_temp.start_with_listening(p_learning_language_id uuid)
returns uuid
language plpgsql
as $$
declare
  started_id uuid;
begin
  for round in 1..60 loop
    started_id := (public.start_or_resume_vocabulary_lesson(p_learning_language_id)->>'id')::uuid;
    if exists (select 1 from public.lesson_questions where lesson_id = started_id and question_type = 'listening') then
      return started_id;
    end if;
    perform public.discard_lesson(started_id);
  end loop;
  return null;
end;
$$;

select set_config('test.lesson', pg_temp.start_with_listening(current_setting('test.recorded_ll')::uuid)::text, true);
select set_config('test.listening', (select id::text from public.lesson_questions where lesson_id = current_setting('test.lesson')::uuid and question_type = 'listening' order by ordinal limit 1), true);

select ok(
  (
    select (question->>'audio_clip_path') is not null and (question->>'audio_clip_duration_ms')::integer = 900
    from jsonb_array_elements(public.lesson_by_id(current_setting('test.lesson')::uuid)->'questions') as question
    where question->>'id' = current_setting('test.listening')
  ),
  'an unanswered Listening question offers its Audio Clip to play'
);
select is(
  (
    select count(*)
    from jsonb_array_elements(public.lesson_by_id(current_setting('test.lesson')::uuid)->'questions') as question
    where question->>'question_type' <> 'listening'
      and question->>'selected_answer' is null
      and question->>'audio_clip_path' is not null
  ),
  0::bigint,
  'other unanswered questions still withhold the Audio Clip'
);
select is(
  (
    select (question->>'correct_answer', question->>'revealed_example')
    from jsonb_array_elements(public.lesson_by_id(current_setting('test.lesson')::uuid)->'questions') as question
    where question->>'id' = current_setting('test.listening')
  ),
  (null::text, null::text),
  'an unanswered Listening question withholds its answer and revealed material'
);

select set_config('test.listening_sense', (select sense_id::text from public.lesson_questions where id = current_setting('test.listening')::uuid), true);
select set_config('test.listening_entry', (
  select bridge.learning_vocabulary_entry_id::text
  from public.lesson_questions as questions
  join public.vocabulary_entries as bridge on bridge.id = questions.vocabulary_entry_id
  where questions.id = current_setting('test.listening')::uuid
), true);

select public.set_vocabulary_entry_audio_clip(current_setting('test.listening_entry')::uuid, null, null);

select ok(
  (
    select question->>'audio_clip_path' is null and question->>'question_type' = 'listening' and question->>'prompt' = (select prompt from public.lesson_questions where id = current_setting('test.listening')::uuid)
    from jsonb_array_elements(public.lesson_by_id(current_setting('test.lesson')::uuid)->'questions') as question
    where question->>'id' = current_setting('test.listening')
  ),
  'removing the Audio Clip mid-Lesson leaves the Listening question with its Expression and no clip, to be shown as recognition'
);

select public.submit_lesson_answer(
  current_setting('test.lesson')::uuid,
  current_setting('test.listening')::uuid,
  (select correct_answer from public.lesson_questions where id = current_setting('test.listening')::uuid)
);

select is(
  (select is_correct from public.lesson_questions where id = current_setting('test.listening')::uuid),
  true,
  'the Listening question remains answerable after its Audio Clip is removed'
);
select is(
  (select (question_type, direction, is_correct) from public.lesson_attempts where question_id = current_setting('test.listening')::uuid),
  ('listening'::text, 'recognition'::text, true),
  'the answer is recorded as a recognition attempt of a Listening question'
);
select is(
  (select count(*) from public.lesson_attempts where sense_id = current_setting('test.listening_sense')::uuid),
  1::bigint,
  'the attempt counts towards the Sense of the asked Card'
);
select is(
  (
    select entry->>'state'
    from jsonb_array_elements(public.vocabulary_progress_states(current_setting('test.recorded_ll')::uuid)->'entries') as entry
    where entry->>'learning_vocabulary_entry_id' = current_setting('test.listening_entry')
  ),
  'in_practice',
  'a correct Listening answer moves the entry into practice exactly as recognition does'
);

select public.set_vocabulary_entry_audio_clip(
  entries.id,
  entries.learner_id::text || '/' || entries.learning_language_id::text || '/' || entries.id::text || '/restored.webm',
  700
)
from public.learning_vocabulary_entries as entries
where entries.id = current_setting('test.listening_entry')::uuid;

select is(
  (
    select (question->>'prompt', question->>'audio_clip_path')
    from jsonb_array_elements(public.lesson_by_id(current_setting('test.lesson')::uuid)->'questions') as question
    where question->>'id' = current_setting('test.listening')
  ),
  ((select prompt from public.lesson_questions where id = current_setting('test.listening')::uuid), (select audio_clip_path from public.learning_vocabulary_entries where id = current_setting('test.listening_entry')::uuid)),
  'an answered Listening question reveals its Expression and reads the Audio Clip live'
);

reset role;

select throws_ok(
  $$update public.lesson_questions set direction = 'recall' where id = current_setting('test.listening')::uuid$$,
  '23514',
  null,
  'a Listening question can only ask the recognition direction'
);

select * from finish();
rollback;
