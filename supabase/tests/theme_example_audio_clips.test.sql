begin;

select plan(15);

insert into auth.users (id)
values
  ('a7a7a7a7-a7a7-a7a7-a7a7-a7a7a7a7a7a7'),
  ('b8b8b8b8-b8b8-b8b8-b8b8-b8b8b8b8b8b8');

insert into public.theme_access (learner_id)
values ('a7a7a7a7-a7a7-a7a7-a7a7-a7a7a7a7a7a7');

create temporary table state (key text primary key, value jsonb) on commit drop;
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

create function pg_temp.clip(p_example_id text, p_synthesised boolean default true)
returns jsonb
language sql
as $$
  select case when p_synthesised then jsonb_build_object(
    'exampleId', p_example_id,
    'path', auth.uid()::text || '/examples/' || p_example_id || '/' || gen_random_uuid()::text || '.wav',
    'durationMs', 700
  ) else jsonb_build_object('exampleId', p_example_id) end;
$$;

create function pg_temp.example_id(p_text text)
returns text
language sql
as $$
  select id::text from public.examples where learner_id = auth.uid() and text = p_text;
$$;

set local role authenticated;
select set_config('app.lesson_min_questions', '8', true);
select set_config('app.lesson_max_questions', '8', true);
select set_config('request.jwt.claim.sub', 'a7a7a7a7-a7a7-a7a7-a7a7-a7a7a7a7a7a7', true);

select public.create_learning_language('es');
select set_config('test.ll', (select id::text from public.learning_languages where learner_id = auth.uid()), true);
select public.capture_learning_language_entry(current_setting('test.ll')::uuid, 'en', 'casa', 'house', 'Una frase con maleta.');

insert into state values ('created', public.create_theme(
  current_setting('test.ll')::uuid,
  'travel',
  'Travel',
  'general_topic',
  '{"subtopic":"Airports","step":1}',
  pg_temp.entries(array['maleta', 'vuelo', 'billete', 'frontera', 'equipaje', 'aduana', 'pasaporte', 'andén'])
));
select set_config('test.theme', (select value -> 'theme' ->> 'id' from state where key = 'created'), true);

select is(
  (select array_agg(pending ->> 'text' order by pending ->> 'text') from jsonb_array_elements(public.pending_theme_example_audio_clips(current_setting('test.theme')::uuid)) as pending),
  array['Una frase con aduana.', 'Una frase con andén.', 'Una frase con billete.', 'Una frase con equipaje.', 'Una frase con frontera.', 'Una frase con pasaporte.', 'Una frase con vuelo.'],
  'every Example a first Theme Lesson generates awaits synthesis, and an Example it reuses does not'
);

select is(
  public.attach_theme_example_audio_clips(
    current_setting('test.theme')::uuid,
    jsonb_build_array(
      pg_temp.clip(pg_temp.example_id('Una frase con vuelo.')),
      pg_temp.clip(pg_temp.example_id('Una frase con billete.')),
      pg_temp.clip(pg_temp.example_id('Una frase con frontera.')),
      pg_temp.clip(pg_temp.example_id('Una frase con equipaje.')),
      pg_temp.clip(pg_temp.example_id('Una frase con pasaporte.')),
      pg_temp.clip(pg_temp.example_id('Una frase con andén.')),
      pg_temp.clip(pg_temp.example_id('Una frase con aduana.'), false),
      pg_temp.clip(pg_temp.example_id('Una frase con maleta.'))
    )
  ),
  6,
  'attaching reports how many synthesised Example clips were attached'
);

select is(
  (select count(*) from public.examples where learner_id = auth.uid() and audio_clip_path like '%.wav' and audio_clip_duration_ms = 700),
  6::bigint,
  'each synthesised Example receives its Audio Clip'
);

select is(
  (select audio_clip_path from public.examples where id = pg_temp.example_id('Una frase con aduana.')::uuid),
  null,
  'a failed synthesis leaves its Example without a clip'
);

select is(
  (select audio_clip_path from public.examples where id = pg_temp.example_id('Una frase con maleta.')::uuid),
  null,
  'an Example generated before the Theme never receives a synthesised clip'
);

select is(
  public.pending_theme_example_audio_clips(current_setting('test.theme')::uuid),
  '[]'::jsonb,
  'an attempted synthesis, failed or not, is never attempted again'
);

select is(
  public.attach_theme_example_audio_clips(current_setting('test.theme')::uuid, jsonb_build_array(pg_temp.clip(pg_temp.example_id('Una frase con aduana.')))),
  0,
  'an Example whose synthesis was already attempted never receives a later clip'
);

select public.remove_example_audio_clip(pg_temp.example_id('Una frase con vuelo.')::uuid);

select is(
  public.attach_theme_example_audio_clips(current_setting('test.theme')::uuid, jsonb_build_array(pg_temp.clip(pg_temp.example_id('Una frase con vuelo.')))),
  0,
  'a removed synthesised clip is never synthesised again'
);

select set_config('test.own_path', auth.uid()::text || '/examples/' || pg_temp.example_id('Una frase con billete.') || '/' || gen_random_uuid()::text || '.webm', true);
select public.set_example_audio_clip(pg_temp.example_id('Una frase con billete.')::uuid, current_setting('test.own_path'), 1500);

select is(
  (select audio_clip_path from public.examples where id = pg_temp.example_id('Una frase con billete.')::uuid),
  current_setting('test.own_path'),
  'a Learner replaces a synthesised Example clip with their own recording'
);

select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'created')::uuid);
select set_config('app.lesson_max_questions', '12', true);
select set_config('app.lesson_sense_pause_in_practice', '0', true);
select set_config('app.lesson_sense_pause_new_or_learned', '0', true);

insert into state values ('continued', public.continue_theme(
  current_setting('test.theme')::uuid,
  '{"subtopic":"Hotels","step":2}',
  pg_temp.entries(array['hotel', 'cama', 'llave']),
  jsonb_build_array(jsonb_build_object(
    'senseId', (
      select senses.id
      from public.senses
      join public.vocabulary_entries as bridge on bridge.id = senses.vocabulary_entry_id
      where bridge.expression = 'vuelo' and senses.learner_id = auth.uid()
    ),
    'example', 'El vuelo sale tarde.',
    'exampleTranslation', 'The flight leaves late.'
  ))
));

select is(
  (select array_agg(pending ->> 'text' order by pending ->> 'text') from jsonb_array_elements(public.pending_theme_example_audio_clips(current_setting('test.theme')::uuid)) as pending),
  array['El vuelo sale tarde.', 'Una frase con cama.', 'Una frase con hotel.', 'Una frase con llave.'],
  'a later Theme Lesson queues the Examples of its new words and its regenerated Examples'
);

select is(
  public.attach_theme_example_audio_clips(
    current_setting('test.theme')::uuid,
    jsonb_build_array(jsonb_build_object(
      'exampleId', pg_temp.example_id('El vuelo sale tarde.'),
      'path', auth.uid()::text || '/examples/' || pg_temp.example_id('Una frase con cama.') || '/' || gen_random_uuid()::text || '.wav',
      'durationMs', 700
    ))
  ),
  0,
  'a clip stored outside its Example''s folder is never attached'
);

select set_config('request.jwt.claim.sub', 'b8b8b8b8-b8b8-b8b8-b8b8-b8b8b8b8b8b8', true);

select throws_ok(
  format($$select public.pending_theme_example_audio_clips(%L)$$, current_setting('test.theme')),
  'Theme is unavailable.',
  'another Learner cannot see which Examples of a Theme await synthesis'
);

select throws_ok(
  format($$select public.attach_theme_example_audio_clips(%L, '[]')$$, current_setting('test.theme')),
  'Theme is unavailable.',
  'another Learner cannot attach clips to a Theme''s Examples'
);

select public.create_learning_language('es');
select set_config('test.free_theme', (public.create_theme(
  (select id from public.learning_languages where learner_id = auth.uid()),
  'travel',
  'Travel',
  'general_topic',
  '{"subtopic":"Airports","step":1}',
  pg_temp.entries(array['maleta', 'vuelo', 'billete', 'frontera', 'equipaje', 'aduana', 'pasaporte', 'andén'])
) -> 'theme' ->> 'id'), true);

select throws_ok(
  'select count(*) from public.theme_example_audio_clip_syntheses',
  '42501',
  null,
  'Learners cannot read the synthesis queue directly'
);

select is(
  public.attach_theme_example_audio_clips(
    current_setting('test.free_theme')::uuid,
    (select jsonb_agg(pg_temp.clip(pending ->> 'exampleId')) from jsonb_array_elements(public.pending_theme_example_audio_clips(current_setting('test.free_theme')::uuid)) as pending)
  ),
  8,
  'a Learner without Theme Access gets synthesised clips for a first Theme Lesson'
);

select * from finish();
rollback;
