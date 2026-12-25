begin;

select plan(7);

select set_config('app.lesson_min_questions', '8', true);
select set_config('app.lesson_max_questions', '8', true);

insert into auth.users (id) values ('32300000-0000-0000-0000-000000000011');

insert into public.theme_access (learner_id)
values ('32300000-0000-0000-0000-000000000011');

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
select set_config('request.jwt.claim.sub', '32300000-0000-0000-0000-000000000011', true);

select public.create_learning_language('es');

insert into state values ('created', public.create_theme(
  (select id from public.learning_languages where learner_id = auth.uid()),
  'travel',
  'Travel',
  'general_topic',
  '{"subtopic":"Airports","step":1}',
  pg_temp.words(array['maleta', 'vuelo', 'billete', 'frontera', 'equipaje', 'aduana', 'pasaporte', 'andén'])
));

select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'created')::uuid);

reset role;
delete from public.theme_access where learner_id = '32300000-0000-0000-0000-000000000011';
set local role authenticated;

select throws_ok(
  $$ select public.continue_theme(
    (select value -> 'theme' ->> 'id' from state where key = 'created')::uuid,
    '{"subtopic":"Hotels","step":2}',
    pg_temp.words(array['hotel', 'llave', 'cama'])
  ) $$,
  'Themes are a paid feature. Theme Access is required.',
  'without Theme Access a Theme is not topped up'
);

select throws_ok(
  $$ select public.create_theme(
    (select id from public.learning_languages where learner_id = auth.uid()),
    'football', 'Football', 'general_topic', '{"subtopic":"Stadiums","step":1}',
    pg_temp.words(array['gol', 'balón', 'campo', 'portero', 'árbitro', 'falta', 'córner', 'equipo'])
  ) $$,
  'You reached today’s limit for new Themes.',
  'without Theme Access a second new Theme on the same day is not created'
);

insert into state values ('review', public.continue_theme((select value -> 'theme' ->> 'id' from state where key = 'created')::uuid, null, null));

select is(
  (select value -> 'reviewOnly' from state where key = 'review'),
  'true'::jsonb,
  'without Theme Access a Theme Lesson starts review-only'
);

select is(
  (select total_count from public.lessons where id = (select value -> 'lesson' ->> 'id' from state where key = 'review')::uuid),
  8,
  'without Theme Access the Theme Library uses soft pauses and still fills the Lesson with paused Senses'
);

select is(
  (select source_position from public.themes where id = (select value -> 'theme' ->> 'id' from state where key = 'created')::uuid),
  '{"subtopic":"Airports","step":1}'::jsonb,
  'without Theme Access the Source Position stays put'
);

select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'review')::uuid);

reset role;
insert into public.theme_access (learner_id) values ('32300000-0000-0000-0000-000000000011');
set local role authenticated;

select is(
  (select plan -> 'sourcePosition' from public.theme_top_up_plan((select value -> 'theme' ->> 'id' from state where key = 'created')::uuid) as plan),
  '{"subtopic":"Airports","step":1}'::jsonb,
  'restored Theme Access plans generation from the stored Source Position'
);

insert into state values ('restored', public.continue_theme(
  (select value -> 'theme' ->> 'id' from state where key = 'created')::uuid,
  '{"subtopic":"Hotels","step":2}',
  pg_temp.words(array['hotel', 'llave', 'cama', 'toalla', 'ducha', 'piscina', 'recepción', 'almohada'])
));

select is(
  (select value -> 'theme' -> 'sourcePosition' from state where key = 'restored'),
  '{"subtopic":"Hotels","step":2}'::jsonb,
  'restored Theme Access resumes generation and advances the Source Position'
);

select * from finish();
rollback;
