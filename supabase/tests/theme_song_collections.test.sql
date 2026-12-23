begin;

select plan(9);

insert into auth.users (id) values ('35900000-0000-0000-0000-000000000001');

insert into public.theme_access (learner_id)
values ('35900000-0000-0000-0000-000000000001');

create temporary table state (key text primary key, value jsonb) on commit drop;
grant all on state to authenticated;

insert into state (key, value)
select 'entries', jsonb_agg(jsonb_build_object(
  'expression', word,
  'translation', word || ' meaning',
  'example', 'La ' || word || ' suena.',
  'exampleTranslation', 'The ' || word || ' sounds.',
  'song', song
) order by ordinal)
from unnest(
  array['noche', 'luna', 'calle', 'fuego', 'viento', 'cielo', 'sombra', 'beso', 'ola'],
  array['Primera vez', 'Primera vez', 'Primera vez', 'Primera vez', 'Primera vez', 'Primera vez', 'Primera vez', 'Primera vez', 'Orilla']
) with ordinality as words(word, song, ordinal);

insert into state (key, value) values
  ('source', '{"artist":{"id":"artist-1","name":"Primera"},"tracks":[{"id":"t1","name":"Primera vez","album":"Primera","releaseDate":"2017-02-03"},{"id":"t2","name":"Orilla","album":"Mar","releaseDate":"2019-10"},{"id":"t3","name":"Marea","album":"Mar","releaseDate":"2019-10"}],"previousArtists":[]}'),
  ('position', '{"step":1,"trackIndex":1,"track":"Orilla","album":"Mar","line":1,"next":{"trackIndex":1,"track":"Orilla","line":2}}');

set local role authenticated;
select set_config('request.jwt.claim.sub', '35900000-0000-0000-0000-000000000001', true);

select public.create_learning_language('es');
insert into state (key, value)
select 'language', to_jsonb(id) from public.learning_languages where learner_id = auth.uid();

insert into state (key, value)
select 'created', public.create_theme(
  (select value #>> '{}' from state where key = 'language')::uuid,
  'Spanish through the songs of Primera',
  'Primera',
  'music_artist',
  (select value from state where key = 'position'),
  (select value from state where key = 'entries'),
  (select value from state where key = 'source')
);

create temporary view song_words as
select collections.name as song, collections.library_id, string_agg(entries.expression, ',' order by entries.expression) as words
from public.collections
left join public.collection_memberships on collection_memberships.collection_id = collections.id
left join public.learning_vocabulary_entries as entries on entries.id = collection_memberships.learning_vocabulary_entry_id
group by collections.id;
grant select on song_words to authenticated;

select results_eq(
  'select song, words from song_words order by song',
  $$values ('Orilla', 'ola'), ('Primera vez', 'beso,calle,cielo,fuego,luna,noche,sombra,viento')$$,
  'the first Theme Lesson gives each song a Collection holding exactly the words from its lines'
);

select is(
  (select bool_and(library_id = (select (value -> 'theme' ->> 'libraryId')::uuid from state where key = 'created')) from song_words),
  true,
  'every song Collection lives in the Theme Library'
);

select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'created')::uuid);

insert into state (key, value)
select 'continued', public.continue_theme(
  (select (value -> 'theme' ->> 'id')::uuid from state where key = 'created'),
  '{"step":2,"trackIndex":2,"track":"Marea","album":"Mar","line":1,"next":{"trackIndex":2,"track":"Marea","line":2}}',
  (select jsonb_agg(jsonb_build_object('expression', word, 'translation', word || ' meaning', 'example', 'La ' || word || ' sube.', 'exampleTranslation', 'The ' || word || ' rises.', 'song', song) order by ordinal)
   from unnest(
     array['arena', 'roca', 'marea', 'espuma', 'barco', 'puerto', 'sal', 'red'],
     array['Orilla', 'Orilla', 'Marea', 'Marea', 'Marea', 'Marea', 'Marea', 'Marea']
   ) with ordinality as words(word, song, ordinal))
);

select results_eq(
  'select song, words from song_words order by song',
  $$values ('Marea', 'barco,espuma,marea,puerto,red,sal'), ('Orilla', 'arena,ola,roca'), ('Primera vez', 'beso,calle,cielo,fuego,luna,noche,sombra,viento')$$,
  'a later Theme Lesson adds words to their song''s Collection and creates one for a new song'
);

select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'continued')::uuid);

select throws_ok(
  format($$select public.continue_theme(%L, '{"step":3}', %L)$$,
    (select value -> 'theme' ->> 'id' from state where key = 'created'),
    '[{"expression":"brisa","translation":"breeze","example":"La brisa.","exampleTranslation":"The breeze.","song":"Viento"},{"expression":"noche","translation":"night","example":"La noche.","exampleTranslation":"The night.","song":"Viento"}]'),
  'P0001',
  'Generated content repeats an Expression the Learner already has.',
  'a refused Theme Lesson generation is rolled back'
);

select is((select count(*) from public.collections where name = 'Viento'), 0::bigint, 'a failed generation creates no Collection');

select is(
  (select count(*) from public.collections where name = 'Orilla'),
  1::bigint,
  'a song keeps a single Collection across Theme Lessons'
);

insert into state (key, value)
select 'practice', public.start_or_resume_vocabulary_lesson(
  (select value #>> '{}' from state where key = 'language')::uuid,
  (select id from public.collections where name = 'Primera vez')
);

select is(
  (select lessons.collection_id = collections.id from public.lessons join public.collections on collections.name = 'Primera vez' where lessons.id = (select (value ->> 'id')::uuid from state where key = 'practice')),
  true,
  'a song Collection with enough Vocabulary Entries can be practised as a Vocabulary Lesson scoped to it'
);

select public.discard_lesson((select (value ->> 'id')::uuid from state where key = 'practice'));

select public.create_theme(
  (select value #>> '{}' from state where key = 'language')::uuid,
  'travel',
  'Travel',
  'general_topic',
  '{"subtopic":"Airports","step":1}',
  (select jsonb_agg((entry - 'song') || jsonb_build_object('expression', (entry ->> 'expression') || 'a')) from state, jsonb_array_elements(state.value) as entry where key = 'entries')
);

select is(
  (select count(*) from public.collections join public.themes on themes.library_id = collections.library_id where themes.source_kind = 'general_topic'),
  0::bigint,
  'a general topic Theme creates no song Collections'
);

select is(
  (select count(*) from song_words where words is null),
  0::bigint,
  'no song Collection is left empty'
);

select * from finish();
rollback;
