begin;

select plan(31);

select set_config('app.lesson_min_questions', '8', true);
select set_config('app.lesson_max_questions', '8', true);

insert into auth.users (id) values
  ('32100000-0000-0000-0000-000000000001'),
  ('32100000-0000-0000-0000-000000000002');

insert into public.theme_access (learner_id)
values ('32100000-0000-0000-0000-000000000001');

create function pg_temp.seed_lesson(p_learner_id uuid, p_expression text)
returns void
language plpgsql
as $$
declare
  seeded_lesson_id uuid := gen_random_uuid();
  seeded_question_id uuid := gen_random_uuid();
  seeded_sense_id uuid;
  seeded_learning_language_id uuid;
begin
  select learning_languages.id into seeded_learning_language_id
  from public.learning_languages
  where learning_languages.learner_id = p_learner_id;

  select senses.id into seeded_sense_id
  from public.senses
  join public.vocabulary_entries as bridge on bridge.id = senses.vocabulary_entry_id and bridge.learner_id = senses.learner_id
  join public.learning_vocabulary_entries as entries on entries.id = bridge.learning_vocabulary_entry_id and entries.learner_id = bridge.learner_id
  where entries.learner_id = p_learner_id
    and entries.expression = p_expression;

  insert into public.lessons (id, learner_id, learning_language_id, status, completed_at, correct_count, total_count, source)
  values (seeded_lesson_id, p_learner_id, seeded_learning_language_id, 'completed', now(), 1, 1, 'vocabulary');

  insert into public.lesson_questions (
    id, lesson_id, learner_id, sense_id, ordinal, prompt, question_type, direction, answer_language_tag,
    choices, selected_answer, correct_answer, is_correct, answered_at
  )
  values (
    seeded_question_id, seeded_lesson_id, p_learner_id, seeded_sense_id, 1, p_expression, 'translation', 'recognition', 'en',
    array['gloss', 'other'], 'gloss', 'gloss', true, now()
  );

  insert into public.lesson_attempts (
    lesson_id, question_id, learner_id, sense_id, question_type, direction, selected_answer, correct_answer, is_correct, answered_at
  )
  values (seeded_lesson_id, seeded_question_id, p_learner_id, seeded_sense_id, 'translation', 'recognition', 'gloss', 'gloss', true, now());
end;
$$;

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
select set_config('request.jwt.claim.sub', '32100000-0000-0000-0000-000000000001', true);

select public.create_learning_language('es');
insert into state values ('language', to_jsonb((select id from public.learning_languages where learner_id = auth.uid())));
select public.capture_learning_language_entry((select value #>> '{}' from state where key = 'language')::uuid, 'en', 'casa', 'house');
select public.capture_learning_language_entry((select value #>> '{}' from state where key = 'language')::uuid, 'en', 'perro', 'dog');

reset role;
select pg_temp.seed_lesson('32100000-0000-0000-0000-000000000001', 'casa') from generate_series(1, 5);
set local role authenticated;

insert into state values ('created', public.create_theme(
  (select value #>> '{}' from state where key = 'language')::uuid,
  'Spanish for travelling',
  'Travel',
  'general_topic',
  '{"subtopic":"Airports","step":1}',
  pg_temp.words(array['maleta', 'vuelo', 'billete', 'frontera', 'equipaje', 'aduana', 'pasaporte', 'andén'])
));
insert into state values ('theme', (select value -> 'theme' -> 'id' from state where key = 'created'));
insert into state values ('library', (select value -> 'theme' -> 'libraryId' from state where key = 'created'));
select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'created')::uuid);

insert into state values ('plan', public.theme_top_up_plan((select value #>> '{}' from state where key = 'theme')::uuid));

select is(
  (select value ->> 'availableSenseCount' from state where key = 'plan')::integer,
  0,
  'every Sense asked in the first Premium Lesson is paused'
);

select is(
  (select jsonb_build_array(value -> 'newSenseMinimum', value -> 'newSenseMaximum') from state where key = 'plan'),
  '[8, 8]'::jsonb,
  'a Theme with no unpaused Senses generates enough new Senses to fill a Lesson'
);

select ok(
  (select value -> 'avoidExpressions' @> '["maleta", "casa"]' from state where key = 'plan'),
  'top-up avoids Expressions in the Theme Library and Learned Expressions in the Learning Language'
);

select ok(
  (select not value -> 'avoidExpressions' @> '["perro"]' from state where key = 'plan'),
  'top-up may reuse an Expression that is in another Library but not Learned'
);

select is(
  (select value -> 'sourcePosition' from state where key = 'plan'),
  '{"subtopic":"Airports","step":1}'::jsonb,
  'the plan carries the current Source Position'
);

select throws_ok(
  format(
    $$select public.continue_theme(%L, '{"subtopic":"Hotels","step":2}', %L)$$,
    (select value #>> '{}' from state where key = 'theme'),
    pg_temp.words(array['maleta', 'hotel', 'cama', 'llave', 'toalla', 'ducha', 'piscina', 'recepción'])
  ),
  'P0001',
  'Generated content repeats an Expression the Learner already has.',
  'top-up refuses an Expression already in the Theme Library'
);

select throws_ok(
  format(
    $$select public.continue_theme(%L, '{"subtopic":"Hotels","step":2}', %L)$$,
    (select value #>> '{}' from state where key = 'theme'),
    pg_temp.words(array['casa', 'hotel', 'cama', 'llave', 'toalla', 'ducha', 'piscina', 'recepción'])
  ),
  'P0001',
  'Generated content repeats an Expression the Learner already has.',
  'top-up refuses an Expression the Learner has Learned in another Library'
);

select is(
  (select source_position from public.themes where id = (select value #>> '{}' from state where key = 'theme')::uuid),
  '{"subtopic":"Airports","step":1}'::jsonb,
  'a refused top-up leaves the Source Position unchanged'
);

select throws_ok(
  format(
    $$select public.continue_theme(%L, '{"subtopic":"Hotels","step":2}', %L)$$,
    (select value #>> '{}' from state where key = 'theme'),
    pg_temp.words(array['hotel'])
  ),
  'P0001',
  'A Premium Lesson needs at least 8 unpaused Senses.',
  'a top-up that still leaves too few unpaused Senses is refused'
);

select is(
  (select count(*) from public.learning_vocabulary_entries where expression = 'hotel'),
  0::bigint,
  'a refused top-up leaves none of its generated content behind'
);

insert into state values ('other lesson', public.start_or_resume_vocabulary_lesson((select value #>> '{}' from state where key = 'language')::uuid));

select throws_ok(
  format(
    $$select public.continue_theme(%L, '{"subtopic":"Hotels","step":2}', %L)$$,
    (select value #>> '{}' from state where key = 'theme'),
    pg_temp.words(array['hotel', 'cama', 'llave', 'toalla', 'ducha', 'piscina', 'recepción', 'perro'])
  ),
  'P0001',
  'Finish the Lesson in progress before starting a Theme.',
  'a Theme cannot continue while another Lesson is active in its Learning Language'
);

select public.discard_lesson((select value ->> 'id' from state where key = 'other lesson')::uuid);

select set_config('app.lesson_max_questions', '12', true);

insert into state values ('second', public.continue_theme(
  (select value #>> '{}' from state where key = 'theme')::uuid,
  '{"subtopic":"Hotels","step":2}',
  pg_temp.words(array['hotel', 'cama', 'llave', 'toalla', 'ducha', 'piscina', 'recepción', 'perro'])
));

select set_config('app.lesson_max_questions', '8', true);

select is(
  (select value -> 'reviewOnly' from state where key = 'second'),
  'false'::jsonb,
  'a topped-up Premium Lesson brings new words'
);

select is(
  (select source_position from public.themes where id = (select value #>> '{}' from state where key = 'theme')::uuid),
  '{"subtopic":"Hotels","step":2}'::jsonb,
  'new content advances the Source Position'
);

select is(
  (
    select array_agg(entries.expression order by entries.expression)
    from public.lesson_questions as questions
    join public.senses on senses.id = questions.sense_id
    join public.vocabulary_entries as bridge on bridge.id = senses.vocabulary_entry_id
    join public.learning_vocabulary_entries as entries on entries.id = bridge.learning_vocabulary_entry_id
    where questions.lesson_id = (select value -> 'lesson' ->> 'id' from state where key = 'second')::uuid
  ),
  array['cama', 'ducha', 'hotel', 'llave', 'perro', 'piscina', 'recepción', 'toalla'],
  'a Theme scope never asks paused Senses'
);

select is(
  (
    select array_agg(distinct library_id)
    from public.learning_vocabulary_entries
    where expression = 'perro'
  ) @> array[(select value #>> '{}' from state where key = 'library')::uuid],
  true,
  'an Expression from another Library becomes its own Vocabulary Entry in the Theme Library'
);

select is(
  (select count(*) from public.learning_vocabulary_entries where expression = 'perro'),
  2::bigint,
  'the other Library keeps its own Vocabulary Entry'
);

select is(
  (public.continue_theme(
    (select value #>> '{}' from state where key = 'theme')::uuid,
    '{"subtopic":"Beaches","step":3}',
    pg_temp.words(array['playa', 'arena', 'ola'])
  ) -> 'lesson' ->> 'id'),
  (select value -> 'lesson' ->> 'id' from state where key = 'second'),
  'continuing a Theme with its Lesson in progress resumes that Lesson'
);

select is(
  (select source_position from public.themes where id = (select value #>> '{}' from state where key = 'theme')::uuid),
  '{"subtopic":"Hotels","step":2}'::jsonb,
  'resuming a Premium Lesson does not advance the Source Position'
);

select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'second')::uuid);

select set_config('app.lesson_sense_pause_in_practice', '0', true);
select set_config('app.lesson_sense_pause_new_or_learned', '0', true);

select is(
  (select jsonb_build_array(plan -> 'availableSenseCount', plan -> 'newSenseMinimum', plan -> 'newSenseMaximum')
   from public.theme_top_up_plan((select value #>> '{}' from state where key = 'theme')::uuid) as plan),
  '[16, 3, 4]'::jsonb,
  'a Theme with enough review generates three to four new Senses'
);

select set_config('app.theme_lesson_new_senses_min', '2', true);
select set_config('app.theme_lesson_new_senses_max', '2', true);

select is(
  (select jsonb_build_array(plan -> 'newSenseMinimum', plan -> 'newSenseMaximum')
   from public.theme_top_up_plan((select value #>> '{}' from state where key = 'theme')::uuid) as plan),
  '[2, 2]'::jsonb,
  'the new Sense count comes from a database setting'
);

select set_config('app.theme_lesson_new_senses_min', '', true);
select set_config('app.theme_lesson_new_senses_max', '', true);

reset role;
select pg_temp.seed_lesson('32100000-0000-0000-0000-000000000001', 'maleta') from generate_series(1, 5);
set local role authenticated;

select public.set_include_learned_senses(false);
select set_config('app.lesson_min_questions', '20', true);
select set_config('app.lesson_max_questions', '20', true);

select is(
  (select jsonb_build_array(plan -> 'availableSenseCount', plan -> 'newSenseMinimum', plan -> 'newSenseMaximum')
   from public.theme_top_up_plan((select value #>> '{}' from state where key = 'theme')::uuid) as plan),
  '[15, 5, 5]'::jsonb,
  'with Learned words excluded a Theme generates more new Senses to fill the Lesson'
);

insert into state values ('without learned', public.continue_theme(
  (select value #>> '{}' from state where key = 'theme')::uuid,
  '{"subtopic":"Stations","step":3}',
  pg_temp.words(array['tren', 'vía', 'estación', 'taquilla', 'revisor'])
));

select is(
  (select total_count from public.lessons where id = (select value -> 'lesson' ->> 'id' from state where key = 'without learned')::uuid),
  20,
  'a Premium Lesson starts with Learned words excluded instead of refusing'
);

select is(
  (
    select count(*)
    from public.lesson_questions as questions
    join public.senses on senses.id = questions.sense_id
    join public.vocabulary_entries as bridge on bridge.id = senses.vocabulary_entry_id
    join public.learning_vocabulary_entries as entries on entries.id = bridge.learning_vocabulary_entry_id
    where questions.lesson_id = (select value -> 'lesson' ->> 'id' from state where key = 'without learned')::uuid
      and entries.expression = 'maleta'
  ),
  0::bigint,
  'a Premium Lesson with Learned words excluded never asks a Learned Sense'
);

select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'without learned')::uuid);
select public.set_include_learned_senses(true);
select set_config('app.lesson_min_questions', '8', true);
select set_config('app.lesson_max_questions', '8', true);

insert into state values ('review only', public.continue_theme((select value #>> '{}' from state where key = 'theme')::uuid, null, null));

select is(
  (select value -> 'reviewOnly' from state where key = 'review only'),
  'true'::jsonb,
  'without new content a Premium Lesson starts review-only'
);

select is(
  (select total_count from public.lessons where id = (select value -> 'lesson' ->> 'id' from state where key = 'review only')::uuid),
  8,
  'a review-only Premium Lesson still asks a full Lesson'
);

select is(
  (select source_position from public.themes where id = (select value #>> '{}' from state where key = 'theme')::uuid),
  '{"subtopic":"Stations","step":3}'::jsonb,
  'a review-only Premium Lesson leaves the Source Position unchanged'
);

select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'review only')::uuid);

select set_config('app.lesson_example_pause', '100', true);

reset role;
insert into state values ('paused examples', (
  select coalesce(jsonb_agg(showings.example_id), '[]'::jsonb)
  from public.example_lesson_showings as showings
  where showings.learner_id = '32100000-0000-0000-0000-000000000001'
    and showings.last_shown_lesson_ordinal > (
      select started_count + 1 - public.lesson_example_pause()
      from public.lesson_start_counters
      where learner_id = '32100000-0000-0000-0000-000000000001'
    )
));
set local role authenticated;

insert into state values ('third', public.continue_theme(
  (select value #>> '{}' from state where key = 'theme')::uuid,
  '{"subtopic":"Beaches","step":4}',
  pg_temp.words(array['playa', 'arena', 'ola'])
));

select is(
  (
    select count(*)
    from public.lesson_questions as questions
    where questions.lesson_id = (select value -> 'lesson' ->> 'id' from state where key = 'third')::uuid
      and (
        questions.revealed_example_id in (select jsonb_array_elements_text(value)::uuid from state where key = 'paused examples')
        or questions.cloze_example_id in (select jsonb_array_elements_text(value)::uuid from state where key = 'paused examples')
      )
  ),
  0::bigint,
  'a Theme scope never shows a paused Example'
);

select is(
  (
    select count(*)
    from public.lesson_questions as questions
    join public.senses on senses.id = questions.sense_id
    join public.vocabulary_entries as bridge on bridge.id = senses.vocabulary_entry_id
    join public.learning_vocabulary_entries as entries on entries.id = bridge.learning_vocabulary_entry_id
    where questions.lesson_id = (select value -> 'lesson' ->> 'id' from state where key = 'third')::uuid
      and entries.expression in ('playa', 'arena', 'ola')
  ),
  3::bigint,
  'every newly generated Sense is asked in its Premium Lesson'
);

select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'third')::uuid);

select set_config('app.lesson_min_questions', '100', true);
select set_config('app.lesson_max_questions', '100', true);

select throws_ok(
  format($$select public.continue_theme(%L, null, null)$$, (select value #>> '{}' from state where key = 'theme')),
  'P0001',
  'Lexync could not prepare your next Premium Lesson just now. Please try again.',
  'a review-only Premium Lesson is refused when the Library cannot fill a Lesson'
);

select set_config('request.jwt.claim.sub', '32100000-0000-0000-0000-000000000002', true);

select throws_ok(
  format($$select public.theme_top_up_plan(%L)$$, (select value #>> '{}' from state where key = 'theme')),
  'P0001',
  'Theme is unavailable.',
  'another Learner cannot read a Theme top-up plan'
);

select throws_ok(
  format($$select public.continue_theme(%L, null, null)$$, (select value #>> '{}' from state where key = 'theme')),
  'P0001',
  'Themes are a paid feature. Theme Access is required.',
  'continuing a Theme requires Theme Access'
);

select * from finish();
rollback;
