begin;

select plan(10);

insert into auth.users (id)
values
  ('e5e5e5e5-e5e5-e5e5-e5e5-e5e5e5e5e5e5'),
  ('f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6');

insert into public.theme_access (learner_id)
values ('e5e5e5e5-e5e5-e5e5-e5e5-e5e5e5e5e5e5');

create temporary table theme_entries on commit drop as
select jsonb_agg(jsonb_build_object(
  'expression', expression,
  'translation', translation,
  'example', expression || ' aquí.'
) order by ordinal) as entries
from (values
  (1, 'maleta', 'suitcase'),
  (2, 'vuelo', 'flight'),
  (3, 'billete', 'ticket'),
  (4, 'frontera', 'border'),
  (5, 'equipaje', 'luggage'),
  (6, 'aduana', 'customs'),
  (7, 'pasaporte', 'passport'),
  (8, 'andén', 'platform')
) as words(ordinal, expression, translation);
grant select on theme_entries to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e5e5e5e5-e5e5-e5e5-e5e5-e5e5e5e5e5e5', true);

select public.create_learning_language('es');
select public.create_learning_language('it');

create temporary table languages on commit drop as
select id, language_tag from public.learning_languages where learner_id = auth.uid();
grant select on languages to authenticated;

select is(
  public.theme_continuation((select id from languages where language_tag = 'es')),
  null,
  'no Theme in the Learning Language means nothing to continue'
);

create temporary table travel on commit drop as
select public.create_theme(
  (select id from languages where language_tag = 'es'),
  'travel', 'Travel', 'general_topic', '{"subtopic":"Airports","step":1}', (select entries from theme_entries)
) as payload;
grant select on travel to authenticated;

select is(
  public.theme_continuation((select id from languages where language_tag = 'es')),
  jsonb_build_object(
    'id', (select payload -> 'theme' ->> 'id' from travel),
    'name', 'Travel',
    'libraryId', (select payload -> 'theme' ->> 'libraryId' from travel),
    'sourceKind', 'general_topic',
    'sourcePosition', '{"subtopic":"Airports","step":1}'::jsonb,
    'activeLessonId', (select payload -> 'lesson' ->> 'id' from travel)
  ),
  'the Theme whose Lesson is active is continued, naming its Source Position and active Lesson'
);

reset role;
update public.lessons set status = 'completed', completed_at = now() - interval '4 hours', created_at = now() - interval '4 hours' where id = (select payload -> 'lesson' ->> 'id' from travel)::uuid;
set local role authenticated;

create temporary table food on commit drop as
select public.create_theme(
  (select id from languages where language_tag = 'es'),
  'food', 'Food', 'general_topic', '{"subtopic":"Markets","step":1}', (select entries from theme_entries)
) as payload;
grant select on food to authenticated;
reset role;
update public.lessons set status = 'completed', completed_at = now() - interval '3 hours', created_at = now() - interval '3 hours' where id = (select payload -> 'lesson' ->> 'id' from food)::uuid;
set local role authenticated;

select is(
  public.theme_continuation((select id from languages where language_tag = 'es')) ->> 'name',
  'Food',
  'the most recently practised Theme is continued'
);

select is(
  public.theme_continuation((select id from languages where language_tag = 'es')) -> 'activeLessonId',
  'null'::jsonb,
  'a Theme without an active Lesson names no active Lesson'
);

create temporary table resumed on commit drop as
select public.start_or_resume_vocabulary_lesson(
  (select id from languages where language_tag = 'es'),
  null,
  ((select payload from travel) -> 'theme' ->> 'libraryId')::uuid
) as lesson;
grant select on resumed to authenticated;
reset role;
update public.lessons set status = 'completed', completed_at = now() - interval '2 hours', created_at = now() - interval '2 hours' where id = (select lesson ->> 'id' from resumed)::uuid;
set local role authenticated;

select is(
  public.theme_continuation((select id from languages where language_tag = 'es')) ->> 'name',
  'Travel',
  'practising an older Theme again makes it the one to continue'
);

select public.create_library((select id from languages where language_tag = 'es'), 'Everyday', 'en');
select public.capture_learning_language_entry(
  (select id from languages where language_tag = 'es'), 'en', expression, translation,
  null, null, false, null, (select id from public.libraries where name = 'Everyday')
)
from (values ('casa', 'house'), ('perro', 'dog')) as words(expression, translation);
select public.start_or_resume_vocabulary_lesson((select id from languages where language_tag = 'es'));

select is(
  public.theme_continuation((select id from languages where language_tag = 'es')) ->> 'name',
  'Travel',
  'a Lesson outside every Theme Library does not change which Theme is continued'
);

select is(
  public.theme_continuation((select id from languages where language_tag = 'es')) -> 'activeLessonId',
  'null'::jsonb,
  'a Lesson active outside the Theme Library is not the Theme''s Lesson'
);

select is(
  public.theme_continuation((select id from languages where language_tag = 'it')),
  null,
  'a Theme in another Learning Language is not continued'
);

select is(
  (select jsonb_agg(item ->> 'name' order by item ->> 'name')
   from jsonb_array_elements(public.library_overview((select id from languages where language_tag = 'es'))) as item
   where (item ->> 'is_theme')::boolean),
  '["Food", "Travel"]'::jsonb,
  'the Library overview marks Theme Libraries'
);

select set_config('request.jwt.claim.sub', 'f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', true);

select throws_ok(
  format('select public.theme_continuation(%L)', (select id from languages where language_tag = 'es')),
  'P0001',
  'Learning Language is unavailable.',
  'another Learner''s Theme cannot be continued'
);

select * from finish();
rollback;
