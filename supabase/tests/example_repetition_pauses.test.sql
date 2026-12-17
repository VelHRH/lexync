begin;

select plan(11);

select set_config('app.lesson_min_questions', '2', true);
select set_config('app.lesson_max_questions', '2', true);

insert into auth.users (id) values
  ('31900000-0000-0000-0000-000000000001'),
  ('31900000-0000-0000-0000-000000000002'),
  ('31900000-0000-0000-0000-000000000003');

create temporary table started_lessons (
  learner text not null,
  position integer not null,
  expression text not null,
  example text,
  is_cloze boolean not null
) on commit drop;
grant select, insert on started_lessons to authenticated;

create function pg_temp.start_and_discard(p_learner text, p_position integer)
returns void
language plpgsql
as $$
declare
  started_lesson_id uuid;
begin
  started_lesson_id := (public.start_or_resume_vocabulary_lesson(
    (select id from public.learning_languages where learner_id = auth.uid())
  ) ->> 'id')::uuid;

  insert into started_lessons (learner, position, expression, example, is_cloze)
  select p_learner, p_position, entries.expression, examples.text, questions.cloze_example_id is not null
  from public.lesson_questions as questions
  join public.vocabulary_entries as entries on entries.id = questions.vocabulary_entry_id and entries.learner_id = questions.learner_id
  left join public.examples on examples.id = coalesce(questions.cloze_example_id, questions.revealed_example_id) and examples.learner_id = questions.learner_id
  where questions.lesson_id = started_lesson_id;

  perform public.discard_lesson(started_lesson_id);
end;
$$;

create function pg_temp.shown(p_learner text, p_position integer, p_expression text)
returns text
language sql
as $$
  select example
  from started_lessons
  where learner = p_learner and position = p_position and expression = p_expression;
$$;

create function pg_temp.capture(p_expression text, p_examples text[], p_translations text[])
returns void
language plpgsql
as $$
declare
  captured_sense_id uuid;
  example_index integer;
begin
  for example_index in 1..cardinality(p_examples) loop
    captured_sense_id := (public.capture_learning_language_entry(
      (select id from public.learning_languages where learner_id = auth.uid()),
      'en',
      p_expression,
      'gloss ' || p_expression,
      p_examples[example_index],
      captured_sense_id,
      false,
      p_translations[example_index]
    ) ->> 'senseId')::uuid;
  end loop;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '31900000-0000-0000-0000-000000000001', true);

select public.create_learning_language('es');
select pg_temp.capture('casa', array['Una casa roja.', 'Una casa azul.', 'Una casa verde.'], array[null, null, null]);
select pg_temp.capture('perro', array['El perro come.', 'El perro duerme.'], array['The dog eats.', null]);

select pg_temp.start_and_discard('rotation', 1);
select pg_temp.start_and_discard('rotation', 2);
select pg_temp.start_and_discard('rotation', 3);
select pg_temp.start_and_discard('rotation', 4);

select is(
  (select count(*) from started_lessons where learner = 'rotation' and is_cloze),
  4::bigint,
  'each Lesson shows one of the paused-aware Examples as a cloze sentence'
);

select is(
  pg_temp.shown('rotation', 2, 'perro'),
  'El perro duerme.',
  'an Example shown in the previous Lesson waits while an unpaused Example of the Sense is shown'
);

select is(
  (select count(distinct example) from started_lessons where learner = 'rotation' and position between 1 and 3 and expression = 'casa'),
  3::bigint,
  'a Sense with enough Examples shows a different unpaused Example in each Lesson'
);

select is(
  pg_temp.shown('rotation', 3, 'perro'),
  'El perro come.',
  'a Sense whose Examples are all paused still gets the Example shown longest ago'
);

select is(
  pg_temp.shown('rotation', 4, 'casa'),
  pg_temp.shown('rotation', 1, 'casa'),
  'an Example shown in Lesson k is unpaused again from Lesson k+3'
);

select is(
  pg_temp.shown('rotation', 4, 'perro'),
  'El perro duerme.',
  'among paused Examples, the one shown longest ago is shown'
);

select set_config('request.jwt.claim.sub', '31900000-0000-0000-0000-000000000002', true);

select public.create_learning_language('es');
select pg_temp.capture('sol', array['El sol brilla.', 'El sol sale.'], array['The sun shines.', null]);
select pg_temp.capture('luna', array['La luna sale.'], array[null]);

select pg_temp.start_and_discard('setting', 1);

select set_config('app.lesson_example_pause', '1', true);
select pg_temp.start_and_discard('setting', 2);
select set_config('app.lesson_example_pause', '', true);

select is(
  pg_temp.shown('setting', 2, 'sol'),
  'El sol brilla.',
  'the Example pause length is read from database settings'
);

select set_config('request.jwt.claim.sub', '31900000-0000-0000-0000-000000000003', true);

select public.create_learning_language('es');
select pg_temp.capture('uno', array['Solo uno.'], array[null]);
select pg_temp.capture('dos', array['Solo dos.'], array[null]);

set local role postgres;

insert into public.examples (id, learner_id, text)
values ('31900000-0000-0000-0000-0000000000e1', '31900000-0000-0000-0000-000000000003', 'Uno y dos.');

insert into public.sense_examples (learner_id, sense_id, example_id)
select senses.learner_id, senses.id, '31900000-0000-0000-0000-0000000000e1'
from public.senses
join public.vocabulary_entries as entries on entries.id = senses.vocabulary_entry_id and entries.learner_id = senses.learner_id
where senses.learner_id = '31900000-0000-0000-0000-000000000003';

with seeded_lesson as (
  insert into public.lessons (learner_id, learning_language_id, status, completed_at, correct_count, total_count)
  select learner_id, id, 'completed', now(), 0, 1
  from public.learning_languages
  where learner_id = '31900000-0000-0000-0000-000000000003'
  returning id, learner_id
)
insert into public.lesson_questions (
  lesson_id, learner_id, sense_id, ordinal, prompt, question_type, direction, answer_language_tag,
  choices, correct_answer, revealed_example, revealed_example_id
)
select seeded_lesson.id, seeded_lesson.learner_id, senses.id, 1, 'uno', 'translation', 'recognition', 'en',
  array['gloss uno', 'gloss dos'], 'gloss uno', 'Uno y dos.', '31900000-0000-0000-0000-0000000000e1'
from seeded_lesson
join public.senses on senses.learner_id = seeded_lesson.learner_id
join public.vocabulary_entries as entries on entries.id = senses.vocabulary_entry_id and entries.learner_id = senses.learner_id
where entries.expression = 'uno';

set local role authenticated;

select pg_temp.start_and_discard('shared', 2);

select is(
  array[pg_temp.shown('shared', 2, 'uno'), pg_temp.shown('shared', 2, 'dos')],
  array['Solo uno.', 'Solo dos.'],
  'an Example linked to several Senses is paused for all of them once shown'
);

select is(
  (select count(*) from public.example_lesson_showings),
  3::bigint,
  'a Learner reads only their own Example showings'
);

select throws_ok(
  $$insert into public.example_lesson_showings (learner_id, example_id, last_shown_lesson_ordinal) values (auth.uid(), gen_random_uuid(), 1)$$,
  '42501',
  null,
  'a Learner cannot write Example showings directly'
);

select is(
  (select count(*) from started_lessons where example is null),
  0::bigint,
  'every Lesson Question shows an Example'
);

select * from finish();
rollback;
