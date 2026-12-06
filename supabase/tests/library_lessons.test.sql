begin;

select plan(18);

insert into auth.users (id)
values
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1'),
  ('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select public.create_learning_language('es');

create temporary table spanish on commit drop as
select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'es';
grant select on spanish to authenticated;

select public.capture_learning_language_entry((select id from spanish), 'en', expression, translation)
from (values ('casa', 'house'), ('perro', 'dog'), ('gato', 'cat'), ('libro', 'book')) as words(expression, translation);

select public.create_library((select id from spanish), 'Travel', 'en');

create temporary table travel on commit drop as
select id from public.libraries where learner_id = auth.uid() and name = 'Travel';
grant select on travel to authenticated;

create temporary table default_library on commit drop as
select id from public.libraries where learner_id = auth.uid() and is_default;
grant select on default_library to authenticated;

select public.capture_learning_language_entry((select id from spanish), 'en', expression, translation, null, null, false, null, (select id from travel))
from (values ('tren', 'train'), ('avión', 'plane'), ('billete', 'ticket'), ('maleta', 'suitcase'), ('playa', 'beach'), ('hotel', 'hotel'), ('mapa', 'map')) as words(expression, translation);

select throws_ok(
  format($$select public.start_or_resume_vocabulary_lesson(%L, null, %L)$$, (select id from spanish), (select id from travel)),
  'P0001',
  'A Library needs at least eight Vocabulary Entries to practise. Add 1 more.',
  'a Library with too few entries cannot start a scoped Lesson'
);

select public.capture_learning_language_entry((select id from spanish), 'en', 'puerto', 'harbour', null, null, false, null, (select id from travel));

select throws_ok(
  format($$select public.start_or_resume_vocabulary_lesson(%L, null, gen_random_uuid())$$, (select id from spanish)),
  'P0001',
  'Library is unavailable.',
  'a Lesson cannot be scoped to an unknown Library'
);

select public.create_collection((select id from spanish), 'Animals', (select id from default_library));

select throws_ok(
  format(
    $$select public.start_or_resume_vocabulary_lesson(%L, %L, %L)$$,
    (select id from spanish),
    (select id from public.collections where name = 'Animals'),
    (select id from travel)
  ),
  'P0001',
  'A Lesson can be scoped to a Library or a Collection, not both.',
  'a Lesson takes at most one of the Library and Collection scopes'
);

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);
select public.create_learning_language('es');

select throws_ok(
  format(
    $$select public.start_or_resume_vocabulary_lesson(%L, null, %L)$$,
    (select id from public.learning_languages where learner_id = auth.uid()),
    (select id from travel)
  ),
  'P0001',
  'Library is unavailable.',
  'another Learner cannot practise someone else''s Library'
);

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

create temporary table library_lesson on commit drop as
select public.start_or_resume_vocabulary_lesson((select id from spanish), null, (select id from travel)) as payload;
grant select on library_lesson to authenticated;

select is(
  (select payload ->> 'library_id' from library_lesson),
  (select id::text from travel),
  'the Lesson payload records the Library scope'
);
select is(
  (select payload ->> 'library_name' from library_lesson),
  'Travel',
  'the Lesson payload names the Library'
);
select is(
  (select payload ->> 'collection_id' from library_lesson),
  null,
  'a Library-scoped Lesson has no Collection scope'
);
select is(
  (select library_id from public.lessons where id = (select (payload ->> 'id')::uuid from library_lesson)),
  (select id from travel),
  'the Library scope is stored on the Lesson'
);

select is(
  (
    select count(*)
    from public.lesson_questions
    join public.vocabulary_entries on vocabulary_entries.id = lesson_questions.vocabulary_entry_id
    where lesson_questions.lesson_id = (select (payload ->> 'id')::uuid from library_lesson)
      and vocabulary_entries.library_id <> (select id from travel)
  ),
  0::bigint,
  'every question in a Library-scoped Lesson comes from that Library'
);
select is(
  (
    select count(*)
    from public.lesson_questions
    cross join lateral unnest(lesson_questions.choices) as choice(text)
    where lesson_questions.lesson_id = (select (payload ->> 'id')::uuid from library_lesson)
      and choice.text in ('casa', 'house', 'perro', 'dog', 'gato', 'cat', 'libro', 'book')
  ),
  0::bigint,
  'no choice in a Library-scoped Lesson comes from another Library'
);
select ok(
  (select (payload ->> 'total_count')::integer >= 8 from library_lesson),
  'a Library-scoped Lesson draws a full set of questions from the Library'
);

create temporary table snapshot_questions on commit drop as
select id, prompt, choices
from public.lesson_questions
where lesson_id = (select (payload ->> 'id')::uuid from library_lesson);
grant select on snapshot_questions to authenticated;

select public.update_library((select id from travel), 'Holidays');

select is(
  (select public.start_or_resume_vocabulary_lesson((select id from spanish)) ->> 'id'),
  (select payload ->> 'id' from library_lesson),
  'starting again resumes the one active Lesson in the Learning Language'
);
select is(
  (select public.start_or_resume_vocabulary_lesson((select id from spanish)) ->> 'library_name'),
  'Holidays',
  'renaming the Library relabels but does not rescope the Lesson'
);

reset role;
update public.learning_vocabulary_entries
set library_id = (select id from default_library)
where library_id = (select id from travel)
  and expression in ('tren', 'avión', 'billete');
update public.vocabulary_entries
set library_id = (select id from default_library)
where library_id = (select id from travel)
  and expression in ('tren', 'avión', 'billete');
set local role authenticated;

select results_eq(
  format(
    $$select id, prompt, choices from public.lesson_questions where lesson_id = %L order by id$$,
    (select payload ->> 'id' from library_lesson)
  ),
  $$select id, prompt, choices from snapshot_questions order by id$$,
  'moving entries out of the Library leaves the Lesson in progress unchanged'
);

reset role;
update public.learning_vocabulary_entries
set library_id = (select id from default_library)
where library_id = (select id from travel);
update public.vocabulary_entries
set library_id = (select id from default_library)
where library_id = (select id from travel);
delete from public.libraries where id = (select id from travel);
set local role authenticated;

select is(
  (select status from public.lessons where id = (select (payload ->> 'id')::uuid from library_lesson)),
  'active',
  'deleting the Library keeps the Lesson in progress'
);
select results_eq(
  format(
    $$select id, prompt, choices from public.lesson_questions where lesson_id = %L order by id$$,
    (select payload ->> 'id' from library_lesson)
  ),
  $$select id, prompt, choices from snapshot_questions order by id$$,
  'deleting the Library leaves the Lesson''s questions unchanged'
);
select is(
  (select public.start_or_resume_vocabulary_lesson((select id from spanish)) ->> 'id'),
  (select payload ->> 'id' from library_lesson),
  'the Lesson stays resumable after its Library is deleted'
);
select is(
  (select library_id from public.lessons where id = (select (payload ->> 'id')::uuid from library_lesson)),
  null,
  'a deleted Library clears the Lesson''s scope reference'
);

select * from finish();
rollback;
