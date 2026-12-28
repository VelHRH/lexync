begin;

select plan(10);

create function pg_temp.seed_lesson(p_learning_language_id uuid, p_sense_id uuid, p_example_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_lesson_id uuid;
begin
  insert into public.lessons (learner_id, learning_language_id, source, status, total_count, correct_count)
  values ((select auth.uid()), p_learning_language_id, 'vocabulary', 'active', 3, 0)
  returning id into new_lesson_id;
  insert into public.lesson_questions (lesson_id, learner_id, sense_id, ordinal, prompt, question_type, direction, answer_language_tag, choices, correct_answer, revealed_example, revealed_example_id, cloze_example_id)
  values
    (new_lesson_id, (select auth.uid()), p_sense_id, 1, 'casa', 'translation', 'recognition', 'en', array['house', 'dog'], 'house', 'La casa es grande.', p_example_id, null),
    (new_lesson_id, (select auth.uid()), p_sense_id, 2, 'La ___ es grande.', 'cloze', null, null, array['casa', 'perro'], 'casa', 'La casa es grande.', p_example_id, p_example_id),
    (new_lesson_id, (select auth.uid()), p_sense_id, 3, 'casa', 'listening', 'recognition', 'en', array['house', 'dog'], 'house', 'La casa es grande.', p_example_id, null);
  return new_lesson_id;
end;
$$;
grant execute on function pg_temp.seed_lesson(uuid, uuid, uuid) to authenticated;

create function pg_temp.question(p_ordinal integer)
returns jsonb
language sql
as $$
  select questions.value
  from jsonb_array_elements(public.lesson_by_id(current_setting('test.lesson')::uuid) -> 'questions') as questions
  where (questions.value ->> 'ordinal')::integer = p_ordinal;
$$;

create function pg_temp.answer(p_ordinal integer)
returns void
language plpgsql
as $$
declare
  question jsonb := pg_temp.question(p_ordinal);
begin
  perform public.submit_lesson_answer(current_setting('test.lesson')::uuid, (question ->> 'id')::uuid, question -> 'choices' ->> 0);
  perform public.continue_lesson_question(current_setting('test.lesson')::uuid, (question ->> 'id')::uuid);
end;
$$;

insert into auth.users (id) values ('17300000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claim.sub', '17300000-0000-0000-0000-000000000001', true);

select public.create_learning_language('es');
select set_config('test.language', (select id::text from public.learning_languages where learner_id = auth.uid()), true);
select public.capture_learning_language_entry(current_setting('test.language')::uuid, 'en', 'casa', 'house', 'La casa es grande.', null, false, 'The house is big.');

select set_config('test.example', (select id::text from public.examples where text = 'La casa es grande.'), true);
select set_config('test.prefix', auth.uid()::text || '/examples/' || current_setting('test.example') || '/', true);
select public.set_example_audio_clip(current_setting('test.example')::uuid, current_setting('test.prefix') || 'first.webm', 2100);

select set_config(
  'test.lesson',
  pg_temp.seed_lesson(
    current_setting('test.language')::uuid,
    (select id from public.senses where learner_id = auth.uid() limit 1),
    current_setting('test.example')::uuid
  )::text,
  true
);

select is(
  (
    select count(*)
    from jsonb_array_elements(public.lesson_by_id(current_setting('test.lesson')::uuid) -> 'questions') as questions
    where questions.value ->> 'revealed_example_audio_clip_path' is not null
      or questions.value ->> 'revealed_example_audio_clip_duration_ms' is not null
  ),
  0::bigint,
  'no unanswered Question offers its revealed Example''s Audio Clip'
);

select pg_temp.answer(1);

select is(
  pg_temp.question(1) ->> 'revealed_example_audio_clip_path',
  current_setting('test.prefix') || 'first.webm',
  'an answered Question offers its revealed Example''s Audio Clip'
);
select is(
  (pg_temp.question(1) ->> 'revealed_example_audio_clip_duration_ms')::integer,
  2100,
  'an answered Question states how long its revealed Example''s Audio Clip runs'
);
select ok(
  pg_temp.question(2) ->> 'revealed_example_audio_clip_path' is null,
  'an unanswered Cloze question keeps the Audio Clip of its sentence hidden'
);

select pg_temp.answer(2);

select is(
  pg_temp.question(2) ->> 'revealed_example_audio_clip_path',
  current_setting('test.prefix') || 'first.webm',
  'an answered Cloze question offers the Audio Clip of its sentence'
);

select pg_temp.answer(3);

select ok(
  pg_temp.question(3) ->> 'revealed_example_audio_clip_path' is null
    and pg_temp.question(3) ->> 'revealed_example_audio_clip_duration_ms' is null,
  'an answered Listening question offers no Example Audio Clip'
);

select public.set_example_audio_clip(current_setting('test.example')::uuid, current_setting('test.prefix') || 'second.webm', 3300);

select is(
  pg_temp.question(1) ->> 'revealed_example_audio_clip_path',
  current_setting('test.prefix') || 'second.webm',
  'a replaced Example Audio Clip reaches an already answered Question'
);
select is(
  (pg_temp.question(2) ->> 'revealed_example_audio_clip_duration_ms')::integer,
  3300,
  'a replaced Example Audio Clip brings its duration to an already answered Cloze question'
);

select public.remove_example_audio_clip(current_setting('test.example')::uuid);

select ok(
  pg_temp.question(1) ->> 'revealed_example_audio_clip_path' is null
    and pg_temp.question(1) ->> 'revealed_example_audio_clip_duration_ms' is null,
  'a removed Example Audio Clip is no longer offered by an already answered Question'
);
select is(
  pg_temp.question(1) ->> 'revealed_example',
  'La casa es grande.',
  'an answered Question still reveals its Example after the Example''s Audio Clip is removed'
);

select * from finish();
rollback;
