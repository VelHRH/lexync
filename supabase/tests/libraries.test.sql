begin;

select plan(38);

insert into auth.users (id)
values
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1'),
  ('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2'),
  ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select public.create_learning_language('es');

create temporary table spanish on commit drop as
select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'es';
grant select on spanish to authenticated;

select is(
  jsonb_array_length(public.library_overview((select id from spanish))),
  0,
  'a Learning Language without vocabulary has no Library yet'
);

select public.capture_learning_language_entry((select id from spanish), 'en', 'casa', 'house');

select results_eq(
  $$select name, answer_language_tag, is_default, visibility from public.libraries$$,
  $$values ('My Library'::text, 'en'::text, true, 'private'::text)$$,
  'the first capture creates one private default Library declaring the captured Answer Language'
);

create temporary table first_library on commit drop as
select id from public.libraries where learner_id = auth.uid();
grant select on first_library to authenticated;

select is(
  (select library_id from public.learning_vocabulary_entries where expression = 'casa'),
  (select id from first_library),
  'the captured Vocabulary Entry belongs to the default Library'
);

select public.capture_learning_language_entry((select id from spanish), 'uk', 'casa', 'дім');

select is(
  (select count(*) from public.learning_vocabulary_entries where expression_identity = public.expression_identity('casa')),
  1::bigint,
  'a translation in another Answer Language stays on the same Vocabulary Entry'
);
select is(
  (select count(*) from public.libraries),
  1::bigint,
  'capturing in another Answer Language reuses the existing Library'
);

select throws_ok(
  format($$select public.create_library(%L, '   ', 'en')$$, (select id from spanish)),
  'P0001',
  'Library name is required.',
  'a blank Library name is rejected'
);
select throws_ok(
  format($$select public.create_library(%L, 'Travel', '  ')$$, (select id from spanish)),
  'P0001',
  'Answer Language is required.',
  'a Library must declare an Answer Language'
);
select throws_ok(
  $$select public.create_library(gen_random_uuid(), 'Travel', 'en')$$,
  'P0001',
  'Learning Language is unavailable.',
  'a Library needs an owned Learning Language'
);

select lives_ok(
  format($$select public.create_library(%L, '  Travel  ', 'EN', '  Words for the road  ')$$, (select id from spanish)),
  'a Learner can create a Library with a name, description and Answer Language'
);

create temporary table travel on commit drop as
select id from public.libraries where learner_id = auth.uid() and name = 'Travel';
grant select on travel to authenticated;

select results_eq(
  $$select description, answer_language_tag, is_default, visibility from public.libraries where id = (select id from travel)$$,
  $$values ('Words for the road'::text, 'en'::text, false, 'private'::text)$$,
  'a new Library is private, canonical and not the default while its Language Pair already has one'
);

select lives_ok(
  format($$select public.create_library(%L, 'Work', 'uk')$$, (select id from spanish)),
  'a Library can declare a different Answer Language'
);
select is(
  (select is_default from public.libraries where name = 'Work'),
  true,
  'the first Library of a Language Pair becomes its default'
);

select public.capture_learning_language_entry((select id from spanish), 'en', 'casa', 'home', null, null, true, null, (select id from travel));

select is(
  (select count(*) from public.learning_vocabulary_entries where expression_identity = public.expression_identity('casa')),
  2::bigint,
  'the same Expression may exist in two Libraries as independent Vocabulary Entries'
);
select is(
  (select count(*) from public.learning_vocabulary_entries where library_id = (select id from travel)),
  1::bigint,
  'a capture into a chosen Library files the entry there'
);

select public.capture_learning_language_entry((select id from spanish), 'en', 'CASA', 'dwelling', null, null, true, null, (select id from travel));

select is(
  (select count(*) from public.learning_vocabulary_entries where library_id = (select id from travel)),
  1::bigint,
  'an Expression is unique within a Library'
);

select public.capture_learning_language_entry((select id from spanish), 'en', 'viaje', 'trip', null, null, false, null, (select id from travel));

select lives_ok(
  format($$select public.update_library(%L, '  Journeys  ', '')$$, (select id from travel)),
  'a Learner can rename a Library'
);
select results_eq(
  $$select name, description from public.libraries where id = (select id from travel)$$,
  $$values ('Journeys'::text, null::text)$$,
  'renaming trims the name and clears a blank description'
);
select throws_ok(
  format($$select public.update_library(%L, '', null)$$, (select id from travel)),
  'P0001',
  'Library name is required.',
  'a Library cannot be renamed to a blank name'
);

select lives_ok(
  format($$select public.create_collection(%L, 'Beach', %L)$$, (select id from spanish), (select id from travel)),
  'a Collection can be created inside a chosen Library'
);
select lives_ok(
  format($$select public.create_collection(%L, 'Home')$$, (select id from spanish)),
  'a Collection created without a Library lands in the default Library'
);
select results_eq(
  $$select name, library_id from public.collections order by name$$,
  format($$values ('Beach'::text, %L::uuid), ('Home'::text, %L::uuid)$$, (select id from travel), (select id from first_library)),
  'every Collection belongs to one Library'
);
select throws_ok(
  format(
    $$select public.add_collection_membership(%L, %L)$$,
    (select id from public.collections where name = 'Beach'),
    (select id from public.learning_vocabulary_entries where library_id = (select id from first_library))
  ),
  'P0001',
  'The Vocabulary Entry belongs to another Library.',
  'a Collection only groups entries of its own Library'
);
select lives_ok(
  format(
    $$select public.add_collection_membership(%L, %L)$$,
    (select id from public.collections where name = 'Beach'),
    (select id from public.learning_vocabulary_entries where library_id = (select id from travel) and expression = 'viaje')
  ),
  'a Collection files an entry of its own Library'
);
select is(
  (select jsonb_agg(candidate->>'expression') from jsonb_array_elements(public.collection_entry_candidates((select id from public.collections where name = 'Beach'))) as candidate),
  '["casa"]'::jsonb,
  'Collection candidates come from the Collection''s Library only'
);

select is(
  (select jsonb_agg(entry->>'expression' order by entry->>'expression') from jsonb_array_elements(public.library_page((select id from spanish), p_library_id => (select id from travel))->'entries') as entry),
  '["casa", "viaje"]'::jsonb,
  'the Library page lists only the selected Library''s entries'
);
select is(
  public.library_page((select id from spanish), p_library_id => (select id from travel))->>'total_count',
  '2',
  'the Library page counts only the selected Library'
);
select is(
  public.library_page((select id from spanish))->>'library_id',
  (select id::text from first_library),
  'without a selection the Library page shows the default Library'
);
select is(
  public.library_page((select id from spanish))->>'total_count',
  '1',
  'the default Library page counts only its own entries'
);
select throws_ok(
  format($$select public.library_page(%L, p_library_id => gen_random_uuid())$$, (select id from spanish)),
  'P0001',
  'Library is unavailable.',
  'an unknown Library cannot be listed'
);

select results_eq(
  $$select library->>'name', (library->>'entry_count')::int, (library->>'collection_count')::int, (library->>'is_default')::boolean
    from jsonb_array_elements(public.library_overview((select id from spanish))) as library
    order by library->>'name'$$,
  $$values ('Journeys'::text, 2, 1, false), ('My Library'::text, 1, 1, true), ('Work'::text, 0, 0, true)$$,
  'the Library overview lists each Library with its entry and Collection counts'
);

select throws_ok(
  $$insert into public.libraries (learning_language_id, answer_language_tag, name) values (gen_random_uuid(), 'en', 'Direct')$$,
  '42501',
  'permission denied for table libraries',
  'clients cannot insert Libraries directly'
);

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select is((select count(*) from public.libraries), 0::bigint, 'another Learner cannot read private Libraries');
select throws_ok(
  format($$select public.update_library(%L, 'Stolen', null)$$, (select id from travel)),
  'P0001',
  'Library is unavailable.',
  'another Learner cannot rename a Library'
);
select throws_ok(
  format($$select public.capture_learning_language_entry(%L, 'en', 'robo', 'theft', null, null, false, null, %L)$$, (select id from spanish), (select id from travel)),
  'P0001',
  'Learning Language is unavailable.',
  'another Learner cannot capture into a private Library'
);

reset role;

select public.create_learning_language('fr') from (select set_config('request.jwt.claim.sub', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', true)) as learner;
select public.capture_learning_language_entry(
  (select id from public.learning_languages where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3'),
  answer.tag, answer.expression, answer.translation
)
from (values ('uk', 'maison', 'дім'), ('en', 'chat', 'cat'), ('en', 'chien', 'dog')) as answer(tag, expression, translation);
select public.create_collection((select id from public.learning_languages where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3'), 'Pets');

alter table public.learning_vocabulary_entries alter column library_id drop not null;
alter table public.vocabulary_entries alter column library_id drop not null;
alter table public.collections alter column library_id drop not null;
update public.collections set library_id = null where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3';
alter table public.vocabulary_entries disable trigger sync_legacy_vocabulary_entry;
update public.vocabulary_entries set library_id = null where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3';
alter table public.vocabulary_entries enable trigger sync_legacy_vocabulary_entry;
update public.learning_vocabulary_entries set library_id = null where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3';
delete from public.libraries where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3';

select is(
  public.backfill_default_libraries(),
  1,
  'the migration creates one default Library per Learner and Learning Language with vocabulary'
);
select results_eq(
  $$select answer_language_tag, is_default from public.libraries where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3'$$,
  $$values ('en'::text, true)$$,
  'the migrated default Library declares the Preferred Answer Language'
);
select is(
  (
    select count(*)
    from (
      select library_id from public.learning_vocabulary_entries where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3'
      union all select library_id from public.vocabulary_entries where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3'
      union all select library_id from public.collections where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3'
    ) as assigned
    where library_id = (select id from public.libraries where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3')
  ),
  7::bigint,
  'the migration assigns every existing Vocabulary Entry and Collection to the default Library'
);
select is(public.backfill_default_libraries(), 0, 'running the migration backfill again creates nothing');

select * from finish();
rollback;
