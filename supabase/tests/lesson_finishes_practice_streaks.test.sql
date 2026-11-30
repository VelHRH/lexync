begin;

select plan(5);

insert into auth.users (id) values
  ('27300000-0000-0000-0000-000000000001'),
  ('27300000-0000-0000-0000-000000000002');

create function pg_temp.seed_attempts(p_learner_id uuid, p_expression text, p_correct boolean[])
returns void
language plpgsql
as $$
declare
  seeded_lesson_id uuid := gen_random_uuid();
  seeded_question_id uuid;
  seeded_sense_id uuid;
  seeded_learning_language_id uuid;
begin
  select senses.id, entries.learning_language_id into seeded_sense_id, seeded_learning_language_id
  from public.senses
  join public.vocabulary_entries as bridge on bridge.id = senses.vocabulary_entry_id and bridge.learner_id = senses.learner_id
  join public.learning_vocabulary_entries as entries on entries.id = bridge.learning_vocabulary_entry_id and entries.learner_id = bridge.learner_id
  where entries.learner_id = p_learner_id
    and entries.expression = p_expression;

  insert into public.lessons (id, learner_id, learning_language_id, status, completed_at, correct_count, total_count)
  values (seeded_lesson_id, p_learner_id, seeded_learning_language_id, 'completed', now(), 0, cardinality(p_correct));

  for attempt in 1..cardinality(p_correct) loop
    seeded_question_id := gen_random_uuid();
    insert into public.lesson_questions (
      id, lesson_id, learner_id, sense_id, ordinal, prompt, question_type, direction, answer_language_tag,
      choices, selected_answer, correct_answer, is_correct, answered_at
    )
    values (
      seeded_question_id, seeded_lesson_id, p_learner_id, seeded_sense_id, attempt, p_expression, 'translation', 'recognition', 'en',
      array['gloss ' || p_expression, 'other'],
      case when p_correct[attempt] then 'gloss ' || p_expression else 'other' end,
      'gloss ' || p_expression, p_correct[attempt], now() - interval '1 day' + attempt * interval '1 minute'
    );
    insert into public.lesson_attempts (
      lesson_id, question_id, learner_id, sense_id, question_type, direction, selected_answer, correct_answer, is_correct, answered_at
    )
    values (
      seeded_lesson_id, seeded_question_id, p_learner_id, seeded_sense_id, 'translation', 'recognition',
      case when p_correct[attempt] then 'gloss ' || p_expression else 'other' end,
      'gloss ' || p_expression, p_correct[attempt], now() - interval '1 day' + attempt * interval '1 minute'
    );
  end loop;
end;
$$;

create function pg_temp.lesson_expressions(p_lesson_id uuid)
returns text[]
language sql
as $$
  select array_agg(distinct entries.expression order by entries.expression)
  from public.lesson_questions as questions
  join public.vocabulary_entries as bridge on bridge.id = questions.vocabulary_entry_id and bridge.learner_id = questions.learner_id
  join public.learning_vocabulary_entries as entries on entries.id = bridge.learning_vocabulary_entry_id and entries.learner_id = bridge.learner_id
  where questions.lesson_id = p_lesson_id;
$$;

grant execute on function pg_temp.lesson_expressions(uuid) to authenticated;

set local role authenticated;
select set_config('app.lesson_min_questions', '8', true);
select set_config('app.lesson_max_questions', '8', true);

select set_config('request.jwt.claim.sub', '27300000-0000-0000-0000-000000000001', true);
select public.create_learning_language('es');
select set_config('test.first_ll', (select id::text from public.learning_languages where learner_id = auth.uid() and language_tag = 'es'), true);
select public.capture_learning_language_entry(current_setting('test.first_ll')::uuid, 'en', 'palabra' || lpad(number::text, 2, '0'), 'gloss palabra' || lpad(number::text, 2, '0'))
from generate_series(1, 20) as number;

set local role postgres;
select pg_temp.seed_attempts('27300000-0000-0000-0000-000000000001', 'palabra01', array[true, true, true, true]);
select pg_temp.seed_attempts('27300000-0000-0000-0000-000000000001', 'palabra02', array[true, true, true, true]);
select pg_temp.seed_attempts('27300000-0000-0000-0000-000000000001', 'palabra03', array[false, true, true, true, true]);
select pg_temp.seed_attempts('27300000-0000-0000-0000-000000000001', 'palabra04', array[true, true, true, true, true]);
select pg_temp.seed_attempts('27300000-0000-0000-0000-000000000001', 'palabra05', array[true, true, true, true, true, true]);
set local role authenticated;

select set_config('test.first_lesson', (public.start_or_resume_vocabulary_lesson(current_setting('test.first_ll')::uuid)->>'id'), true);

select ok(
  pg_temp.lesson_expressions(current_setting('test.first_lesson')::uuid) @> array['palabra01', 'palabra02', 'palabra03'],
  'a Lesson includes Senses one correct answer away from Learned even when never-practised Senses outnumber the Lesson'
);
select ok(
  not pg_temp.lesson_expressions(current_setting('test.first_lesson')::uuid) && array['palabra04', 'palabra05'],
  'Learned Senses wait behind Senses that are not Learned yet'
);
select is(
  cardinality(pg_temp.lesson_expressions(current_setting('test.first_lesson')::uuid)),
  8,
  'never-practised Senses fill the rest of the Lesson'
);

select set_config('request.jwt.claim.sub', '27300000-0000-0000-0000-000000000002', true);
select public.create_learning_language('es');
select set_config('test.second_ll', (select id::text from public.learning_languages where learner_id = auth.uid() and language_tag = 'es'), true);
select public.capture_learning_language_entry(current_setting('test.second_ll')::uuid, 'en', 'palabra' || lpad(number::text, 2, '0'), 'gloss palabra' || lpad(number::text, 2, '0'))
from generate_series(1, 20) as number;

set local role postgres;
select pg_temp.seed_attempts('27300000-0000-0000-0000-000000000002', 'palabra01', array[true, true, true, true]);
select pg_temp.seed_attempts('27300000-0000-0000-0000-000000000002', 'palabra02', array[true, true, true, true]);
select pg_temp.seed_attempts('27300000-0000-0000-0000-000000000002', 'palabra03', array[true, true, true]);
select pg_temp.seed_attempts('27300000-0000-0000-0000-000000000002', 'palabra04', array[true]);
select pg_temp.seed_attempts('27300000-0000-0000-0000-000000000002', 'palabra05', array[true]);
set local role authenticated;

select set_config('test.second_lesson', (public.start_or_resume_vocabulary_lesson(current_setting('test.second_ll')::uuid)->>'id'), true);

select ok(
  pg_temp.lesson_expressions(current_setting('test.second_lesson')::uuid) @> array['palabra01', 'palabra02', 'palabra03'],
  'the Senses with the longest Practice Streaks take the finishing places first'
);
select ok(
  not pg_temp.lesson_expressions(current_setting('test.second_lesson')::uuid) && array['palabra04', 'palabra05'],
  'at most a third of the Lesson goes to finishing Practice Streaks'
);

select * from finish();
rollback;
