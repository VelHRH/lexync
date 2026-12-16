begin;

select plan(19);

insert into auth.users (id) values
  ('31600000-0000-0000-0000-000000000001'),
  ('31600000-0000-0000-0000-000000000002');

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

set local role authenticated;
select set_config('request.jwt.claim.sub', '31600000-0000-0000-0000-000000000001', true);

select public.create_learning_language('es');

create temporary table spanish on commit drop as
select id from public.learning_languages where learner_id = auth.uid();
grant select on spanish to authenticated;

select public.capture_learning_language_entry((select id from spanish), 'en', expression, 'gloss ' || expression)
from unnest(array['casa', 'perro', 'gato', 'libro', 'mesa', 'silla', 'agua', 'pan', 'leche']) as expression;

select public.create_collection((select id from spanish), 'Home', (select id from public.libraries where learner_id = auth.uid() and is_default));

select public.add_collection_membership(
  (select id from public.collections where name = 'Home'),
  entries.id
)
from public.learning_vocabulary_entries as entries
where entries.learner_id = auth.uid();

set local role postgres;
select pg_temp.seed_attempts('31600000-0000-0000-0000-000000000001', 'casa', array[true, true, true, true, true]);
select pg_temp.seed_attempts('31600000-0000-0000-0000-000000000001', 'perro', array[true, true, true, true, true]);
set local role authenticated;

select is(public.include_learned_senses(), true, 'Learned words are included in Lessons by default');

select is(
  public.vocabulary_lesson_readiness((select id from spanish)),
  jsonb_build_object('eligible_sense_count', 9, 'required_sense_count', 2, 'includes_learned_senses', true),
  'with Learned words included, every Sense is eligible and two are enough'
);

select is(
  (public.collection_practice_readiness((select id from spanish)) -> 'collections' -> 0 ->> 'can_practise')::boolean,
  true,
  'with Learned words included, the Collection can be practised'
);

select public.set_include_learned_senses(false);

select is(public.include_learned_senses(), false, 'the Learner can exclude Learned words');

select is(
  public.vocabulary_lesson_readiness((select id from spanish)),
  jsonb_build_object('eligible_sense_count', 7, 'required_sense_count', 8, 'includes_learned_senses', false),
  'with Learned words excluded, Learned Senses are not eligible and a full Lesson is required'
);

select is(
  public.collection_practice_readiness((select id from spanish)) -> 'collections' -> 0 -> 'can_practise',
  'false'::jsonb,
  'with too few unlearned Senses, the Collection is not advertised as practisable'
);

select is(
  public.collection_practice_readiness((select id from spanish)) -> 'collections' -> 0 -> 'eligible_sense_count',
  '7'::jsonb,
  'Collection readiness counts only unlearned Senses'
);

select throws_ok(
  format($$select public.start_or_resume_vocabulary_lesson(%L)$$, (select id from spanish)),
  'P0001',
  'There are not enough words for a Lesson of at least 8 questions. Add more words, or include Learned words in Settings.',
  'a Learning Language Lesson refuses to start without enough unlearned Senses'
);

select throws_ok(
  format($$select public.start_or_resume_vocabulary_lesson(%L, %L)$$, (select id from spanish), (select id from public.collections where name = 'Home')),
  'P0001',
  'There are not enough words for a Lesson of at least 8 questions. Add more words, or include Learned words in Settings.',
  'a Collection Lesson refuses to start without enough unlearned Senses'
);

select throws_ok(
  format($$select public.start_or_resume_vocabulary_lesson(%L, null, %L)$$, (select id from spanish), (select id from public.libraries where learner_id = auth.uid() and is_default)),
  'P0001',
  'There are not enough words for a Lesson of at least 8 questions. Add more words, or include Learned words in Settings.',
  'a Library Lesson refuses to start without enough unlearned Senses'
);

select is(
  (select count(*) from public.lessons where learner_id = auth.uid() and status = 'active'),
  0::bigint,
  'a refused start leaves no active Lesson behind'
);

select public.capture_learning_language_entry((select id from spanish), 'en', expression, 'gloss ' || expression)
from unnest(array['sol', 'luna']) as expression;

select public.add_collection_membership(
  (select id from public.collections where name = 'Home'),
  entries.id
)
from public.learning_vocabulary_entries as entries
where entries.learner_id = auth.uid()
  and entries.expression in ('sol', 'luna');

select is(
  (public.collection_practice_readiness((select id from spanish)) -> 'collections' -> 0 ->> 'can_practise')::boolean,
  true,
  'with enough unlearned Senses, the Collection can be practised again'
);

create temporary table excluded_lesson on commit drop as
select (public.start_or_resume_vocabulary_lesson((select id from spanish)) ->> 'id')::uuid as id;
grant select on excluded_lesson to authenticated;

select ok(
  not (pg_temp.lesson_expressions((select id from excluded_lesson)) && array['casa', 'perro']),
  'a Lesson started with Learned words excluded never asks a Learned Sense'
);

select is(
  cardinality(pg_temp.lesson_expressions((select id from excluded_lesson))),
  (select total_count from public.lessons where id = (select id from excluded_lesson)),
  'the Lesson is filled from unlearned Senses only'
);

select public.discard_lesson((select id from excluded_lesson));

create temporary table collection_lesson on commit drop as
select (public.start_or_resume_vocabulary_lesson((select id from spanish), (select id from public.collections where name = 'Home')) ->> 'id')::uuid as id;
grant select on collection_lesson to authenticated;

select ok(
  not (pg_temp.lesson_expressions((select id from collection_lesson)) && array['casa', 'perro']),
  'a Collection Lesson started with Learned words excluded never asks a Learned Sense'
);

select public.discard_lesson((select id from collection_lesson));

select set_config('request.jwt.claim.sub', '31600000-0000-0000-0000-000000000002', true);

select is(public.include_learned_senses(), true, 'the preference belongs to one Learner and does not leak to another');

select is(
  (select count(*) from public.learner_lesson_preferences),
  0::bigint,
  'a Learner cannot read another Learner''s Lesson preference'
);

select set_config('request.jwt.claim.sub', '31600000-0000-0000-0000-000000000001', true);

select is(
  (select include_learned_senses from public.learner_lesson_preferences),
  false,
  'a Learner reads their own Lesson preference'
);

select public.set_include_learned_senses(true);

select is(
  public.vocabulary_lesson_readiness((select id from spanish)) -> 'eligible_sense_count',
  '11'::jsonb,
  'switching Learned words back on makes Learned Senses eligible again'
);

select * from finish();
rollback;
