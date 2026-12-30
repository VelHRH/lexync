begin;

select plan(21);

insert into auth.users (id) values ('39200000-0000-0000-0000-000000000001');
insert into public.theme_access (learner_id) values ('39200000-0000-0000-0000-000000000001');

create function pg_temp.words(p_words text[])
returns jsonb
language sql
as $$
  select jsonb_agg(jsonb_build_object(
    'expression', word,
    'translation', word || ' meaning',
    'example', 'Una frase con ' || word || '.'
  ) order by ordinal)
  from unnest(p_words) with ordinality as words(word, ordinal);
$$;

create temporary table state (key text primary key, value jsonb) on commit drop;
grant all on state to authenticated;

create function pg_temp.uuid_of(p_key text)
returns uuid
language sql
as $$
  select (value #>> '{}')::uuid from state where key = p_key;
$$;

create function pg_temp.entry_of(p_library text, p_expression text)
returns uuid
language sql
as $$
  select id from public.learning_vocabulary_entries
  where library_id = pg_temp.uuid_of(p_library) and expression = p_expression;
$$;

create function pg_temp.avoids(p_expression text)
returns boolean
language sql
as $$
  select public.theme_top_up_plan(pg_temp.uuid_of('theme')) -> 'avoidExpressions' ? p_expression;
$$;

create function pg_temp.start_theme(p_key text, p_name text, p_words text[])
returns void
language plpgsql
as $$
declare
  created jsonb := public.create_theme(
    pg_temp.uuid_of('language'), p_name, p_name, 'general_topic', '{"subtopic":"Start","step":1}', pg_temp.words(p_words)
  );
begin
  insert into state values
    (p_key, created -> 'theme' -> 'id'),
    (p_key || ' library', created -> 'theme' -> 'libraryId');
  perform public.discard_lesson((created -> 'lesson' ->> 'id')::uuid);
end;
$$;

set local role authenticated;
select set_config('app.lesson_min_questions', '8', true);
select set_config('app.lesson_max_questions', '12', true);
select set_config('app.lesson_sense_pause_in_practice', '0', true);
select set_config('app.lesson_sense_pause_new_or_learned', '0', true);
select set_config('request.jwt.claim.sub', '39200000-0000-0000-0000-000000000001', true);

select public.create_learning_language('es');
insert into state values ('language', to_jsonb((select id from public.learning_languages where learner_id = auth.uid())));
select public.capture_learning_language_entry(pg_temp.uuid_of('language'), 'en', 'casa', 'house');
insert into state values ('ordinary', to_jsonb((select id from public.libraries where learner_id = auth.uid())));
insert into state values ('work', public.create_library(pg_temp.uuid_of('language'), 'Work', 'en') -> 'id');
select pg_temp.start_theme('theme', 'Travel', array['maleta', 'vuelo', 'billete', 'frontera', 'equipaje', 'aduana', 'pasaporte', 'andén', 'mapa', 'ruta']);
select pg_temp.start_theme('other', 'Food', array['pan', 'queso', 'vino', 'sal', 'arroz', 'sopa', 'carne', 'fruta']);

select throws_ok(
  format('select public.move_vocabulary_entry_to_library(%L, %L)', pg_temp.entry_of('ordinary', 'casa'), pg_temp.uuid_of('theme library')),
  'P0001',
  '“Travel” belongs to a Theme, and words cannot be moved into a Theme. Choose another Library.',
  'a move from an ordinary Library into a Theme is refused with an explanation'
);
select isnt(pg_temp.entry_of('ordinary', 'casa'), null, 'a refused word stays where it was');
select throws_ok(
  format('select public.move_vocabulary_entry_to_library(%L, %L)', pg_temp.entry_of('theme library', 'maleta'), pg_temp.uuid_of('other library')),
  'P0001',
  '“Food” belongs to a Theme, and words cannot be moved into a Theme. Choose another Library.',
  'a move from one Theme into another is refused'
);
select ok(not pg_temp.avoids('casa'), 'a refused move leaves the Expressions a Theme avoids alone');

insert into state values ('maleta', to_jsonb(pg_temp.entry_of('theme library', 'maleta')));
select lives_ok(
  format('select public.move_vocabulary_entry_to_library(%L, %L)', pg_temp.uuid_of('maleta'), pg_temp.uuid_of('ordinary')),
  'a word moves out of a Theme'
);
select is(pg_temp.entry_of('ordinary', 'maleta'), pg_temp.uuid_of('maleta'), 'the moved word keeps its identity and so its progress');
select ok(pg_temp.avoids('maleta'), 'a Theme avoids an Expression after it was moved out');
select ok(
  not (public.theme_top_up_plan(pg_temp.uuid_of('other')) -> 'avoidExpressions' ? 'maleta'),
  'another Theme may still bring the Expression'
);
select throws_ok(
  format('select public.move_vocabulary_entry_to_library(%L, %L)', pg_temp.uuid_of('maleta'), pg_temp.uuid_of('theme library')),
  'P0001',
  '“Travel” belongs to a Theme, and words cannot be moved into a Theme. Choose another Library.',
  'a word cannot be moved back into its Theme'
);
select throws_ok(
  format('select public.continue_theme(%L, %L, %L)', pg_temp.uuid_of('theme'), '{"subtopic":"Hotels","step":2}', pg_temp.words(array['MALETA', 'hotel', 'llave'])),
  'P0001',
  'Generated content repeats an Expression the Learner already has.',
  'a top-up that brings the Expression back in another spelling is refused'
);

select public.move_vocabulary_entry_to_library(pg_temp.uuid_of('maleta'), pg_temp.uuid_of('work'));
select ok(pg_temp.avoids('maleta'), 'the Theme still avoids the Expression after another move');
select public.delete_vocabulary_entry((select id from public.vocabulary_entries where learning_vocabulary_entry_id = pg_temp.uuid_of('maleta')));
select is(pg_temp.entry_of('work', 'maleta'), null, 'the moved word is deleted from the ordinary Library');
select ok(pg_temp.avoids('maleta'), 'the Theme still avoids the Expression after the word is deleted there');

select public.delete_vocabulary_entry((select id from public.vocabulary_entries where learning_vocabulary_entry_id = pg_temp.entry_of('theme library', 'vuelo')));
select ok(not pg_temp.avoids('vuelo'), 'a word deleted from the Theme itself may come back');

select public.capture_learning_language_entry(pg_temp.uuid_of('language'), 'en', 'Maleta', 'suitcase', null, null, false, null, pg_temp.uuid_of('theme library'));
select lives_ok(
  format('select public.move_vocabulary_entry_to_library(%L, %L)', pg_temp.entry_of('theme library', 'Maleta'), pg_temp.uuid_of('ordinary')),
  'a word added to the Theme again by hand moves out again'
);

insert into state values ('prepared', to_jsonb(public.begin_prepared_top_up(pg_temp.uuid_of('theme'), true)));
select public.store_prepared_top_up(pg_temp.uuid_of('prepared'), '{"subtopic":"Hotels","step":2}', pg_temp.words(array['hotel', 'cama', 'llave']));
select public.capture_learning_language_entry(pg_temp.uuid_of('language'), 'en', 'Hotel', 'hotel', null, null, false, null, pg_temp.uuid_of('theme library'));
select public.move_vocabulary_entry_to_library(pg_temp.entry_of('theme library', 'Hotel'), pg_temp.uuid_of('ordinary'));
select is(
  public.theme_top_up_plan(pg_temp.uuid_of('theme')) -> 'preparedTopUp' -> 'expressions',
  '["cama", "llave"]'::jsonb,
  'a Prepared Top-up made before the move drops the Expression from its plan'
);
select lives_ok(
  format('select public.continue_theme(%L, null, null, null, %L)', pg_temp.uuid_of('theme'), pg_temp.uuid_of('prepared')),
  'the rest of the Prepared Top-up is used'
);
select is(
  (
    select array_agg(expression order by expression)
    from public.learning_vocabulary_entries
    where library_id = pg_temp.uuid_of('theme library')
      and public.expression_identity(expression) collate public.unicode_casefold in ('hotel', 'cama', 'llave', 'maleta')
  ),
  array['cama', 'llave'],
  'neither moved Expression comes back with the Prepared Top-up'
);

reset role;
update public.themes set source_kind = 'music_artist' where id = pg_temp.uuid_of('theme');
set local role authenticated;
select ok(pg_temp.avoids('Hotel'), 'a music artist Theme avoids an Expression moved out');

reset role;
update public.themes set source_kind = 'learning_material' where id = pg_temp.uuid_of('theme');
set local role authenticated;
select ok(pg_temp.avoids('Hotel'), 'a Learning Material Theme avoids an Expression moved out');

select lives_ok(
  format('select public.delete_library(%L)', pg_temp.uuid_of('theme library')),
  'a Theme that remembers Expressions can still be deleted'
);

select * from finish();
rollback;
