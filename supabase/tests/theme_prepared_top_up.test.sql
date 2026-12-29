begin;

select plan(46);

delete from vault.secrets where name in ('project_url', 'secret_key');
select vault.create_secret('http://storage.test', 'project_url');
select vault.create_secret('test-secret', 'secret_key');

insert into auth.users (id) values
  ('38600000-0000-0000-0000-000000000001'),
  ('38600000-0000-0000-0000-000000000002');

insert into public.theme_access (learner_id) values ('38600000-0000-0000-0000-000000000001');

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

create function pg_temp.deletion_queued(p_path text)
returns boolean
language sql
security definer
as $$
  select exists (select 1 from public.audio_clip_object_deletions where path = p_path);
$$;

create temporary table state (key text primary key, value jsonb) on commit drop;
grant all on state to authenticated;

create function pg_temp.uuid_of(p_key text)
returns uuid
language sql
as $$
  select (value #>> '{}')::uuid from state where key = p_key;
$$;

create function pg_temp.prepare(p_key text, p_position jsonb, p_words text[], p_examples jsonb default '[]')
returns void
language plpgsql
as $$
declare
  prepared_id uuid := public.begin_prepared_top_up(pg_temp.uuid_of('theme'), true);
begin
  insert into state values
    (p_key, to_jsonb(prepared_id)),
    (p_key || ' speech', public.store_prepared_top_up(prepared_id, p_position, pg_temp.words(p_words), p_examples));
end;
$$;

create function pg_temp.attach(p_key text)
returns void
language sql
as $$
  insert into state
  select p_key || ':' || (item ->> 'text'), to_jsonb(paths.path)
  from state, jsonb_array_elements(value) as item,
    lateral (select case item ->> 'style'
      when 'expression' then auth.uid()::text || '/' || (select value #>> '{}' from state where key = 'language') || '/' || (item ->> 'id')
      else auth.uid()::text || '/examples/' || (item ->> 'id')
    end || '/' || gen_random_uuid()::text || '.wav' as path) as paths
  where key = p_key || ' speech'
    and public.attach_prepared_audio_clip((item ->> 'id')::uuid, paths.path, 700);
$$;

set local role authenticated;
select set_config('app.lesson_min_questions', '8', true);
select set_config('app.lesson_max_questions', '12', true);
select set_config('request.jwt.claim.sub', '38600000-0000-0000-0000-000000000001', true);

select public.create_learning_language('es');
insert into state values ('language', to_jsonb((select id from public.learning_languages where learner_id = auth.uid())));
insert into state values ('created', public.create_theme(
  pg_temp.uuid_of('language'), 'travel', 'Travel', 'general_topic', '{"subtopic":"Airports","step":1}',
  pg_temp.words(array['maleta', 'vuelo', 'billete', 'frontera', 'equipaje', 'aduana', 'pasaporte', 'andén'])
));
insert into state values ('theme', (select value -> 'theme' -> 'id' from state where key = 'created'));
insert into state values ('library', (select value -> 'theme' -> 'libraryId' from state where key = 'created'));

select is(
  (select value -> 'preparedTopUp' from (select public.theme_top_up_plan(pg_temp.uuid_of('theme')) as value) as plan),
  'null'::jsonb,
  'a Theme starts without a Prepared Top-up'
);

insert into state values ('progress before', public.library_page(pg_temp.uuid_of('language'), p_library_id => pg_temp.uuid_of('library')));
insert into state values ('first', to_jsonb(public.begin_prepared_top_up(pg_temp.uuid_of('theme'), true)));

select isnt(pg_temp.uuid_of('first'), null, 'a Learner with Theme Access starts preparing');

select is(
  public.begin_prepared_top_up(pg_temp.uuid_of('theme'), true),
  null,
  'a Theme already being prepared is not prepared twice'
);

select is(
  (select count(*) from public.theme_generations),
  1::bigint,
  'preparing claims one use of the Theme Generation Limit'
);

select is(
  (select jsonb_build_array(plan -> 'preparedTopUp' -> 'status', plan -> 'preparedTopUp' -> 'stalled') from public.theme_top_up_plan(pg_temp.uuid_of('theme')) as plan),
  '["preparing", false]'::jsonb,
  'the plan says that preparation is running'
);

insert into state values ('first speech', public.store_prepared_top_up(
  pg_temp.uuid_of('first'),
  '{"subtopic":"Hotels","step":2}',
  pg_temp.words(array['hotel', 'cama', 'llave', 'toalla', 'ducha', 'piscina', 'recepción', 'perro'])
));

select is(
  (select jsonb_array_length(value) from state where key = 'first speech'),
  16,
  'every prepared Expression and Example waits for speech'
);

select pg_temp.attach('first');

select is(
  (select count(*) from public.theme_prepared_senses where audio_clip_path is not null) + (select count(*) from public.theme_prepared_examples where audio_clip_path is not null),
  16::bigint,
  'a Prepared Top-up holds the Audio Clips of its Expressions and Examples'
);

select is(
  public.begin_prepared_top_up(pg_temp.uuid_of('theme'), true),
  null,
  'a Theme with a Prepared Top-up is not prepared again'
);

select is(
  public.library_page(pg_temp.uuid_of('language'), p_library_id => pg_temp.uuid_of('library')),
  (select value from state where key = 'progress before'),
  'a Prepared Top-up does not appear in its Library'
);

select is(
  (select source_position from public.themes where id = pg_temp.uuid_of('theme')),
  '{"subtopic":"Airports","step":1}'::jsonb,
  'a Prepared Top-up leaves the Source Position put'
);

select is((select count(*) from public.vocabulary_entries), 8::bigint, 'a Prepared Top-up is not counted as Vocabulary Entries');

select is(
  (select jsonb_build_array(prepared -> 'status', prepared -> 'shortfallMinimum', prepared -> 'fillsLesson', jsonb_array_length(prepared -> 'expressions'))
   from (select public.theme_top_up_plan(pg_temp.uuid_of('theme')) -> 'preparedTopUp' as prepared) as plan),
  '["ready", 0, true, 8]'::jsonb,
  'a complete Prepared Top-up needs nothing more'
);

reset role;
insert into storage.objects (bucket_id, name, created_at)
select 'vocabulary-audio-clips', value #>> '{}', now() - interval '2 hours' from state where key = 'first:hotel';
select public.queue_unreferenced_audio_clip_objects();
select ok(
  not pg_temp.deletion_queued((select value #>> '{}' from state where key = 'first:hotel')),
  'storage cleanup keeps the files of a waiting Prepared Top-up'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', '38600000-0000-0000-0000-000000000002', true);

select is(
  (select count(*) from public.theme_prepared_top_ups) + (select count(*) from public.theme_prepared_senses) + (select count(*) from public.theme_prepared_examples),
  0::bigint,
  'another Learner cannot read a Prepared Top-up'
);

select throws_ok(
  format('select public.begin_prepared_top_up(%L, true)', pg_temp.uuid_of('theme')),
  'P0001', 'Theme is unavailable.',
  'another Learner cannot prepare a Theme'
);

select is(
  public.attach_prepared_audio_clip((select (value -> 0 ->> 'id')::uuid from state where key = 'first speech'), '38600000-0000-0000-0000-000000000001/x/y.wav', 700),
  false,
  'another Learner cannot attach an Audio Clip'
);

select ok(
  not pg_temp.deletion_queued('38600000-0000-0000-0000-000000000001/x/y.wav'),
  'another Learner cannot have files deleted'
);

select set_config('request.jwt.claim.sub', '38600000-0000-0000-0000-000000000001', true);
select throws_ok(
  $$insert into public.theme_prepared_top_ups (theme_id, learner_id) values (gen_random_uuid(), auth.uid())$$,
  '42501', null,
  'a Learner cannot write a Prepared Top-up directly'
);

select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'created')::uuid);
select set_config('app.theme_daily_generation_limit', '1', true);
select is((public.claim_theme_generation() ->> 'claimed')::boolean, false, 'the Theme Generation Limit is reached');

insert into state values ('second lesson', public.continue_theme(pg_temp.uuid_of('theme'), null, null, null, pg_temp.uuid_of('first')));

select is(
  (select jsonb_build_array(value -> 'reviewOnly', value -> 'theme' -> 'sourcePosition') from state where key = 'second lesson'),
  '[false, {"subtopic":"Hotels","step":2}]'::jsonb,
  'using a Prepared Top-up after the limit brings new words and moves the Source Position'
);

select is(
  (
    select array_agg(entries.expression order by entries.expression)
    from public.lesson_questions as questions
    join public.senses on senses.id = questions.sense_id
    join public.vocabulary_entries as bridge on bridge.id = senses.vocabulary_entry_id
    join public.learning_vocabulary_entries as entries on entries.id = bridge.learning_vocabulary_entry_id
    where questions.lesson_id = (select value -> 'lesson' ->> 'id' from state where key = 'second lesson')::uuid
  ),
  array['cama', 'ducha', 'hotel', 'llave', 'perro', 'piscina', 'recepción', 'toalla'],
  'the Theme Lesson asks the prepared Senses'
);

select is(
  (select audio_clip_path from public.learning_vocabulary_entries where expression = 'hotel'),
  (select value #>> '{}' from state where key = 'first:hotel'),
  'a used Vocabulary Entry keeps its prepared Audio Clip'
);

select is(
  (select audio_clip_path from public.examples where text = 'Una frase con hotel.'),
  (select value #>> '{}' from state where key = 'first:Una frase con hotel.'),
  'a used Example keeps its prepared Audio Clip'
);

select is(
  public.pending_theme_example_audio_clips(pg_temp.uuid_of('theme')) @> jsonb_build_array(jsonb_build_object('text', 'Una frase con hotel.')),
  false,
  'a used Example asks for no more speech'
);

select is((select count(*) from public.theme_prepared_top_ups), 0::bigint, 'a used Prepared Top-up is gone');

reset role;
select is(
  (select count(*) from public.audio_clip_object_deletions where path like '38600000-0000-0000-0000-000000000001/%'),
  0::bigint,
  'using a Prepared Top-up deletes none of its files'
);
set local role authenticated;

select is(
  public.begin_prepared_top_up(pg_temp.uuid_of('theme'), true),
  null,
  'over the Theme Generation Limit nothing is prepared'
);
select isnt(
  public.begin_prepared_top_up(pg_temp.uuid_of('theme'), false),
  null,
  'preparing a similar artist proposal claims no generation'
);
select set_config('app.theme_daily_generation_limit', '', true);

reset role;
update public.theme_prepared_top_ups set started_at = now() - interval '1 hour';
set local role authenticated;
insert into state values ('stalled', to_jsonb((select id from public.theme_prepared_top_ups)));

select is(
  (select plan -> 'preparedTopUp' -> 'stalled' from public.theme_top_up_plan(pg_temp.uuid_of('theme')) as plan),
  'true'::jsonb,
  'a preparation that never finishes is stalled'
);

select pg_temp.prepare('third', '{"subtopic":"Beaches","step":3}', array['playa', 'arena', 'ola']);

select is(
  public.store_prepared_top_up(pg_temp.uuid_of('stalled'), '{"subtopic":"Old","step":3}', pg_temp.words(array['viejo'])),
  null,
  'a stalled preparation that was replaced stores nothing'
);

select pg_temp.attach('third');
select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'second lesson')::uuid);
select public.capture_learning_language_entry(pg_temp.uuid_of('language'), 'en', 'Playa', 'beach', null, null, false, null, pg_temp.uuid_of('library'));
select set_config('app.lesson_sense_pause_in_practice', '0', true);
select set_config('app.lesson_sense_pause_new_or_learned', '0', true);

select is(
  (select jsonb_build_array(prepared -> 'expressions', prepared -> 'shortfallMinimum', prepared -> 'shortfallMaximum', prepared -> 'fillsLesson')
   from (select public.theme_top_up_plan(pg_temp.uuid_of('theme')) -> 'preparedTopUp' as prepared) as plan),
  '[["arena", "ola"], 1, 2, true]'::jsonb,
  'a prepared Expression the Theme must avoid by now is dropped and leaves a shortfall'
);

insert into state values ('third lesson', public.continue_theme(
  pg_temp.uuid_of('theme'), '{"subtopic":"Sand","step":3}', pg_temp.words(array['sombrilla']), null, pg_temp.uuid_of('third')
));

select is(
  (select count(*) from public.learning_vocabulary_entries where expression in ('arena', 'ola', 'sombrilla') and library_id = pg_temp.uuid_of('library')),
  3::bigint,
  'the kept words and the generated shortfall arrive together'
);

select is(
  (select value -> 'theme' -> 'sourcePosition' from state where key = 'third lesson'),
  '{"subtopic":"Sand","step":3}'::jsonb,
  'a shortfall moves the Source Position past the prepared one'
);

select ok(
  pg_temp.deletion_queued((select value #>> '{}' from state where key = 'third:playa'))
    and pg_temp.deletion_queued((select value #>> '{}' from state where key = 'third:Una frase con playa.')),
  'the files of a dropped word are deleted'
);

select ok(
  not pg_temp.deletion_queued((select value #>> '{}' from state where key = 'third:arena')),
  'the files of a kept word stay'
);

select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'third lesson')::uuid);

insert into state values ('maleta', to_jsonb((
  select senses.id from public.senses
  join public.vocabulary_entries as bridge on bridge.id = senses.vocabulary_entry_id
  where bridge.expression = 'maleta'
)));
select pg_temp.prepare('fourth', '{"subtopic":"Trains","step":4}', array['tren', 'vía', 'taquilla'], jsonb_build_array(
  jsonb_build_object('senseId', pg_temp.uuid_of('maleta'), 'example', 'Mi maleta pesa.', 'exampleTranslation', 'My suitcase is heavy.')
));
select pg_temp.attach('fourth');

reset role;
delete from public.theme_access where learner_id = '38600000-0000-0000-0000-000000000001';
set local role authenticated;

select throws_ok(
  format('select public.continue_theme(%L, null, null, null, %L)', pg_temp.uuid_of('theme'), pg_temp.uuid_of('fourth')),
  'P0001', 'Themes are a paid feature. Theme Access is required.',
  'without Theme Access a Prepared Top-up cannot be used'
);

insert into state values ('review', public.continue_theme(pg_temp.uuid_of('theme'), null, null));
select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'review')::uuid);

select is(
  (select id from public.theme_prepared_top_ups),
  pg_temp.uuid_of('fourth'),
  'a review-only Theme Lesson keeps the Prepared Top-up'
);

reset role;
delete from public.theme_prepared_top_ups;
set local role authenticated;
select is(public.begin_prepared_top_up(pg_temp.uuid_of('theme'), true), null, 'without Theme Access nothing is prepared');

reset role;
insert into public.theme_access (learner_id) values ('38600000-0000-0000-0000-000000000001');
set local role authenticated;
select pg_temp.prepare('fifth', '{"subtopic":"Trains","step":4}', array['tren', 'vía', 'taquilla'], jsonb_build_array(
  jsonb_build_object('senseId', pg_temp.uuid_of('maleta'), 'example', 'Mi maleta pesa.', 'exampleTranslation', 'My suitcase is heavy.')
));
select pg_temp.attach('fifth');
insert into state values ('fifth lesson', public.continue_theme(pg_temp.uuid_of('theme'), null, null, null, pg_temp.uuid_of('fifth')));

select is(
  (
    select jsonb_build_array(examples.audio_clip_path, translations.text)
    from public.sense_examples
    join public.examples on examples.id = sense_examples.example_id
    join public.example_translations as translations on translations.example_id = examples.id
    where sense_examples.sense_id = pg_temp.uuid_of('maleta') and examples.text = 'Mi maleta pesa.'
  ),
  (select jsonb_build_array(value, 'My suitcase is heavy.') from state where key = 'fifth:Mi maleta pesa.'),
  'a prepared Example joins its Sense with its translation and Audio Clip'
);

select pg_temp.prepare('sixth', '{"subtopic":"Food","step":5}', array['pan', 'queso', 'vino']);
select pg_temp.attach('sixth');

reset role;
update public.libraries set answer_language_tag = 'de' where id = pg_temp.uuid_of('library');

select is((select count(*) from public.theme_prepared_top_ups), 0::bigint, 'a changed Answer Language discards the Prepared Top-up');
select is(
  (select count(*) from state where key like 'sixth:%' and pg_temp.deletion_queued(value #>> '{}')),
  6::bigint,
  'a discarded Prepared Top-up leaves no files behind'
);
set local role authenticated;

select is(
  public.attach_prepared_audio_clip(
    (select (value -> 0 ->> 'id')::uuid from state where key = 'sixth speech'),
    '38600000-0000-0000-0000-000000000001/late/clip.wav', 700
  ),
  false,
  'an Audio Clip that arrives after its Prepared Top-up is gone is not attached'
);
select ok(pg_temp.deletion_queued('38600000-0000-0000-0000-000000000001/late/clip.wav'), 'the file of a late Audio Clip is deleted');

select pg_temp.prepare('seventh', '{"subtopic":"Food","step":5}', array['pan', 'queso', 'vino']);
select pg_temp.attach('seventh');
select public.discard_lesson((select value -> 'lesson' ->> 'id' from state where key = 'fifth lesson')::uuid);
insert into state values ('on demand', public.continue_theme(pg_temp.uuid_of('theme'), '{"subtopic":"Music","step":5}', pg_temp.words(array['canción', 'baile', 'voz'])));

select is((select count(*) from public.theme_prepared_top_ups), 0::bigint, 'words generated on demand replace a Prepared Top-up that was not used');

select pg_temp.prepare('eighth', '{"subtopic":"Cities","step":6}', array['plaza', 'calle', 'puente']);
select pg_temp.attach('eighth');
select public.discard_prepared_top_up(pg_temp.uuid_of('eighth'));
select is((select count(*) from public.theme_prepared_top_ups), 1::bigint, 'only a preparation that is still running can be given up');

reset role;
delete from public.libraries where id = pg_temp.uuid_of('library');
select is(
  (select count(*) from state where key like 'eighth:%' and pg_temp.deletion_queued(value #>> '{}')),
  6::bigint,
  'deleting a Theme deletes the files of its Prepared Top-up'
);

select * from finish();
rollback;
