begin;

select plan(14);

insert into auth.users (id)
values
  ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3'),
  ('d4d4d4d4-d4d4-d4d4-d4d4-d4d4d4d4d4d4');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', true);

select public.create_learning_language('es');

create temporary table languages on commit drop as
select id, language_tag from public.learning_languages where learner_id = auth.uid();
grant select on languages to authenticated;

select public.capture_learning_language_entry((select id from languages), 'en', 'casa', 'house');
select public.create_library((select id from languages), 'Travel', 'en');
select public.create_library((select id from languages), 'Ukrainian answers', 'uk');

create temporary table named_libraries on commit drop as
select id, name from public.libraries where learner_id = auth.uid();
grant select on named_libraries to authenticated;

select is(
  (select jsonb_agg(library ->> 'name' order by library ->> 'name') from jsonb_array_elements(public.library_overview((select id from languages))) as library where (library ->> 'is_default')::boolean),
  '["My Library", "Ukrainian answers"]'::jsonb,
  'each Language Pair starts with one Default Library'
);

select lives_ok(
  format($$select public.set_default_library(%L)$$, (select id from named_libraries where name = 'Travel')),
  'a Learner makes another Library the Default Library of its Language Pair'
);

select is(
  (select jsonb_agg(library ->> 'name' order by library ->> 'name') from jsonb_array_elements(public.library_overview((select id from languages))) as library where (library ->> 'is_default')::boolean),
  '["Travel", "Ukrainian answers"]'::jsonb,
  'the Language Pair keeps exactly one Default Library and other pairs keep theirs'
);

select is(
  public.capture_learning_language_entry((select id from languages), 'en', 'playa', 'beach') ->> 'libraryId',
  (select id from named_libraries where name = 'Travel')::text,
  'a capture without a chosen Library goes to the new Default Library'
);

select is(
  public.capture_learning_language_entry((select id from languages), 'en', 'casa', 'home', null, null, false, null, (select id from named_libraries where name = 'Travel')) ->> 'libraryId',
  (select id from named_libraries where name = 'Travel')::text,
  'a capture lands in the chosen Library even when the Expression exists in another Library'
);

select is(
  (select count(*)::integer from public.learning_vocabulary_entries where expression = 'casa'),
  2,
  'the same Expression is an independent Vocabulary Entry in each Library'
);

select is(
  public.capture_learning_language_entry((select id from languages), 'en', 'casa', 'dwelling', null, null, false, null, (select id from named_libraries where name = 'Travel')) ->> 'vocabularyEntryCreated',
  'false',
  'capturing an Expression already in the chosen Library enriches that Vocabulary Entry'
);

select is(
  public.libraries_with_expression((select id from languages), '  Casa '),
  jsonb_build_array(
    jsonb_build_object('id', (select id from named_libraries where name = 'My Library'), 'name', 'My Library'),
    jsonb_build_object('id', (select id from named_libraries where name = 'Travel'), 'name', 'Travel')
  ),
  'a Learner sees every Library that already has an Expression'
);

select is(
  public.libraries_with_expression((select id from languages), 'gato'),
  '[]'::jsonb,
  'an unsaved Expression is in no Library'
);

select is(
  public.libraries_with_expression((select id from languages), '   '),
  '[]'::jsonb,
  'a blank Expression is in no Library'
);

select set_config('request.jwt.claim.sub', 'd4d4d4d4-d4d4-d4d4-d4d4-d4d4d4d4d4d4', true);

select throws_ok(
  format($$select public.set_default_library(%L)$$, (select id from named_libraries where name = 'My Library')),
  'P0001',
  'Library is unavailable.',
  'a Learner cannot make another Learner''s Library a Default Library'
);

select throws_ok(
  format($$select public.libraries_with_expression(%L, 'casa')$$, (select id from languages)),
  'P0001',
  'Learning Language is unavailable.',
  'a Learner cannot look up Expressions in another Learner''s Libraries'
);

select set_config('request.jwt.claim.sub', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', true);

select lives_ok(
  format($$select public.set_default_library(%L)$$, (select id from named_libraries where name = 'Travel')),
  'making the Default Library the default again changes nothing'
);

select is(
  (select name from public.libraries where learner_id = auth.uid() and answer_language_tag = 'en' and is_default),
  'Travel',
  'the Default Library stays in place'
);

select * from finish();

rollback;
