begin;

select plan(11);

select set_config('app.lesson_min_questions', '2', true);
select set_config('app.lesson_max_questions', '2', true);

insert into auth.users (id) values
  ('31800000-0000-0000-0000-000000000001'),
  ('31800000-0000-0000-0000-000000000002');

create function pg_temp.seed_lesson(p_learner_id uuid, p_source text, p_expressions text[], p_correct boolean)
returns void
language plpgsql
as $$
declare
  seeded_lesson_id uuid := gen_random_uuid();
  seeded_question_id uuid;
  seeded_sense_id uuid;
  seeded_learning_language_id uuid;
  seeded_ordinal integer := 0;
  seeded_expression text;
begin
  select learning_languages.id into seeded_learning_language_id
  from public.learning_languages
  where learning_languages.learner_id = p_learner_id;

  insert into public.lessons (id, learner_id, learning_language_id, status, completed_at, correct_count, total_count, source)
  values (seeded_lesson_id, p_learner_id, seeded_learning_language_id, 'completed', now(), 0, cardinality(p_expressions), p_source);

  foreach seeded_expression in array p_expressions loop
    seeded_ordinal := seeded_ordinal + 1;
    seeded_question_id := gen_random_uuid();

    select senses.id into seeded_sense_id
    from public.senses
    join public.vocabulary_entries as bridge on bridge.id = senses.vocabulary_entry_id and bridge.learner_id = senses.learner_id
    join public.learning_vocabulary_entries as entries on entries.id = bridge.learning_vocabulary_entry_id and entries.learner_id = bridge.learner_id
    where entries.learner_id = p_learner_id
      and entries.expression = seeded_expression;

    insert into public.lesson_questions (
      id, lesson_id, learner_id, sense_id, ordinal, prompt, question_type, direction, answer_language_tag,
      choices, selected_answer, correct_answer, is_correct, answered_at
    )
    values (
      seeded_question_id, seeded_lesson_id, p_learner_id, seeded_sense_id, seeded_ordinal, seeded_expression, 'translation', 'recognition', 'en',
      array['gloss ' || seeded_expression, 'other'],
      case when p_correct then 'gloss ' || seeded_expression else 'other' end,
      'gloss ' || seeded_expression, p_correct, now()
    );

    insert into public.lesson_attempts (
      lesson_id, question_id, learner_id, sense_id, question_type, direction, selected_answer, correct_answer, is_correct, answered_at
    )
    values (
      seeded_lesson_id, seeded_question_id, p_learner_id, seeded_sense_id, 'translation', 'recognition',
      case when p_correct then 'gloss ' || seeded_expression else 'other' end,
      'gloss ' || seeded_expression, p_correct, now()
    );
  end loop;
end;
$$;

create function pg_temp.lesson_expressions(p_lesson_id uuid)
returns text[]
language sql
as $$
  select coalesce(array_agg(distinct entries.expression order by entries.expression), array[]::text[])
  from public.lesson_questions as questions
  join public.vocabulary_entries as bridge on bridge.id = questions.vocabulary_entry_id and bridge.learner_id = questions.learner_id
  join public.learning_vocabulary_entries as entries on entries.id = bridge.learning_vocabulary_entry_id and entries.learner_id = bridge.learner_id
  where questions.lesson_id = p_lesson_id;
$$;

create temporary table started_lessons (
  learner text not null,
  position integer not null,
  expressions text[] not null
) on commit drop;
grant select, insert on started_lessons to authenticated;

create function pg_temp.start_and_discard(p_learner text, p_position integer, p_collection_id uuid default null, p_library_id uuid default null)
returns text[]
language plpgsql
as $$
declare
  started_lesson_id uuid;
  started_expressions text[];
begin
  started_lesson_id := (public.start_or_resume_vocabulary_lesson(
    (select id from public.learning_languages where learner_id = auth.uid()),
    p_collection_id,
    p_library_id
  ) ->> 'id')::uuid;
  started_expressions := pg_temp.lesson_expressions(started_lesson_id);
  insert into started_lessons (learner, position, expressions) values (p_learner, p_position, started_expressions);
  perform public.discard_lesson(started_lesson_id);
  return started_expressions;
end;
$$;

create function pg_temp.shown(p_learner text, p_positions integer[])
returns text[]
language sql
as $$
  select coalesce(array_agg(distinct expression order by expression), array[]::text[])
  from started_lessons, unnest(started_lessons.expressions) as expression
  where started_lessons.learner = p_learner
    and started_lessons.position = any(p_positions);
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '31800000-0000-0000-0000-000000000001', true);

select public.create_learning_language('es');

select public.capture_learning_language_entry((select id from public.learning_languages where learner_id = auth.uid()), 'en', expression, 'gloss ' || expression)
from unnest(array['casa', 'perro', 'gato', 'libro', 'mesa', 'silla', 'agua', 'pan', 'leche', 'sol']) as expression;

select public.create_collection(
  (select id from public.learning_languages where learner_id = auth.uid()),
  'Everything',
  (select id from public.libraries where learner_id = auth.uid() and is_default)
);

select public.add_collection_membership((select id from public.collections where name = 'Everything'), entries.id)
from public.learning_vocabulary_entries as entries
where entries.learner_id = auth.uid();

set local role postgres;
select pg_temp.seed_lesson('31800000-0000-0000-0000-000000000001', 'dynamic', array['casa', 'perro'], false);
set local role authenticated;

select pg_temp.start_and_discard('new', 2, (select id from public.collections where name = 'Everything'));
select pg_temp.start_and_discard('new', 3);
select pg_temp.start_and_discard('new', 4);
select pg_temp.start_and_discard('new', 5);

select ok(
  not (pg_temp.shown('new', array[2, 3, 4, 5]) && array['casa', 'perro']),
  'new Senses shown in a Dynamic Lesson wait five Lessons before a Vocabulary Lesson asks them again'
);

select is(
  cardinality(pg_temp.shown('new', array[2, 3, 4, 5])),
  8,
  'Senses shown in a discarded Lesson, of any scope, wait before they are asked again'
);

select set_config('app.lesson_sense_pause_new_or_learned', '4', true);

select is(
  pg_temp.start_and_discard('new', 6),
  pg_temp.shown('new', array[2]),
  'the new or Learned pause length is read from database settings'
);

select set_config('app.lesson_sense_pause_new_or_learned', '', true);

select is(
  pg_temp.start_and_discard('new', 7),
  array['casa', 'perro'],
  'a new Sense shown in Lesson k is unpaused from Lesson k+5 and comes before paused Senses'
);

select set_config('app.lesson_sense_pause_new_or_learned', '50', true);

select is(
  pg_temp.start_and_discard('new', 8),
  pg_temp.shown('new', array[3]),
  'when every Sense is paused, the Lesson still starts with the Senses shown longest ago'
);

select set_config('app.lesson_sense_pause_new_or_learned', '', true);

select set_config('request.jwt.claim.sub', '31800000-0000-0000-0000-000000000002', true);

select public.create_learning_language('es');

select public.capture_learning_language_entry((select id from public.learning_languages where learner_id = auth.uid()), 'en', expression, 'gloss ' || expression)
from unnest(array['uno', 'dos', 'tres', 'cuatro']) as expression;

set local role postgres;
select pg_temp.seed_lesson('31800000-0000-0000-0000-000000000002', 'vocabulary', array['uno', 'dos', 'tres', 'cuatro'], true);
set local role authenticated;

select is(
  cardinality(pg_temp.start_and_discard('practice', 2)),
  2,
  'a regular Lesson never refuses to start because every Sense is paused'
);

select is(
  pg_temp.start_and_discard('practice', 3),
  array(select expression from unnest(array['cuatro', 'dos', 'tres', 'uno']) as expression where not expression = any(pg_temp.shown('practice', array[2])) order by expression),
  'a Sense in practice shown in the previous Lesson waits while Senses unpaused after two Lessons are asked'
);

select is(
  pg_temp.start_and_discard('practice', 4),
  pg_temp.shown('practice', array[2]),
  'a Sense in practice shown in Lesson k is unpaused from Lesson k+2'
);

select public.capture_learning_language_entry((select id from public.learning_languages where learner_id = auth.uid()), 'en', expression, 'gloss ' || expression)
from unnest(array['cinco', 'seis', 'siete', 'ocho']) as expression;

select set_config('app.lesson_sense_pause_in_practice', '3', true);

select ok(
  not (
    pg_temp.start_and_discard('practice', 5, null, (select id from public.libraries where learner_id = auth.uid() and is_default))
    && array['cuatro', 'dos', 'tres', 'uno']
  ),
  'the in-practice pause length is read from database settings and applies to a Library Lesson'
);

select set_config('app.lesson_sense_pause_in_practice', '', true);

select set_config('request.jwt.claim.sub', '31800000-0000-0000-0000-000000000001', true);

select is(
  (select count(*) from public.sense_lesson_showings),
  10::bigint,
  'a Learner reads only their own Sense showings'
);

select throws_ok(
  $$insert into public.sense_lesson_showings (learner_id, sense_id, last_shown_lesson_ordinal) values (auth.uid(), gen_random_uuid(), 1)$$,
  '42501',
  null,
  'a Learner cannot write Sense showings directly'
);

select * from finish();
rollback;
