begin;

select plan(6);

insert into auth.users (id, email)
values
  ('f1f1f1f1-f1f1-f1f1-f1f1-f1f1f1f1f1f1', 'themer@example.test'),
  ('f2f2f2f2-f2f2-f2f2-f2f2-f2f2f2f2f2f2', 'author@example.test'),
  ('f3f3f3f3-f3f3-f3f3-f3f3-f3f3f3f3f3f3', 'reader@example.test');

create temporary table state (key text primary key, value text) on commit drop;
grant all on state to authenticated;

create function pg_temp.entries(p_words text[])
returns jsonb
language sql
as $$
  select jsonb_agg(jsonb_build_object(
    'expression', word,
    'translation', word || ' meaning',
    'example', 'Una frase con ' || word || '.',
    'exampleTranslation', 'A sentence with ' || word || '.'
  ) order by ordinal)
  from unnest(p_words) with ordinality as words(word, ordinal);
$$;

create function pg_temp.own_example(p_text text)
returns uuid
language sql
as $$
  select id from public.examples where learner_id = auth.uid() and text = p_text;
$$;

create function pg_temp.own_path(p_text text, p_name text)
returns text
language sql
as $$
  select auth.uid()::text || '/examples/' || pg_temp.own_example(p_text)::text || '/' || p_name;
$$;

set local role authenticated;
select set_config('app.lesson_min_questions', '8', true);
select set_config('app.lesson_max_questions', '8', true);
select set_config('request.jwt.claim.sub', 'f1f1f1f1-f1f1-f1f1-f1f1-f1f1f1f1f1f1', true);

select public.create_learning_language('es');

insert into state values ('theme', public.create_theme(
  (select id from public.learning_languages where learner_id = auth.uid()),
  'travel',
  'Travel',
  'general_topic',
  '{"subtopic":"Airports","step":1}',
  pg_temp.entries(array['maleta', 'vuelo', 'billete', 'frontera', 'equipaje', 'aduana', 'pasaporte', 'andén'])
) -> 'theme' ->> 'id');

select is(
  public.attach_theme_example_audio_clips(
    (select value::uuid from state where key = 'theme'),
    jsonb_build_array(jsonb_build_object(
      'exampleId', pg_temp.own_example('Una frase con maleta.'),
      'path', pg_temp.own_path('Una frase con maleta.', 'synthesised.wav'),
      'durationMs', 700
    ))
  ),
  1,
  'a Learner without Theme Access receives a synthesised Example clip'
);

select is(
  (public.example_recording_allowance() ->> 'remaining')::integer,
  30,
  'a synthesised Example clip never counts toward the Example Recording Limit'
);

select public.set_example_audio_clip(pg_temp.own_example('Una frase con maleta.'), pg_temp.own_path('Una frase con maleta.', 'mine.webm'), 1500);

select is(
  (public.example_recording_allowance() ->> 'remaining')::integer,
  29,
  'replacing a synthesised Example clip counts like any other recording'
);

select set_config('request.jwt.claim.sub', 'f2f2f2f2-f2f2-f2f2-f2f2-f2f2f2f2f2f2', true);
select public.create_learning_language('es');
select public.set_username('Limit_Author');
insert into state values ('library', public.create_library((select id from public.learning_languages where learner_id = auth.uid()), 'Travel', 'en') ->> 'id');
select public.capture_learning_language_entry((select id from public.learning_languages where learner_id = auth.uid()), 'en', 'viaje' || n, 'trip ' || n, null, null, false, null, (select value::uuid from state where key = 'library'))
from generate_series(1, 10) as n;
select public.capture_learning_language_entry((select id from public.learning_languages where learner_id = auth.uid()), 'en', 'casa', 'house', 'La casa es grande.', null, false, 'The house is big.', (select value::uuid from state where key = 'library'));
select public.set_example_audio_clip(pg_temp.own_example('La casa es grande.'), pg_temp.own_path('La casa es grande.', 'first.webm'), 2400);
select public.publish_library((select value::uuid from state where key = 'library'));

select set_config('request.jwt.claim.sub', 'f3f3f3f3-f3f3-f3f3-f3f3-f3f3f3f3f3f3', true);
select public.add_published_library((select value::uuid from state where key = 'library'));

select isnt(
  (select audio_clip_path from public.examples where id = pg_temp.own_example('La casa es grande.')),
  null,
  'a Library Copy''s Example follows the author''s clip'
);

select set_config('request.jwt.claim.sub', 'f2f2f2f2-f2f2-f2f2-f2f2-f2f2f2f2f2f2', true);
select public.set_example_audio_clip(pg_temp.own_example('La casa es grande.'), pg_temp.own_path('La casa es grande.', 'second.webm'), 2600);

select set_config('request.jwt.claim.sub', 'f3f3f3f3-f3f3-f3f3-f3f3-f3f3f3f3f3f3', true);

select is(
  (select audio_clip_duration_ms from public.examples where id = pg_temp.own_example('La casa es grande.')),
  2600,
  'a Library Copy follows the author''s replaced clip'
);

select is(
  (public.example_recording_allowance() ->> 'remaining')::integer,
  30,
  'clips a Library Copy follows never count toward the Example Recording Limit'
);

select * from finish();
rollback;
