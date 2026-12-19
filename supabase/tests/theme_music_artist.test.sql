begin;

select plan(14);

insert into auth.users (id) values
  ('32500000-0000-0000-0000-000000000001'),
  ('32500000-0000-0000-0000-000000000002');

insert into public.theme_access (learner_id)
values ('32500000-0000-0000-0000-000000000001');

create temporary table state (key text primary key, value jsonb) on commit drop;
grant all on state to authenticated;

insert into state (key, value)
select 'entries', jsonb_agg(jsonb_build_object(
  'expression', word,
  'translation', word || ' meaning',
  'example', 'En «Primera vez» suena ' || word || '.',
  'exampleTranslation', 'In «Primera vez» ' || word || ' sounds.'
) order by ordinal)
from unnest(array['noche', 'luna', 'calle', 'fuego', 'viento', 'cielo', 'sombra', 'beso']) with ordinality as words(word, ordinal);

insert into state (key, value) values
  ('source', '{"artist":{"id":"artist-1","name":"Primera"},"tracks":[{"id":"t1","name":"Primera vez","album":"Primera","releaseDate":"2017-02-03"},{"id":"t2","name":"Orilla","album":"Mar","releaseDate":"2019-10"}],"previousArtists":[]}'),
  ('position', '{"step":1,"trackIndex":0,"track":"Primera vez","album":"Primera","line":1,"next":{"track":"Primera vez","line":2}}');

set local role authenticated;
select set_config('request.jwt.claim.sub', '32500000-0000-0000-0000-000000000001', true);

select public.create_learning_language('es');
insert into state (key, value)
select 'language', to_jsonb(id) from public.learning_languages where learner_id = auth.uid();

select throws_ok(
  format($$select public.create_theme(%L, 'Spanish through the songs of Primera', 'Primera', 'music_artist', %L, %L)$$,
    (select value #>> '{}' from state where key = 'language'),
    (select value from state where key = 'position'),
    (select value from state where key = 'entries')),
  'P0001',
  'A music artist Theme needs its artist and songs.',
  'a music artist Theme cannot start without its Theme Source'
);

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

insert into state (key, value)
select 'theme', to_jsonb(id) from public.themes;

select is(
  (select row(source_kind, source #>> '{artist,name}', jsonb_array_length(source -> 'tracks'), source_position ->> 'track', source_position ->> 'line')::text from public.themes),
  row('music_artist', 'Primera', 2, 'Primera vez', '1')::text,
  'a music artist Theme records its artist, ordered songs, and the song and line it reached'
);

select is(
  (select value -> 'theme' ->> 'sourceKind' from state where key = 'created'),
  'music_artist',
  'creating a music artist Theme returns its kind'
);

select is(
  (select plan -> 'source' #>> '{tracks,1,name}' from public.theme_top_up_plan((select value #>> '{}' from state where key = 'theme')::uuid) as plan),
  'Orilla',
  'the top-up plan carries the Theme Source so the next song can be chosen'
);

select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'created')::uuid);

select public.update_theme_source(
  (select value #>> '{}' from state where key = 'theme')::uuid,
  (select value from state where key = 'source') || '{"proposal":{"id":"artist-2","name":"Orilla Sound"}}',
  null
);

select is(
  (select row(source #>> '{proposal,name}', source_position ->> 'track')::text from public.themes),
  row('Orilla Sound', 'Primera vez')::text,
  'proposing a similar artist keeps the Source Position where it is'
);

select public.update_theme_source(
  (select value #>> '{}' from state where key = 'theme')::uuid,
  '{"artist":{"id":"artist-2","name":"Orilla Sound"},"tracks":[{"id":"t9","name":"Ola","album":"Agua","releaseDate":"2020"}],"previousArtists":["Primera"]}',
  '{"step":2,"trackIndex":-1,"track":"","album":"","line":0,"next":{"track":"Ola","line":1}}'
);

select is(
  (select row(source #>> '{artist,name}', source ? 'proposal', source_position #>> '{next,track}', library_id = (select (value -> 'theme' ->> 'libraryId')::uuid from state where key = 'created'))::text from public.themes),
  row('Orilla Sound', false, 'Ola', true)::text,
  'confirming the similar artist continues the same Theme and Library from its first song'
);

select public.update_theme_source(
  (select value #>> '{}' from state where key = 'theme')::uuid,
  (select source from public.themes) || '{"declined":true}',
  null
);

select is((select (source ->> 'declined')::boolean from public.themes), true, 'declining the similar artist records that generation stopped');

insert into state (key, value)
select 'review', public.continue_theme((select value #>> '{}' from state where key = 'theme')::uuid, null, null);

select is(
  (select row(value ->> 'reviewOnly', lessons.library_id = themes.library_id)::text
   from state
   join public.lessons on lessons.id = (state.value -> 'lesson' ->> 'id')::uuid
   join public.themes on true
   where state.key = 'review'),
  row('true', true)::text,
  'after declining, the Theme still starts a review-only Lesson in its Library'
);

select throws_ok(
  format($$select public.update_theme_source(%L, '[]', null)$$, (select value #>> '{}' from state where key = 'theme')),
  'P0001',
  'A music artist Theme needs its artist and songs.',
  'a Theme Source without artist and songs is refused'
);

select throws_ok(
  format($$select public.update_theme_source(%L, %L, '"song"')$$, (select value #>> '{}' from state where key = 'theme'), (select value from state where key = 'source')),
  'P0001',
  'Source Position is required.',
  'a Source Position that is not an object is refused'
);

select public.create_theme(
  (select value #>> '{}' from state where key = 'language')::uuid,
  'travel',
  'Travel',
  'general_topic',
  '{"subtopic":"Airports","step":1}',
  (select jsonb_agg(jsonb_set(entry, '{expression}', to_jsonb((entry ->> 'expression') || 'a'))) from state, jsonb_array_elements(state.value) as entry where key = 'entries')
) is not null as created
from (select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'review')::uuid)) as discarded;

select throws_ok(
  format($$select public.update_theme_source(%L, %L, null)$$, (select id from public.themes where source_kind = 'general_topic'), (select value from state where key = 'source')),
  'P0001',
  'Only a music artist Theme changes its Theme Source.',
  'a general topic Theme keeps its Theme Source'
);

select set_config('request.jwt.claim.sub', '32500000-0000-0000-0000-000000000002', true);

select is((select count(*) from public.themes), 0::bigint, 'another Learner cannot read the Theme Source');

select throws_ok(
  format($$select public.update_theme_source(%L, %L, null)$$, (select value #>> '{}' from state where key = 'theme'), (select value from state where key = 'source')),
  'P0001',
  'Themes are a paid feature. Theme Access is required.',
  'a Learner without Theme Access cannot change a Theme Source'
);

reset role;
insert into public.theme_access (learner_id) values ('32500000-0000-0000-0000-000000000002');
set local role authenticated;
select set_config('request.jwt.claim.sub', '32500000-0000-0000-0000-000000000002', true);

select throws_ok(
  format($$select public.update_theme_source(%L, %L, null)$$, (select value #>> '{}' from state where key = 'theme'), (select value from state where key = 'source')),
  'P0001',
  'Theme is unavailable.',
  'a Learner cannot change another Learner''s Theme Source'
);

select * from finish();
rollback;
