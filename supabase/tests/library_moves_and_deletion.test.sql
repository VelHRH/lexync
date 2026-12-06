begin;

select plan(26);

insert into auth.users (id)
values
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1'),
  ('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select public.create_learning_language('es');
select public.create_learning_language('fr');

create temporary table languages on commit drop as
select id, language_tag from public.learning_languages where learner_id = auth.uid();
grant select on languages to authenticated;

select public.capture_learning_language_entry((select id from languages where language_tag = 'es'), 'en', 'casa', 'house', 'Mi casa es azul.');
select public.capture_learning_language_entry((select id from languages where language_tag = 'es'), 'en', 'perro', 'dog');
select public.create_library((select id from languages where language_tag = 'es'), 'Travel', 'en');
select public.capture_learning_language_entry((select id from languages where language_tag = 'fr'), 'en', 'maison', 'house');

create temporary table named_libraries on commit drop as
select libraries.id, libraries.name, languages.language_tag
from public.libraries
join languages on languages.id = libraries.learning_language_id;
grant select on named_libraries to authenticated;

create temporary table casa on commit drop as
select learning_vocabulary_entries.id as learning_id, vocabulary_entries.id as entry_id
from public.learning_vocabulary_entries
join public.vocabulary_entries on vocabulary_entries.learning_vocabulary_entry_id = learning_vocabulary_entries.id
where learning_vocabulary_entries.expression = 'casa';
grant select on casa to authenticated;

select public.set_vocabulary_entry_audio_clip(
  (select learning_id from casa),
  auth.uid()::text || '/' || (select id from languages where language_tag = 'es')::text || '/' || (select learning_id from casa)::text || '/clip.webm',
  1200
);

select public.create_collection((select id from languages where language_tag = 'es'), 'Home', (select id from named_libraries where name = 'My Library' and language_tag = 'es'));
select public.add_collection_membership((select id from public.collections where name = 'Home'), (select learning_id from casa));

select lives_ok(
  format(
    $$select public.move_vocabulary_entry_to_library(%L, %L)$$,
    (select learning_id from casa),
    (select id from named_libraries where name = 'Travel')
  ),
  'a Learner moves a Vocabulary Entry to another Library of the same Learning Language'
);

select is(
  (select library_id from public.learning_vocabulary_entries where id = (select learning_id from casa)),
  (select id from named_libraries where name = 'Travel'),
  'the moved Vocabulary Entry belongs to the target Library'
);
select is(
  (select id from public.vocabulary_entries where learning_vocabulary_entry_id = (select learning_id from casa)),
  (select entry_id from casa),
  'the moved Vocabulary Entry keeps its identity and so its learning progress'
);
select results_eq(
  $$select translations.text, examples.text
    from public.senses
    join public.translations on translations.sense_id = senses.id
    join public.sense_examples on sense_examples.sense_id = senses.id
    join public.examples on examples.id = sense_examples.example_id
    where senses.vocabulary_entry_id = (select entry_id from casa)$$,
  $$values ('house'::text, 'Mi casa es azul.'::text)$$,
  'the moved Vocabulary Entry keeps its Senses, translations and Examples'
);
select isnt(
  (select audio_clip_path from public.learning_vocabulary_entries where id = (select learning_id from casa)),
  null,
  'the moved Vocabulary Entry keeps its Audio Clip'
);
select is(
  (select count(*) from public.collection_memberships where learning_vocabulary_entry_id = (select learning_id from casa)),
  0::bigint,
  'moving a Vocabulary Entry removes its Collection memberships'
);
select is(
  (select count(*) from public.collections where name = 'Home'),
  1::bigint,
  'the Collection itself stays in the source Library'
);

select public.capture_learning_language_entry((select id from languages where language_tag = 'es'), 'en', 'CASA', 'home', null, null, true, null, (select id from named_libraries where name = 'My Library' and language_tag = 'es'));

select throws_ok(
  format(
    $$select public.move_vocabulary_entry_to_library(%L, %L)$$,
    (select learning_id from casa),
    (select id from named_libraries where name = 'My Library' and language_tag = 'es')
  ),
  'P0001',
  '“My Library” already has “casa”. Edit or delete that Vocabulary Entry first.',
  'a move into a Library that already has the Expression is refused with an explanation'
);
select is(
  (select library_id from public.learning_vocabulary_entries where id = (select learning_id from casa)),
  (select id from named_libraries where name = 'Travel'),
  'a refused move leaves the Vocabulary Entry where it was'
);
select throws_ok(
  format(
    $$select public.move_vocabulary_entry_to_library(%L, %L)$$,
    (select learning_id from casa),
    (select id from named_libraries where name = 'Travel')
  ),
  'P0001',
  'The Vocabulary Entry is already in this Library.',
  'a move into the current Library is refused'
);
select throws_ok(
  format(
    $$select public.move_vocabulary_entry_to_library(%L, %L)$$,
    (select learning_id from casa),
    (select id from named_libraries where language_tag = 'fr')
  ),
  'P0001',
  'Choose a Library of the same Learning Language.',
  'a move into a Library of another Learning Language is refused'
);

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select throws_ok(
  format(
    $$select public.move_vocabulary_entry_to_library(%L, %L)$$,
    (select learning_id from casa),
    (select id from named_libraries where name = 'My Library' and language_tag = 'es')
  ),
  'P0001',
  'Vocabulary Entry is unavailable.',
  'another Learner cannot move the Vocabulary Entry'
);
select throws_ok(
  format($$select public.delete_library(%L)$$, (select id from named_libraries where name = 'Travel')),
  'P0001',
  'Library is unavailable.',
  'another Learner cannot delete the Library'
);

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select throws_ok(
  format($$select public.delete_library(%L)$$, (select id from named_libraries where language_tag = 'fr')),
  'P0001',
  'Your last Library in a Learning Language cannot be deleted.',
  'the last Library of a Learning Language cannot be deleted'
);
select is(
  (select count(*) from public.libraries where id = (select id from named_libraries where language_tag = 'fr')),
  1::bigint,
  'a refused deletion keeps the Library'
);

select is(
  (select is_default from public.libraries where id = (select id from named_libraries where name = 'My Library' and language_tag = 'es')),
  true,
  'the first Library is the Default Library of its Language Pair'
);

select is(
  public.delete_library((select id from named_libraries where name = 'My Library' and language_tag = 'es')) ->> 'deleted_entry_count',
  '2',
  'deleting a Library reports how many Vocabulary Entries were deleted with it'
);
select is(
  (select count(*) from public.libraries where id = (select id from named_libraries where name = 'My Library' and language_tag = 'es')),
  0::bigint,
  'the deleted Library is gone'
);
select is(
  (select count(*) from public.vocabulary_entries where expression in ('perro', 'CASA')),
  0::bigint,
  'the Vocabulary Entries of the deleted Library are deleted'
);
select is(
  (select count(*) from public.collections where name = 'Home'),
  0::bigint,
  'the Collections of the deleted Library are deleted'
);
select is(
  (select count(*) from public.vocabulary_entries where id = (select entry_id from casa)),
  1::bigint,
  'Vocabulary Entries of other Libraries stay'
);
select is(
  (select is_default from public.libraries where id = (select id from named_libraries where name = 'Travel')),
  true,
  'deleting the Default Library makes another Library of its Language Pair the default'
);

select throws_ok(
  format($$select public.delete_library(%L)$$, (select id from named_libraries where name = 'Travel')),
  'P0001',
  'Your last Library in a Learning Language cannot be deleted.',
  'the remaining Library cannot be deleted'
);

select public.create_library((select id from languages where language_tag = 'es'), 'Work', 'uk');

select lives_ok(
  format($$select public.delete_library(%L)$$, (select id from public.libraries where name = 'Work')),
  'a non-default Library can be deleted while another remains'
);
select is(
  (select count(*) from public.libraries where is_default and learning_language_id = (select id from languages where language_tag = 'es')),
  1::bigint,
  'deleting a non-default Library leaves the existing default alone'
);
select throws_ok(
  $$select public.delete_library(gen_random_uuid())$$,
  'P0001',
  'Library is unavailable.',
  'deleting an unknown Library is refused'
);

select * from finish();

rollback;
