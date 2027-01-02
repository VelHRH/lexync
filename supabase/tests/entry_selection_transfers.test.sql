begin;

select plan(44);

insert into auth.users (id, email) values
  ('39400000-0000-0000-0000-000000000001', 'owner-394@example.test'),
  ('39400000-0000-0000-0000-000000000002', 'other-394@example.test');
insert into public.theme_access (learner_id) values ('39400000-0000-0000-0000-000000000001');

create temporary table state (key text primary key, value uuid) on commit drop;
grant all on state to authenticated;

create function pg_temp.uuid_of(p_key text)
returns uuid
language sql
as $$
  select value from state where key = p_key;
$$;

create function pg_temp.as_learner(p_number integer)
returns void
language sql
as $$
  select set_config('request.jwt.claim.sub', '39400000-0000-0000-0000-00000000000' || p_number, true);
$$;

create function pg_temp.new_library(p_key text, p_language text default 'language')
returns void
language sql
as $$
  insert into state
  select p_key, (public.create_library(pg_temp.uuid_of(p_language), p_key, 'en') ->> 'id')::uuid;
$$;

create function pg_temp.capture(p_library text, p_words text[], p_language text default 'language')
returns void
language sql
as $$
  select public.capture_learning_language_entry(pg_temp.uuid_of(p_language), 'en', word, word || ' meaning', null, null, false, null, pg_temp.uuid_of(p_library))
  from unnest(p_words) as word;
$$;

create function pg_temp.entries(p_library text, p_words text[] default null)
returns uuid[]
language sql
as $$
  select coalesce(array_agg(id order by created_at, id), '{}')
  from public.learning_vocabulary_entries
  where library_id = pg_temp.uuid_of(p_library)
    and (p_words is null or expression = any(p_words));
$$;

create function pg_temp.words(p_library text)
returns text[]
language sql
as $$
  select array_agg(expression order by expression)
  from public.learning_vocabulary_entries
  where library_id = pg_temp.uuid_of(p_library);
$$;

create function pg_temp.words_of(p_ids jsonb)
returns text[]
language sql
as $$
  select coalesce(array_agg(expression order by expression), '{}')
  from public.learning_vocabulary_entries
  where id::text in (select jsonb_array_elements_text(p_ids));
$$;

create function pg_temp.transferring(p_function text, p_ids uuid[], p_library text)
returns text
language sql
as $$
  select format('select public.%I(%L::uuid[], %L)', p_function, p_ids, pg_temp.uuid_of(p_library));
$$;

create function pg_temp.matching(p_query text default null, p_collection text default null, p_unfiled boolean default false, p_progress text default null)
returns text[]
language sql
as $$
  select array_agg(expression order by expression)
  from public.learning_vocabulary_entries
  where id = any(public.library_entry_ids(pg_temp.uuid_of('home'), p_query, pg_temp.uuid_of(p_collection), p_unfiled, p_progress));
$$;

set local role authenticated;

select pg_temp.as_learner(2);
select public.create_learning_language('es');
insert into state select 'other language', id from public.learning_languages where learner_id = auth.uid();
select pg_temp.new_library('foreign', 'other language');
select pg_temp.capture('foreign', array['ajeno'], 'other language');
insert into state select 'foreign entry', (pg_temp.entries('foreign'))[1];

select pg_temp.as_learner(1);
select public.create_learning_language('es');
select public.create_learning_language('de');
insert into state select case language_tag when 'es' then 'language' else 'german' end, id
from public.learning_languages where learner_id = auth.uid();
select pg_temp.new_library('home');
select pg_temp.new_library('travel');
select pg_temp.new_library('haus', 'german');
select pg_temp.capture('home', array['casa', 'perro', 'gato', 'mesa']);
select pg_temp.capture('travel', array['perro', 'tren']);
select pg_temp.capture('haus', array['Haus'], 'german');
insert into state
select 'pets', (public.create_collection(pg_temp.uuid_of('language'), 'Pets', pg_temp.uuid_of('home')) ->> 'id')::uuid;
select public.add_collection_membership(pg_temp.uuid_of('pets'), id)
from unnest(pg_temp.entries('home', array['perro', 'gato'])) as id;

select is(pg_temp.matching(), array['casa', 'gato', 'mesa', 'perro'], 'selecting all covers the whole Library');
select is(pg_temp.matching(p_query => '  CAS '), array['casa'], 'selecting all follows the search by expression');
select is(pg_temp.matching(p_query => 'gato mean'), array['gato'], 'selecting all follows the search by translation');
select is(pg_temp.matching(p_collection => 'pets'), array['gato', 'perro'], 'selecting all follows the Collection');
select is(pg_temp.matching(p_unfiled => true), array['casa', 'mesa'], 'selecting all follows the unfiled scope');
select is(pg_temp.matching(p_progress => 'learned'), null, 'selecting all follows the progress filter');
select is(
  (select array_agg(id order by id) from unnest(public.library_entry_ids(pg_temp.uuid_of('home'), p_progress_state => 'new')) as id),
  (select array_agg((entry ->> 'learning_vocabulary_entry_id')::uuid order by (entry ->> 'learning_vocabulary_entry_id')::uuid)
   from jsonb_array_elements(public.library_page(pg_temp.uuid_of('language'), p_library_id => pg_temp.uuid_of('home'), p_progress_state => 'new') -> 'entries') as entry),
  'selecting all covers the entries the Library shows'
);
select throws_ok(
  format('select public.library_entry_ids(%L)', pg_temp.uuid_of('foreign')),
  'Library is unavailable.',
  'another Learner''s Library cannot be listed'
);

select is(
  public.preview_vocabulary_entries_transfer(pg_temp.entries('home'), pg_temp.uuid_of('travel')),
  '{"transfer_count": 3, "skipped_count": 1}'::jsonb,
  'the preview counts the entries to transfer and to skip'
);
select is(pg_temp.words('home'), array['casa', 'gato', 'mesa', 'perro'], 'the preview changes nothing');

insert into state select 'gato', (pg_temp.entries('home', array['gato']))[1];
create temporary table copied on commit drop as
select public.copy_vocabulary_entries_to_library(pg_temp.entries('home', array['casa', 'gato', 'perro']), pg_temp.uuid_of('travel')) as result;
select is((select (result ->> 'transferred_count')::integer from copied), 2, 'copying reports the entries it copied');
select is((select pg_temp.words_of(result -> 'skipped_entry_ids') from copied), array['perro'], 'copying names the entries it skipped');
select is(pg_temp.words('travel'), array['casa', 'gato', 'perro', 'tren'], 'copying adds the entries the Library lacked');
select is(pg_temp.words('home'), array['casa', 'gato', 'mesa', 'perro'], 'copying leaves the originals');
select is(
  (select count(*)::integer from public.learning_vocabulary_entries where library_id = pg_temp.uuid_of('travel') and is_copied_entry),
  2,
  'every copy is a Copied Entry'
);
select is(
  (select array_agg(entry ->> 'expression')
   from jsonb_array_elements(public.library_page(pg_temp.uuid_of('language'), p_library_id => pg_temp.uuid_of('travel')) -> 'entries') as entry
   where entry ->> 'expression' in ('casa', 'gato')),
  (select array_agg(entry ->> 'expression')
   from jsonb_array_elements(public.library_page(pg_temp.uuid_of('language'), p_library_id => pg_temp.uuid_of('home')) -> 'entries') as entry
   where entry ->> 'expression' in ('casa', 'gato')),
  'copies keep the order of the originals'
);
select is(
  (select jsonb_path_query_array(entry, '$.senses[*].translations[*].text')
   from jsonb_array_elements(public.library_page(pg_temp.uuid_of('language'), p_library_id => pg_temp.uuid_of('travel')) -> 'entries') as entry
   where entry ->> 'expression' = 'gato'),
  '["gato meaning"]'::jsonb,
  'a copy has the original''s Senses'
);

select public.delete_vocabulary_entry(id)
from public.vocabulary_entries
where learning_vocabulary_entry_id = any(pg_temp.entries('travel', array['gato', 'casa']));

create temporary table practised on commit drop as
select senses.id
from public.senses
join public.vocabulary_entries on vocabulary_entries.id = senses.vocabulary_entry_id
where vocabulary_entries.learning_vocabulary_entry_id = pg_temp.uuid_of('gato');
create temporary table moved on commit drop as
select public.move_vocabulary_entries_to_library(pg_temp.entries('home') || pg_temp.entries('home', array['gato']), pg_temp.uuid_of('travel')) as result;
select is((select (result ->> 'transferred_count')::integer from moved), 3, 'moving counts each selected entry once');
select is((select pg_temp.words_of(result -> 'skipped_entry_ids') from moved), array['perro'], 'moving names the entries it skipped');
select is(pg_temp.words('travel'), array['casa', 'gato', 'mesa', 'perro', 'tren'], 'moving takes the entries to the target');
select is(pg_temp.words('home'), array['perro'], 'a skipped entry stays where it was');
select is((pg_temp.entries('travel', array['gato']))[1], pg_temp.uuid_of('gato'), 'a moved entry is the same entry');
select is(
  (select array_agg(senses.id)
   from public.senses
   join public.vocabulary_entries on vocabulary_entries.id = senses.vocabulary_entry_id
   where vocabulary_entries.learning_vocabulary_entry_id = pg_temp.uuid_of('gato')),
  (select array_agg(id) from practised),
  'a moved entry keeps its Senses, which carry its progress'
);
select is(
  (select array_agg(learning_vocabulary_entry_id) from public.collection_memberships where collection_id = pg_temp.uuid_of('pets')),
  pg_temp.entries('home', array['perro']),
  'moved entries leave their Collections and skipped entries stay in theirs'
);

create function pg_temp.refusals(p_ids uuid[], p_library text, p_message text, p_description text)
returns setof text
language plpgsql
as $$
declare
  function_name text;
begin
  foreach function_name in array array['preview_vocabulary_entries_transfer', 'move_vocabulary_entries_to_library', 'copy_vocabulary_entries_to_library'] loop
    return next throws_ok(pg_temp.transferring(function_name, p_ids, p_library), p_message, p_description || ': ' || function_name);
  end loop;
end;
$$;

select * from pg_temp.refusals(
  pg_temp.entries('travel') || pg_temp.uuid_of('foreign entry'), 'home',
  'Some of the selected Vocabulary Entries are unavailable. Select them again.',
  'another Learner''s entry is refused'
);
select * from pg_temp.refusals(
  pg_temp.entries('travel') || pg_temp.entries('haus'), 'home',
  'Choose a Library of the same Learning Language.',
  'an entry of another Learning Language is refused'
);
select * from pg_temp.refusals(
  (select array_agg(gen_random_uuid()) from generate_series(1, 501)), 'home',
  'Select at most 500 Vocabulary Entries.',
  'more than 500 entries are refused'
);
select is(pg_temp.words('home'), array['perro'], 'a refused operation changes nothing');

create temporary table theme on commit drop as
select public.create_theme(
  pg_temp.uuid_of('language'), 'Trips', 'Trips', 'general_topic', '{"subtopic":"Start","step":1}',
  (select jsonb_agg(jsonb_build_object('expression', word, 'translation', word || ' meaning', 'example', 'Una frase con ' || word || '.'))
   from unnest(array['maleta', 'vuelo', 'billete', 'frontera', 'equipaje', 'aduana', 'pasaporte', 'andén']) as word)
) as created;
insert into state select 'theme', (created -> 'theme' ->> 'libraryId')::uuid from theme;

select * from pg_temp.refusals(
  pg_temp.entries('travel'), 'theme',
  '“Trips” belongs to a Theme, and words cannot be moved or copied into a Theme. Choose another Library.',
  'a Theme''s Library is refused as a target'
);

reset role;
create function pg_temp.fail_part_way()
returns trigger
language plpgsql
as $$
begin
  if new.expression = 'mesa' then
    raise exception 'The connection was lost.';
  end if;
  return new;
end;
$$;
create trigger fail_part_way before insert or update on public.learning_vocabulary_entries
for each row execute function pg_temp.fail_part_way();
set local role authenticated;

select throws_ok(
  pg_temp.transferring('copy_vocabulary_entries_to_library', pg_temp.entries('travel'), 'home'),
  'The connection was lost.',
  'a copy can fail part way'
);
select throws_ok(
  pg_temp.transferring('move_vocabulary_entries_to_library', pg_temp.entries('travel'), 'home'),
  'The connection was lost.',
  'a move can fail part way'
);
select is(
  jsonb_build_array(pg_temp.words('home'), pg_temp.words('travel')),
  '[["perro"], ["casa", "gato", "mesa", "perro", "tren"]]'::jsonb,
  'a failure part way leaves every entry as it was'
);

reset role;
create function pg_temp.awards()
returns jsonb
language sql
security definer
as $$
  select jsonb_build_object(
    'own words', (select count(*) from public.achievements where learner_id = auth.uid() and family = 'own_words'),
    'reputation', (select count(*) from public.reputation_awards where learner_id = auth.uid() and reason = 'library_reached_ten_entries')
  );
$$;

set local role authenticated;

select pg_temp.as_learner(2);
select pg_temp.new_library('borrowed', 'other language');
select pg_temp.new_library('own', 'other language');
select pg_temp.new_library('spare', 'other language');
reset role;
update public.libraries set is_copy = true where id = pg_temp.uuid_of('borrowed');
set local role authenticated;
select pg_temp.capture('borrowed', array['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez'], 'other language');
select is(pg_temp.awards(), '{"own words": 0, "reputation": 0}'::jsonb, 'words in a Library Copy earn nothing');
select public.copy_vocabulary_entries_to_library(pg_temp.entries('borrowed'), pg_temp.uuid_of('spare'));
select is(pg_temp.awards(), '{"own words": 0, "reputation": 0}'::jsonb, 'copying a selection earns nothing');
select public.move_vocabulary_entries_to_library(pg_temp.entries('borrowed'), pg_temp.uuid_of('own'));
select is(pg_temp.awards(), '{"own words": 1, "reputation": 1}'::jsonb, 'moving a selection earns Own words and Reputation');
select pg_temp.new_library('later', 'other language');
select pg_temp.capture('later', array['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'a10'], 'other language');
select is((pg_temp.awards() ->> 'reputation')::integer, 2, 'words captured after a transfer still earn Reputation');

select * from finish();
rollback;
