begin;

select plan(13);

select set_config('app.lesson_min_questions', '8', true);
select set_config('app.lesson_max_questions', '8', true);

insert into auth.users (id) values
  ('32200000-0000-0000-0000-000000000001'),
  ('32200000-0000-0000-0000-000000000002');

insert into public.theme_access (learner_id)
values ('32200000-0000-0000-0000-000000000001');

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
select set_config('request.jwt.claim.sub', '32200000-0000-0000-0000-000000000001', true);

select public.create_learning_language('es');
insert into state values ('language', to_jsonb((select id from public.learning_languages where learner_id = auth.uid())));
select public.capture_learning_language_entry((select value #>> '{}' from state where key = 'language')::uuid, 'en', 'casa', 'house', 'Mi casa es grande.');
insert into state values ('casa sense', to_jsonb((
  select senses.id
  from public.senses
  join public.vocabulary_entries as bridge on bridge.id = senses.vocabulary_entry_id
  where bridge.expression = 'casa'
)));

insert into state values ('created', public.create_theme(
  (select value #>> '{}' from state where key = 'language')::uuid,
  'Spanish for travelling',
  'Travel',
  'general_topic',
  '{"subtopic":"Airports","step":1}',
  pg_temp.words(array['maleta', 'vuelo', 'billete', 'frontera', 'equipaje', 'aduana', 'pasaporte', 'andén'])
));
insert into state values ('theme', (select value -> 'theme' -> 'id' from state where key = 'created'));
select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'created')::uuid);

insert into state values ('maleta sense', to_jsonb((
  select senses.id
  from public.senses
  join public.vocabulary_entries as bridge on bridge.id = senses.vocabulary_entry_id
  where bridge.expression = 'maleta'
)));

select set_config('app.lesson_sense_pause_in_practice', '0', true);
select set_config('app.lesson_sense_pause_new_or_learned', '0', true);
select set_config('app.lesson_example_pause', '100', true);

insert into state values ('plan', public.theme_top_up_plan((select value #>> '{}' from state where key = 'theme')::uuid));

select is(
  (select jsonb_array_length(value -> 'shownExamples') from state where key = 'plan'),
  8,
  'the plan lists every Example already shown in the Theme'
);

select ok(
  (select value -> 'shownExamples' @> '["Una frase con maleta."]' and not value -> 'shownExamples' @> '["Mi casa es grande."]' from state where key = 'plan'),
  'the plan lists only Examples shown in the Theme Library'
);

select is(
  (
    select jsonb_build_object('expression', due -> 'expression', 'translation', due -> 'translation', 'examples', due -> 'examples')
    from state, jsonb_array_elements(value -> 'sensesNeedingExamples') as due
    where key = 'plan' and due ->> 'senseId' = (select value #>> '{}' from state where key = 'maleta sense')
  ),
  '{"expression":"maleta","translation":"maleta meaning","examples":["Una frase con maleta."]}'::jsonb,
  'the plan lists a due Sense whose Examples are all paused, with the Examples it already has'
);

select is(
  (select jsonb_array_length(value -> 'sensesNeedingExamples') from state where key = 'plan'),
  8,
  'every due Sense with only paused Examples needs a new Example'
);

select set_config('app.lesson_example_pause', '0', true);

select is(
  (public.theme_top_up_plan((select value #>> '{}' from state where key = 'theme')::uuid) -> 'sensesNeedingExamples'),
  '[]'::jsonb,
  'a Sense with an unpaused Example needs no new Example'
);

select set_config('app.lesson_example_pause', '100', true);

select throws_ok(
  format(
    $$select public.continue_theme(%L, '{"subtopic":"Airports","step":1}', %L, %L)$$,
    (select value #>> '{}' from state where key = 'theme'),
    pg_temp.words(array['frase']),
    jsonb_build_array(
      jsonb_build_object('senseId', (select value #>> '{}' from state where key = 'maleta sense'), 'example', 'Otra maleta nueva.', 'exampleTranslation', 'Another new suitcase.'),
      jsonb_build_object('senseId', (select value #>> '{}' from state where key = 'casa sense'), 'example', 'Otra casa nueva.', 'exampleTranslation', 'Another new house.')
    )
  ),
  'P0001',
  'A new Example must belong to a Sense in the Theme Library.',
  'a new Example for a Sense outside the Theme Library is refused'
);

select throws_ok(
  format(
    $$select public.continue_theme(%L, '{"subtopic":"Airports","step":1}', %L, %L)$$,
    (select value #>> '{}' from state where key = 'theme'),
    pg_temp.words(array['frase']),
    jsonb_build_array(
      jsonb_build_object('senseId', (select value #>> '{}' from state where key = 'maleta sense'), 'example', ' Una frase  con maleta.', 'exampleTranslation', 'A sentence with suitcase.')
    )
  ),
  'P0001',
  'A new Example repeats an Example its Sense already has.',
  'a new Example that repeats one of its Sense''s Examples is refused'
);

select is(
  (select count(*) from public.examples where text in ('Otra maleta nueva.', 'Otra casa nueva.')) + (select count(*) from public.learning_vocabulary_entries where expression = 'frase'),
  0::bigint,
  'a refused top-up leaves none of its harvested Senses or new Examples behind'
);

select set_config('app.lesson_min_questions', '9', true);
select set_config('app.lesson_max_questions', '9', true);

insert into state values ('harvested', public.continue_theme(
  (select value #>> '{}' from state where key = 'theme')::uuid,
  '{"subtopic":"Airports","step":1}',
  pg_temp.words(array['frase']),
  jsonb_build_array(
    jsonb_build_object('senseId', (select value #>> '{}' from state where key = 'maleta sense'), 'example', 'Otra maleta nueva.', 'exampleTranslation', 'Another new suitcase.')
  )
));

select is(
  (select source_position from public.themes where id = (select value #>> '{}' from state where key = 'theme')::uuid),
  '{"subtopic":"Airports","step":1}'::jsonb,
  'harvesting words from shown Examples keeps the Source Position'
);

select is(
  (
    select count(*)
    from public.lesson_questions as questions
    join public.senses on senses.id = questions.sense_id
    join public.vocabulary_entries as bridge on bridge.id = senses.vocabulary_entry_id
    where questions.lesson_id = (select value -> 'lesson' ->> 'id' from state where key = 'harvested')::uuid
      and bridge.expression = 'frase'
  ),
  1::bigint,
  'a harvested Sense is asked in its Premium Lesson'
);

select is(
  (
    select array_agg(examples.text order by examples.text)
    from public.sense_examples
    join public.examples on examples.id = sense_examples.example_id
    where sense_examples.sense_id = (select value #>> '{}' from state where key = 'maleta sense')::uuid
  ),
  array['Otra maleta nueva.', 'Una frase con maleta.'],
  'the new Example is linked to its Sense'
);

select is(
  (
    select questions.revealed_example
    from public.lesson_questions as questions
    where questions.lesson_id = (select value -> 'lesson' ->> 'id' from state where key = 'harvested')::uuid
      and questions.sense_id = (select value #>> '{}' from state where key = 'maleta sense')::uuid
  ),
  'Otra maleta nueva.',
  'the Premium Lesson uses the new Example for the Sense whose Examples were paused'
);

select set_config('request.jwt.claim.sub', '32200000-0000-0000-0000-000000000002', true);

select is(
  (select count(*) from public.examples where text = 'Otra maleta nueva.'),
  0::bigint,
  'another Learner cannot see the new Example'
);

select * from finish();
rollback;
