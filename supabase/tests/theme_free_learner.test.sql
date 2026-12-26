begin;

select plan(13);

select set_config('app.lesson_min_questions', '8', true);
select set_config('app.lesson_max_questions', '8', true);

insert into auth.users (id) values ('32600000-0000-0000-0000-000000000001');

insert into public.learner_timezones (learner_id, timezone)
values ('32600000-0000-0000-0000-000000000001', 'Pacific/Auckland');

create function pg_temp.words(p_words text[])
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

create temporary table state (key text primary key, value jsonb) on commit drop;
grant all on state to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.sub', '32600000-0000-0000-0000-000000000001', true);
select public.create_learning_language('es');

select is(
  public.new_theme_allowance(),
  '{"allowed":true}'::jsonb,
  'a Learner without Theme Access may start a new Theme'
);

select is(
  (public.claim_theme_generation() -> 'claimed'),
  'true'::jsonb,
  'a Learner without Theme Access claims a Theme generation'
);

insert into state values ('created', public.create_theme(
  (select id from public.learning_languages where learner_id = auth.uid()),
  'travel',
  'Travel',
  'general_topic',
  '{"subtopic":"Airports","step":1}',
  pg_temp.words(array['maleta', 'vuelo', 'billete', 'frontera', 'equipaje', 'aduana', 'pasaporte', 'andén'])
));

select is(
  (select count(*) from public.learning_vocabulary_entries where library_id = (select value -> 'theme' ->> 'libraryId' from state where key = 'created')::uuid),
  8::bigint,
  'a Learner without Theme Access creates a Theme with newly generated Senses'
);

select is(
  (select library_id from public.lessons where id = (select value -> 'lesson' ->> 'id' from state where key = 'created')::uuid),
  (select value -> 'theme' ->> 'libraryId' from state where key = 'created')::uuid,
  'the first Theme Lesson is scoped to the Theme Library'
);

select is(
  public.attach_theme_audio_clips((select value -> 'theme' ->> 'id' from state where key = 'created')::uuid, '[]'),
  0,
  'a Learner without Theme Access attaches Audio Clips to the first Theme Lesson'
);

select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'created')::uuid);

select throws_ok(
  $$ select public.continue_theme(
    (select value -> 'theme' ->> 'id' from state where key = 'created')::uuid,
    '{"subtopic":"Hotels","step":2}',
    pg_temp.words(array['hotel', 'llave', 'cama'])
  ) $$,
  'Themes are a paid feature. Theme Access is required.',
  'continuing a free Learner''s Theme brings no new Senses'
);

insert into state values ('review', public.continue_theme((select value -> 'theme' ->> 'id' from state where key = 'created')::uuid, null, null));

select is(
  (select value -> 'reviewOnly' from state where key = 'review'),
  'true'::jsonb,
  'continuing a free Learner''s Theme starts a review-only Theme Lesson'
);

select is(
  (select source_position from public.themes where id = (select value -> 'theme' ->> 'id' from state where key = 'created')::uuid),
  '{"subtopic":"Airports","step":1}'::jsonb,
  'continuing a free Learner''s Theme leaves the Source Position put'
);

select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'review')::uuid);

select is(
  public.new_theme_allowance(),
  jsonb_build_object('allowed', false, 'newThemeAllowedAt', ((now() at time zone 'Pacific/Auckland')::date + 1)::timestamp at time zone 'Pacific/Auckland'),
  'over the free daily limit the next new Theme is allowed at the next midnight in the Learner Timezone'
);

select throws_ok(
  $$ select public.create_theme(
    (select id from public.learning_languages where learner_id = auth.uid()),
    'football', 'Football', 'general_topic', '{"subtopic":"Stadiums","step":1}',
    pg_temp.words(array['gol', 'balón', 'campo', 'portero', 'árbitro', 'falta', 'córner', 'equipo'])
  ) $$,
  'You reached today’s limit for new Themes.',
  'a second new Theme on the same Learner day is refused without Theme Access'
);

select public.create_library((select id from public.learning_languages where learner_id = auth.uid()), 'Travel words', 'en');
select public.delete_library((select value -> 'theme' ->> 'libraryId' from state where key = 'created')::uuid);

select is(
  public.new_theme_allowance() -> 'allowed',
  'false'::jsonb,
  'deleting a Theme does not give back the day''s new Theme'
);

select set_config('app.theme_daily_new_theme_limit', '2', true);

select is(
  public.new_theme_allowance(),
  '{"allowed":true}'::jsonb,
  'the free daily limit on new Themes is read from configuration'
);

reset role;
insert into public.theme_access (learner_id) values ('32600000-0000-0000-0000-000000000001');
select set_config('app.theme_daily_new_theme_limit', '1', true);
set local role authenticated;

select is(
  public.new_theme_allowance(),
  '{"allowed":true}'::jsonb,
  'a Learner with Theme Access is not bound by the free daily limit on new Themes'
);

select * from finish();
rollback;
