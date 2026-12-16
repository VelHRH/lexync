begin;

select plan(12);

select has_column('public', 'lesson_questions', 'revealed_example_id', 'a Lesson Question can reference the Example it revealed');
select has_column('public', 'lesson_questions', 'cloze_example_id', 'a Lesson Question can reference the Example its cloze sentence came from');

insert into auth.users (id) values ('31700000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claim.sub', '31700000-0000-0000-0000-000000000001', true);

select public.create_learning_language('es');
select set_config('test.ll', (select id::text from public.learning_languages where learner_id = auth.uid() and language_tag = 'es'), true);
select set_config('app.lesson_min_questions', '8', true);
select set_config('app.lesson_max_questions', '8', true);

select public.capture_learning_language_entry(current_setting('test.ll')::uuid, 'en', word, 'gloss ' || word, 'Esta frase contiene ' || word || '.')
from unnest(array['casa', 'perro', 'nube', 'libro', 'mesa', 'puerta', 'agua', 'camino']) as word;
select public.capture_learning_language_entry(current_setting('test.ll')::uuid, 'en', 'arbol', 'gloss arbol');

select set_config('test.lesson_id', (public.start_or_resume_vocabulary_lesson(current_setting('test.ll')::uuid)->>'id'), true);

select ok(
  (select count(*) from public.lesson_questions where lesson_id = current_setting('test.lesson_id')::uuid and question_type = 'cloze') > 0
    and (select count(*) from public.lesson_questions where lesson_id = current_setting('test.lesson_id')::uuid and question_type <> 'cloze' and revealed_example is not null) > 0,
  'the fixture produces both cloze and non-cloze Questions that reveal an Example'
);

select is(
  (
    select count(*)
    from public.lesson_questions as questions
    left join public.examples
      on examples.id = questions.revealed_example_id
      and examples.learner_id = questions.learner_id
    where questions.lesson_id = current_setting('test.lesson_id')::uuid
      and examples.text is distinct from questions.revealed_example
  ),
  0::bigint,
  'every Question references exactly the Example whose text it revealed, and none when it revealed nothing'
);

select is(
  (
    select count(*)
    from public.lesson_questions as questions
    where questions.lesson_id = current_setting('test.lesson_id')::uuid
      and questions.question_type = 'cloze'
      and (questions.cloze_example_id is null or questions.cloze_example_id <> questions.revealed_example_id)
  ),
  0::bigint,
  'a Cloze Question references the Example its cloze sentence came from'
);

select is(
  (
    select count(*)
    from public.lesson_questions as questions
    where questions.lesson_id = current_setting('test.lesson_id')::uuid
      and questions.question_type <> 'cloze'
      and questions.cloze_example_id is not null
  ),
  0::bigint,
  'a Question that is not a cloze references no cloze Example'
);

select set_config('test.deleted_question_id', (select id::text from public.lesson_questions where lesson_id = current_setting('test.lesson_id')::uuid and question_type = 'cloze' order by ordinal limit 1), true);
select set_config('test.deleted_question_snapshot', (select revealed_example from public.lesson_questions where id = current_setting('test.deleted_question_id')::uuid), true);
select set_config('test.deleted_question_prompt', (select prompt from public.lesson_questions where id = current_setting('test.deleted_question_id')::uuid), true);

set local role postgres;

delete from public.sense_examples
where example_id = (select revealed_example_id from public.lesson_questions where id = current_setting('test.deleted_question_id')::uuid);

select results_eq(
  $$select revealed_example_id, cloze_example_id, revealed_example, prompt from public.lesson_questions where id = current_setting('test.deleted_question_id')::uuid$$,
  $$values (null::uuid, null::uuid, current_setting('test.deleted_question_snapshot'), current_setting('test.deleted_question_prompt'))$$,
  'deleting the shown Example clears the references and keeps the Question and its snapshot intact'
);

set local role postgres;

insert into auth.users (id) values ('31701000-0000-0000-0000-000000000001');
insert into public.learning_languages (id, learner_id, language_tag)
values ('31701000-0000-0000-0000-000000000002', '31701000-0000-0000-0000-000000000001', 'es');
insert into public.lessons (id, learner_id, learning_language_id, status, created_at, completed_at, correct_count, total_count)
values ('31701000-0000-0000-0000-000000000003', '31701000-0000-0000-0000-000000000001', '31701000-0000-0000-0000-000000000002', 'completed', '2026-01-01T00:00:00Z', '2026-01-01T00:05:00Z', 0, 1);

select throws_ok(
  format(
    $$insert into public.lesson_questions (lesson_id, learner_id, ordinal, prompt, question_type, direction, answer_language_tag, choices, correct_answer, revealed_example, revealed_example_id) values ('31701000-0000-0000-0000-000000000003', '31701000-0000-0000-0000-000000000001', 1, 'foreign prompt', 'translation', 'recognition', 'en', array['a', 'b'], 'a', 'Esta frase contiene algo.', %L)$$,
    (select examples.id from public.examples where learner_id = '31700000-0000-0000-0000-000000000001' order by examples.id limit 1)
  ),
  '23503',
  null,
  'a Lesson Question cannot reference another Learner''s Example'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', '31701000-0000-0000-0000-000000000001', true);

select is(
  (select count(*) from public.lesson_questions where learner_id = '31700000-0000-0000-0000-000000000001'),
  0::bigint,
  'another Learner sees none of the Lesson Questions or the Examples they reference'
);

set local role postgres;

insert into auth.users (id) values ('31702000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claim.sub', '31702000-0000-0000-0000-000000000001', true);

select public.create_learning_language('es');
select public.create_learning_language('it');
select set_config('test.backfill_ll', (select id::text from public.learning_languages where learner_id = auth.uid() and language_tag = 'es'), true);
select set_config('test.other_ll', (select id::text from public.learning_languages where learner_id = auth.uid() and language_tag = 'it'), true);
select set_config('test.backfill_sense', (public.capture_learning_language_entry(current_setting('test.backfill_ll')::uuid, 'en', 'casa', 'house', 'La casa es grande.')->>'senseId'), true);
select public.capture_learning_language_entry(current_setting('test.other_ll')::uuid, 'en', 'casa', 'house', 'La casa è grande.');

set local role postgres;

insert into public.lessons (id, learner_id, learning_language_id, status, created_at, completed_at, correct_count, total_count)
values ('31702000-0000-0000-0000-000000000003', '31702000-0000-0000-0000-000000000001', current_setting('test.backfill_ll')::uuid, 'completed', '2026-01-01T00:00:00Z', '2026-01-01T00:05:00Z', 0, 4);

insert into public.lesson_questions (id, lesson_id, learner_id, sense_id, ordinal, prompt, question_type, direction, answer_language_tag, choices, correct_answer, revealed_example)
values
  ('31702000-0000-0000-0000-000000000011', '31702000-0000-0000-0000-000000000003', '31702000-0000-0000-0000-000000000001', current_setting('test.backfill_sense')::uuid, 1, 'casa', 'translation', 'recognition', 'en', array['house', 'dog'], 'house', 'La casa es grande.'),
  ('31702000-0000-0000-0000-000000000012', '31702000-0000-0000-0000-000000000003', '31702000-0000-0000-0000-000000000001', current_setting('test.backfill_sense')::uuid, 2, 'house', 'translation', 'recall', 'en', array['casa', 'perro'], 'casa', 'La casa fue grande.'),
  ('31702000-0000-0000-0000-000000000013', '31702000-0000-0000-0000-000000000003', '31702000-0000-0000-0000-000000000001', current_setting('test.backfill_sense')::uuid, 3, 'casa', 'translation', 'recognition', 'en', array['house', 'dog'], 'house', 'La casa è grande.'),
  ('31702000-0000-0000-0000-000000000014', '31702000-0000-0000-0000-000000000003', '31702000-0000-0000-0000-000000000001', current_setting('test.backfill_sense')::uuid, 4, 'casa', 'translation', 'recognition', 'en', array['house', 'dog'], 'house', null);

insert into public.lesson_questions (id, lesson_id, learner_id, sense_id, ordinal, prompt, question_type, choices, choice_vocabulary_entry_ids, correct_answer, revealed_example)
select '31702000-0000-0000-0000-000000000015', '31702000-0000-0000-0000-000000000003', '31702000-0000-0000-0000-000000000001', current_setting('test.backfill_sense')::uuid, 5, 'La ____ es grande.', 'cloze', array['casa', 'perro'], array[vocabulary_entry_id, vocabulary_entry_id], 'casa', 'La casa es grande.'
from public.senses
where id = current_setting('test.backfill_sense')::uuid;

select public.backfill_lesson_question_example_references();

select set_config('test.backfill_example', (select examples.id::text from public.examples where learner_id = '31702000-0000-0000-0000-000000000001' and text = 'La casa es grande.'), true);

select results_eq(
  $$select id, revealed_example_id, cloze_example_id from public.lesson_questions where lesson_id = '31702000-0000-0000-0000-000000000003' order by ordinal$$,
  $$values
    ('31702000-0000-0000-0000-000000000011'::uuid, current_setting('test.backfill_example')::uuid, null::uuid),
    ('31702000-0000-0000-0000-000000000012'::uuid, null::uuid, null::uuid),
    ('31702000-0000-0000-0000-000000000013'::uuid, null::uuid, null::uuid),
    ('31702000-0000-0000-0000-000000000014'::uuid, null::uuid, null::uuid),
    ('31702000-0000-0000-0000-000000000015'::uuid, current_setting('test.backfill_example')::uuid, current_setting('test.backfill_example')::uuid)$$,
  'the backfill references the matching Example of the same Learner and Learning Language, sets the cloze reference on Cloze Questions, and leaves edited, other-language and Example-less snapshots unreferenced'
);

select results_eq(
  $$select revealed_example from public.lesson_questions where lesson_id = '31702000-0000-0000-0000-000000000003' order by ordinal$$,
  $$values ('La casa es grande.'), ('La casa fue grande.'), ('La casa è grande.'), (null), ('La casa es grande.')$$,
  'the backfill leaves every snapshot unchanged'
);

insert into public.examples (id, learner_id, text, created_at)
values ('31702000-0000-0000-0000-000000000021', '31702000-0000-0000-0000-000000000001', 'La casa  es grande.', now() + interval '1 minute');
insert into public.sense_examples (learner_id, sense_id, example_id)
values ('31702000-0000-0000-0000-000000000001', current_setting('test.backfill_sense')::uuid, '31702000-0000-0000-0000-000000000021');
update public.lesson_questions
set revealed_example_id = '31702000-0000-0000-0000-000000000021', cloze_example_id = '31702000-0000-0000-0000-000000000021'
where id = '31702000-0000-0000-0000-000000000015';

select public.merge_duplicate_examples('31702000-0000-0000-0000-000000000001', array['31702000-0000-0000-0000-000000000021'::uuid]);

select results_eq(
  $$select revealed_example_id, cloze_example_id from public.lesson_questions where id = '31702000-0000-0000-0000-000000000015'$$,
  $$values (current_setting('test.backfill_example')::uuid, current_setting('test.backfill_example')::uuid)$$,
  'merging a duplicate Example moves its Lesson Question references to the surviving Example'
);

select * from finish();
rollback;
