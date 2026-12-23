begin;

select plan(15);

insert into auth.users (id, raw_user_meta_data)
values
  ('e5e5e5e5-e5e5-e5e5-e5e5-e5e5e5e5e5e5', '{"username": "wanderer"}'::jsonb),
  ('f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', '{"username": "reader_fox"}'::jsonb);

insert into public.theme_access (learner_id)
values ('e5e5e5e5-e5e5-e5e5-e5e5-e5e5e5e5e5e5');

create temporary table theme_entries on commit drop as
select jsonb_agg(jsonb_build_object(
  'expression', expression,
  'translation', translation,
  'example', example,
  'exampleTranslation', example_translation
) order by ordinal) as entries
from (values
  (1, 'maleta', 'suitcase', 'La maleta está llena.', 'The suitcase is full.'),
  (2, 'vuelo', 'flight', 'El vuelo sale tarde.', 'The flight leaves late.'),
  (3, 'billete', 'ticket', 'Compro un billete.', 'I buy a ticket.'),
  (4, 'frontera', 'border', 'Cruzamos la frontera.', 'We cross the border.'),
  (5, 'equipaje', 'luggage', 'El equipaje pesa mucho.', 'The luggage is heavy.'),
  (6, 'aduana', 'customs', 'Pasamos por la aduana.', 'We go through customs.'),
  (7, 'pasaporte', 'passport', 'Muestro el pasaporte.', 'I show the passport.'),
  (8, 'andén', 'platform', 'Espero en el andén.', 'I wait on the platform.')
) as words(ordinal, expression, translation, example, example_translation);
grant select on theme_entries to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e5e5e5e5-e5e5-e5e5-e5e5-e5e5e5e5e5e5', true);

select public.create_learning_language('es');

create temporary table spanish on commit drop as
select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'es';
grant select on spanish to authenticated;

select public.capture_learning_language_entry((select id from spanish), 'en', 'casa', 'house');

create temporary table theme_library on commit drop as
select (public.create_theme(
  (select id from spanish),
  'I want to learn Spanish for travelling',
  'Travel',
  'general_topic',
  '{"subtopic":"Airports","step":1}',
  (select entries from theme_entries)
) -> 'theme' ->> 'libraryId')::uuid as id;
grant select on theme_library to authenticated;

select public.capture_learning_language_entry((select id from spanish), 'en', expression, translation, null, null, false, null, (select id from theme_library))
from (values ('playa', 'beach'), ('hotel', 'hotel')) as extra(expression, translation);

select throws_ok(
  format($$select public.publish_library(%L)$$, (select id from theme_library)),
  'P0001',
  'A Theme Library stays private and cannot be published.',
  'publishing a Theme Library is refused'
);

select is(
  (select visibility from public.libraries where id = (select id from theme_library)),
  'private',
  'the refused Theme Library stays private'
);

reset role;

select throws_ok(
  format($$update public.libraries set visibility = 'published' where id = %L$$, (select id from theme_library)),
  'P0001',
  'A Theme Library stays private and cannot be published.',
  'the database refuses publishing a Theme Library from any client'
);

alter table public.libraries disable trigger refuse_publishing_theme_library;
update public.libraries set visibility = 'published' where id = (select id from theme_library);
alter table public.libraries enable trigger refuse_publishing_theme_library;

set local role authenticated;

select set_config('request.jwt.claim.sub', 'f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', true);

create temporary table published_reads on commit drop as
select 'preview' as surface, public.preview_published_library((select id from theme_library)) as payload
union all
select 'catalogue', public.catalogue_libraries('es')
union all
select 'author page', public.author_page('wanderer');
grant select on published_reads to authenticated;

select ok(
  (select payload::text ilike '%maleta%' from published_reads where surface = 'preview'),
  'the Published Library shares the Theme Library''s Vocabulary Entries'
);

select is(
  (select array_agg(surface order by surface) from published_reads where payload::text ~* 'theme|subtopic|airports|travelling|source_?position'),
  null,
  'published Library reads contain no Theme, Theme Source or Source Position'
);

create temporary table library_copy on commit drop as
select public.add_published_library((select id from theme_library)) as payload;
grant select on library_copy to authenticated;

create temporary table copy_library on commit drop as
select id, learning_language_id from public.libraries where learner_id = auth.uid() and is_copy;
grant select on copy_library to authenticated;

select is(
  (select count(*) from copy_library),
  1::bigint,
  'a Learner adds a Theme Library as a Library Copy'
);

select is(
  (select payload::text ~* 'theme|subtopic|airports|travelling|source_?position' from library_copy),
  false,
  'the Library Copy carries no Theme, Theme Source or Source Position'
);

select is(
  (select count(*) from public.themes),
  0::bigint,
  'the Library Copy has no Theme'
);

select is(
  public.start_or_resume_vocabulary_lesson((select learning_language_id from copy_library), null, (select id from copy_library))->>'status',
  'active',
  'a Library Copy of a Theme Library starts an ordinary Vocabulary Lesson'
);

select throws_ok(
  format($$select public.publish_library(%L)$$, (select id from copy_library)),
  'P0001',
  'A Library added from another Learner cannot be published.',
  'a Library Copy of a Theme Library cannot be published'
);

reset role;

select public.unpublish_theme_libraries();

select is(
  (select visibility from public.libraries where id = (select id from theme_library)),
  'private',
  'the migration unpublishes an already published Theme Library'
);

select is(
  (select count(*) from public.themes where library_id = (select id from theme_library)),
  1::bigint,
  'unpublishing keeps the Theme on its owner''s account'
);

select is(
  (select count(*) from public.learning_vocabulary_entries where library_id = (select id from copy_library)),
  10::bigint,
  'the Library Copy made before unpublishing stays intact for its owner'
);

select throws_ok(
  format(
    $$insert into public.themes (learner_id, learning_language_id, library_id, name, description, source_kind, source_position)
      values ('f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', %L, %L, 'Travel', 'travel', 'general_topic', '{}')$$,
    (select learning_language_id from copy_library),
    (select id from copy_library)
  ),
  'P0001',
  'A Library Copy cannot become a Theme.',
  'a Library Copy can never be turned into a Theme'
);

select is(
  (select count(*) from public.themes where library_id = (select id from copy_library)),
  0::bigint,
  'the refused Theme leaves the Library Copy without a Theme'
);

select * from finish();

rollback;
