begin;

select plan(18);

insert into auth.users (id, email) values
  ('39100000-0000-0000-0000-000000000001', 'author-391@example.test'),
  ('39100000-0000-0000-0000-000000000002', 'reader-391@example.test');
insert into public.theme_access (learner_id) values ('39100000-0000-0000-0000-000000000001');

create temporary table state (key text primary key, value jsonb) on commit drop;
grant all on state to authenticated;

create function pg_temp.uuid_of(p_key text)
returns uuid
language sql
as $$
  select (value #>> '{}')::uuid from state where key = p_key;
$$;

create function pg_temp.lyrics(p_words text[])
returns jsonb
language sql
as $$
  select jsonb_agg(jsonb_build_object(
    'expression', word,
    'translation', word || ' meaning',
    'example', 'La ' || word || ' suena.',
    'exampleTranslation', 'The ' || word || ' sounds.',
    'song', 'Primera vez'
  ) order by ordinal)
  from unnest(p_words) with ordinality as words(word, ordinal);
$$;

create function pg_temp.entry_of(p_expression text)
returns uuid
language sql
as $$
  select id from public.learning_vocabulary_entries
  where learner_id = auth.uid() and expression = p_expression;
$$;

create function pg_temp.sense_of(p_expression text)
returns uuid
language sql
as $$
  select senses.id
  from public.senses
  join public.vocabulary_entries on vocabulary_entries.id = senses.vocabulary_entry_id
  where vocabulary_entries.learning_vocabulary_entry_id = pg_temp.entry_of(p_expression);
$$;

create function pg_temp.edit_examples(p_expression text, p_examples jsonb)
returns void
language sql
as $$
  select public.update_vocabulary_entry(
    vocabulary_entries.id,
    p_expression,
    jsonb_build_array(jsonb_build_object(
      'id', senses.id,
      'translations', (select jsonb_agg(jsonb_build_object('id', translations.id, 'text', translations.text)) from public.translations where translations.sense_id = senses.id),
      'examples', p_examples
    ))
  )
  from public.vocabulary_entries
  join public.senses on senses.vocabulary_entry_id = vocabulary_entries.id
  where vocabulary_entries.learning_vocabulary_entry_id = pg_temp.entry_of(p_expression);
$$;

create function pg_temp.example_id(p_text text)
returns uuid
language sql
as $$
  select id from public.examples where learner_id = auth.uid() and text = p_text;
$$;

create function pg_temp.clip(p_example_id uuid)
returns text
language sql
as $$
  select '39100000-0000-0000-0000-000000000001/examples/' || p_example_id || '/clip.webm';
$$;

create function pg_temp.as_learner(p_number integer)
returns void
language sql
as $$
  select set_config('request.jwt.claim.sub', '39100000-0000-0000-0000-00000000000' || p_number, true);
$$;

create function pg_temp.shared_examples(p_expression text)
returns jsonb
language sql
as $$
  select jsonb_path_query_array(entry, '$.senses[*].examples[*].text')
  from jsonb_array_elements(public.preview_published_library(pg_temp.uuid_of('travel')) -> 'entries') as entry
  where entry ->> 'expression' = p_expression;
$$;

set local role authenticated;
select set_config('app.lesson_sense_pause_in_practice', '0', true);
select set_config('app.lesson_sense_pause_new_or_learned', '0', true);
select pg_temp.as_learner(1);

select public.create_learning_language('es');
insert into state select 'language', to_jsonb(id) from public.learning_languages where learner_id = auth.uid();
insert into state values ('travel', public.create_library(pg_temp.uuid_of('language'), 'Travel', 'en') -> 'id');
select public.capture_learning_language_entry(pg_temp.uuid_of('language'), 'en', 'palabra' || n, 'word ' || n, 'Una palabra ' || n || '.', null, false, 'A word ' || n || '.', pg_temp.uuid_of('travel'))
from generate_series(1, 10) as n;

insert into state
select 'created', public.create_theme(
  pg_temp.uuid_of('language'), 'The songs of Primera', 'Primera', 'music_artist',
  '{"step":1,"trackIndex":0,"track":"Primera vez","album":"Mar","line":8,"next":{"trackIndex":0,"track":"Primera vez","line":9}}',
  pg_temp.lyrics(array['noche', 'luna', 'calle', 'fuego', 'viento', 'cielo', 'sombra', 'beso']),
  '{"artist":{"id":"primera","name":"Primera"},"tracks":[{"id":"1","name":"Primera vez","album":"Mar"}],"previousArtists":[]}'
);
insert into state select 'theme', value -> 'theme' -> 'id' from state where key = 'created';
select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'created')::uuid);

insert into state values ('lyric', to_jsonb(pg_temp.example_id('La noche suena.'))), ('own', to_jsonb(pg_temp.example_id('Una palabra 1.')));
select public.set_example_audio_clip(pg_temp.uuid_of('lyric'), pg_temp.clip(pg_temp.uuid_of('lyric')), 900);
select public.set_example_audio_clip(pg_temp.uuid_of('own'), pg_temp.clip(pg_temp.uuid_of('own')), 900);

select public.move_vocabulary_entry_to_library(pg_temp.entry_of('noche'), pg_temp.uuid_of('travel'));
select public.publish_library(pg_temp.uuid_of('travel'));

select is(
  (select jsonb_path_query_array(entry, '$.senses[*].examples[*].text')
   from jsonb_array_elements(public.library_page(pg_temp.uuid_of('language'), p_library_id => pg_temp.uuid_of('travel')) -> 'entries') as entry
   where entry ->> 'expression' = 'noche'),
  '["La noche suena."]'::jsonb,
  'the owner still sees the lyric line on the moved word'
);

select pg_temp.as_learner(2);

select is(pg_temp.shared_examples('noche'), '[]'::jsonb, 'a word moved out of a music artist Theme is shared without its lyric line');
select is(pg_temp.shared_examples('palabra1'), '["Una palabra 1."]'::jsonb, 'the Learner''s own Example is still shared');
select ok(not public.published_audio_clip(pg_temp.clip(pg_temp.uuid_of('lyric'))), 'the clip of a lyric line is unreachable by other Learners');
select ok(public.published_audio_clip(pg_temp.clip(pg_temp.uuid_of('own'))), 'the clip of the Learner''s own Example stays reachable');

select public.add_published_library(pg_temp.uuid_of('travel'));
select isnt(pg_temp.entry_of('noche'), null, 'a new Library Copy holds the word');
select is(
  (select count(*) from public.examples where learner_id = auth.uid() and text = 'La noche suena.'),
  0::bigint,
  'a new Library Copy leaves the lyric line out'
);

select pg_temp.as_learner(1);
select pg_temp.edit_examples('noche', jsonb_build_array(
  jsonb_build_object('id', pg_temp.uuid_of('lyric'), 'text', 'La noche suena fuerte.'),
  jsonb_build_object('text', 'Es de noche.')
));
select pg_temp.as_learner(2);
select is(pg_temp.shared_examples('noche'), '["Es de noche."]'::jsonb, 'an edited lyric line stays private while a new Example on the same word is shared');

select pg_temp.as_learner(1);
select public.capture_learning_language_entry(pg_temp.uuid_of('language'), 'en', 'palabra2', 'word 2', '  La  luna suena. ', null, false, null, pg_temp.uuid_of('travel'));
select pg_temp.as_learner(2);
select is(pg_temp.shared_examples('palabra2'), '["Una palabra 2."]'::jsonb, 'a lyric line typed again on another word stays private');

select is(
  (select audio_clip_path from public.examples where learner_id = auth.uid() and text = 'Una palabra 1.'),
  pg_temp.clip(pg_temp.uuid_of('own')),
  'a Library Copy follows the clip of the author''s own Example'
);
select pg_temp.as_learner(1);
select pg_temp.edit_examples('palabra1', jsonb_build_array(
  jsonb_build_object('id', pg_temp.uuid_of('own'), 'text', 'La calle suena.')
));
select is(
  (select count(*) from public.examples where learner_id = auth.uid() and text = 'La calle suena.'),
  1::bigint,
  'an Example edited into a lyric line merges with it'
);
select pg_temp.as_learner(2);
select is(pg_temp.shared_examples('palabra1'), '[]'::jsonb, 'an Example merged with a lyric line stays private');

select pg_temp.as_learner(1);
insert into state values ('own 3', to_jsonb(pg_temp.example_id('Una palabra 3.')));
select public.set_example_audio_clip(pg_temp.uuid_of('own 3'), pg_temp.clip(pg_temp.uuid_of('own 3')), 700);
select public.continue_theme(
  pg_temp.uuid_of('theme'),
  '{"step":2,"trackIndex":0,"track":"Primera vez","album":"Mar","line":12,"next":null}',
  pg_temp.lyrics(array['playa', 'arena']) || jsonb_build_array(jsonb_build_object('expression', 'tres', 'translation', 'three', 'example', 'Una palabra 3.', 'song', 'Primera vez')),
  jsonb_build_array(jsonb_build_object('senseId', pg_temp.sense_of('luna'), 'example', 'Miro la luna.'))
);
select pg_temp.as_learner(2);
select is(pg_temp.shared_examples('palabra3'), '[]'::jsonb, 'an Example that a lyric line turns out to repeat stops being shared');
select is(
  (select audio_clip_path from public.examples where learner_id = auth.uid() and text = 'Una palabra 3.'),
  null,
  'Library Copies stop following the clip of an Example that became protected'
);

select pg_temp.as_learner(1);
select public.discard_lesson((select id from public.lessons where learner_id = auth.uid() and status = 'active'));
select public.move_vocabulary_entry_to_library(pg_temp.entry_of('playa'), pg_temp.uuid_of('travel'));
select public.move_vocabulary_entry_to_library(pg_temp.entry_of('luna'), pg_temp.uuid_of('travel'));
insert into state select 'prepared', to_jsonb(public.begin_prepared_top_up(pg_temp.uuid_of('theme'), true));
select public.store_prepared_top_up(
  (select id from public.theme_prepared_top_ups where theme_id = pg_temp.uuid_of('theme')),
  '{"step":3,"trackIndex":0,"track":"Primera vez","album":"Mar","line":14,"next":null}',
  pg_temp.lyrics(array['marea', 'orilla', 'espuma']),
  jsonb_build_array(jsonb_build_object('senseId', pg_temp.sense_of('calle'), 'example', 'Cruzo la calle.'))
);
select public.continue_theme(
  pg_temp.uuid_of('theme'), null, null, null,
  (select id from public.theme_prepared_top_ups where theme_id = pg_temp.uuid_of('theme'))
);
select public.discard_lesson((select id from public.lessons where learner_id = auth.uid() and status = 'active'));
select public.move_vocabulary_entry_to_library(pg_temp.entry_of('marea'), pg_temp.uuid_of('travel'));
select public.move_vocabulary_entry_to_library(pg_temp.entry_of('calle'), pg_temp.uuid_of('travel'));

select pg_temp.as_learner(2);
select is(pg_temp.shared_examples('playa'), '[]'::jsonb, 'a lyric line from a later Theme Lesson is protected');
select is(pg_temp.shared_examples('luna'), '["Miro la luna."]'::jsonb, 'an Example written for a word whose lyric line is paused is no lyric line');
select is(pg_temp.shared_examples('marea'), '[]'::jsonb, 'a lyric line from a Prepared Top-up is protected');
select is(pg_temp.shared_examples('calle'), '["Cruzo la calle."]'::jsonb, 'an Example a Prepared Top-up wrote for a paused word is no lyric line');

select * from finish();
rollback;
