begin;

select plan(19);

insert into auth.users (id) values ('38400000-0000-0000-0000-000000000001');

create temporary table asked_questions (like public.lesson_questions) on commit drop;
grant all on asked_questions to authenticated;

set local role authenticated;
select set_config('app.lesson_min_questions', '8', true);
select set_config('app.lesson_max_questions', '8', true);
select set_config('request.jwt.claim.sub', '38400000-0000-0000-0000-000000000001', true);

select public.create_learning_language('es');
select set_config('test.ll', (select id::text from public.learning_languages where learner_id = auth.uid()), true);
select public.capture_learning_language_entry(current_setting('test.ll')::uuid, 'en', 'tema1', 'ordinary 1', 'Ordinary tema1 here.');
select set_config('test.ordinary', (select id::text from public.libraries where learner_id = auth.uid()), true);

select set_config('test.created', public.create_theme(
  current_setting('test.ll')::uuid,
  'travel',
  'Travel',
  'general_topic',
  '{"subtopic":"Airports","step":1}',
  (
    select jsonb_agg(jsonb_build_object(
      'expression', 'tema' || word,
      'translation', 'theme ' || word,
      'example', 'Theme tema' || word || ' here.'
    ))
    from generate_series(1, 9) as word
  )
)::text, true);
select set_config('test.theme_library', current_setting('test.created')::jsonb -> 'theme' ->> 'libraryId', true);
select set_config('test.theme_lesson', current_setting('test.created')::jsonb -> 'lesson' ->> 'id', true);

create function pg_temp.readiness()
returns integer
language sql
as $$
  select (public.vocabulary_lesson_readiness(current_setting('test.ll')::uuid) ->> 'eligible_sense_count')::integer;
$$;

create function pg_temp.theme_senses()
returns setof uuid
language sql
as $$
  select senses.id
  from public.senses
  join public.vocabulary_entries as bridge on bridge.id = senses.vocabulary_entry_id
  join public.learning_vocabulary_entries as entries on entries.id = bridge.learning_vocabulary_entry_id
  where entries.library_id = current_setting('test.theme_library')::uuid;
$$;

create function pg_temp.theme_entries()
returns setof uuid
language sql
as $$
  select bridge.id
  from public.vocabulary_entries as bridge
  join public.learning_vocabulary_entries as entries on entries.id = bridge.learning_vocabulary_entry_id
  where entries.library_id = current_setting('test.theme_library')::uuid;
$$;

set local role postgres;
update public.lessons set library_id = null where id = current_setting('test.theme_lesson')::uuid;
set local role authenticated;
select set_config('test.questions_before', (
  select jsonb_agg(jsonb_build_array(id, prompt, choices, sense_id) order by ordinal)::text
  from public.lesson_questions where lesson_id = current_setting('test.theme_lesson')::uuid
), true);
select is(
  public.start_or_resume_vocabulary_lesson(current_setting('test.ll')::uuid) ->> 'id',
  current_setting('test.theme_lesson'),
  'a language-wide Lesson in progress that asks Theme words is resumed'
);
select is(
  (
    select jsonb_agg(jsonb_build_array(id, prompt, choices, sense_id) order by ordinal)
    from public.lesson_questions where lesson_id = current_setting('test.theme_lesson')::uuid
  ),
  current_setting('test.questions_before')::jsonb,
  'a language-wide Lesson in progress keeps its questions'
);
select public.discard_lesson(current_setting('test.theme_lesson')::uuid);

select is(pg_temp.readiness(), 0, 'a word whose only possible choices are Theme words is not ready');
select throws_ok(
  format($$select public.start_or_resume_vocabulary_lesson(%L)$$, current_setting('test.ll')),
  'P0001',
  'At least two eligible Senses are required to start a Lesson.',
  'a language-wide Lesson is never filled with Theme words'
);

select public.capture_learning_language_entry(current_setting('test.ll')::uuid, 'en', 'casa' || word, 'ordinary ' || word, 'Ordinary casa' || word || ' here.')
from generate_series(2, 7) as word;
select is(pg_temp.readiness(), 7, 'readiness counts only the words outside Theme Libraries');

select public.set_include_learned_senses(false);
select throws_ok(
  format($$select public.start_or_resume_vocabulary_lesson(%L)$$, current_setting('test.ll')),
  'P0001',
  'There are not enough words for a Lesson of at least 8 questions. Add more words, or include Learned words in Settings.',
  'Theme words do not make up for a missing word when Learned words are excluded'
);
select public.set_include_learned_senses(true);

do $$
declare
  started_id uuid;
begin
  for round in 1..12 loop
    started_id := (public.start_or_resume_vocabulary_lesson(current_setting('test.ll')::uuid) ->> 'id')::uuid;
    insert into asked_questions select * from public.lesson_questions where lesson_id = started_id;
    perform public.discard_lesson(started_id);
  end loop;
end;
$$;

select is((select count(*) from asked_questions), 84::bigint, 'every language-wide Lesson asks each of the seven ready words');
select is(
  (select count(*) from asked_questions where sense_id in (select pg_temp.theme_senses())),
  0::bigint,
  'a language-wide Lesson never asks a Theme word, even one an ordinary Library also holds'
);
select ok(
  (select bool_or(question_type = 'cloze') and bool_or(direction = 'recognition') and bool_or(direction = 'recall') from asked_questions),
  'the Lessons cover Cloze, recognition and recall'
);
select is(
  (select count(*) from asked_questions where choice_sense_ids && array(select pg_temp.theme_senses())),
  0::bigint,
  'no translation choice comes from a Theme Library'
);
select is(
  (select count(*) from asked_questions where choice_vocabulary_entry_ids && array(select pg_temp.theme_entries())),
  0::bigint,
  'no Cloze choice comes from a Theme Library'
);
select is(
  (select count(*) from asked_questions where revealed_example like 'Theme %' or prompt like 'Theme %'),
  0::bigint,
  'no Example comes from a Theme Library'
);

select set_config('test.library_lesson', public.start_or_resume_vocabulary_lesson(current_setting('test.ll')::uuid, null, current_setting('test.theme_library')::uuid) ->> 'id', true);
select is(
  (select count(*) from public.lesson_questions where lesson_id = current_setting('test.library_lesson')::uuid and sense_id in (select pg_temp.theme_senses())),
  8::bigint,
  'a Lesson scoped to a Theme Library still asks its words'
);
select public.discard_lesson(current_setting('test.library_lesson')::uuid);

select public.create_collection(current_setting('test.ll')::uuid, 'Airport', current_setting('test.theme_library')::uuid);
select public.add_collection_membership((select id from public.collections where name = 'Airport'), id)
from public.learning_vocabulary_entries
where library_id = current_setting('test.theme_library')::uuid;
select is(
  public.collection_practice_readiness(current_setting('test.ll')::uuid) -> 'collections' -> 0 -> 'eligible_sense_count',
  '9'::jsonb,
  'a Collection in a Theme Library still counts its words'
);
select set_config('test.collection_lesson', public.start_or_resume_vocabulary_lesson(current_setting('test.ll')::uuid, (select id from public.collections where name = 'Airport')) ->> 'id', true);
select is(
  (select count(*) from public.lesson_questions where lesson_id = current_setting('test.collection_lesson')::uuid and sense_id in (select pg_temp.theme_senses())),
  8::bigint,
  'a Lesson scoped to a Collection in a Theme Library still asks its words'
);
select public.discard_lesson(current_setting('test.collection_lesson')::uuid);

select set_config('test.moved', (
  select id::text from public.learning_vocabulary_entries
  where library_id = current_setting('test.theme_library')::uuid and expression = 'tema9'
), true);
select lives_ok(
  $$select public.move_vocabulary_entry_to_library(current_setting('test.moved')::uuid, current_setting('test.ordinary')::uuid)$$,
  'a Theme word moves to an ordinary Library'
);
select is(pg_temp.readiness(), 8, 'a moved word counts towards a language-wide Lesson');
select set_config('test.moved_lesson', public.start_or_resume_vocabulary_lesson(current_setting('test.ll')::uuid) ->> 'id', true);
select is(
  (
    select count(*)
    from public.lesson_questions as questions
    join public.vocabulary_entries as bridge on bridge.id = questions.vocabulary_entry_id
    where questions.lesson_id = current_setting('test.moved_lesson')::uuid
      and bridge.learning_vocabulary_entry_id = current_setting('test.moved')::uuid
  ),
  1::bigint,
  'a moved word is asked in a language-wide Lesson'
);
select is(
  (select count(*) from public.lesson_questions where lesson_id = current_setting('test.moved_lesson')::uuid),
  8::bigint,
  'the Lesson asks as many words as readiness counted'
);

select * from finish();
rollback;
