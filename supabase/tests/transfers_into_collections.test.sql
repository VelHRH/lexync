begin;

select plan(41);

insert into auth.users (id, email) values
  ('39500000-0000-0000-0000-000000000001', 'owner-395@example.test'),
  ('39500000-0000-0000-0000-000000000002', 'other-395@example.test');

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
  select set_config('request.jwt.claim.sub', '39500000-0000-0000-0000-00000000000' || p_number, true);
$$;

create function pg_temp.new_library(p_key text, p_language text default 'language')
returns void
language sql
as $$
  insert into state
  select p_key, (public.create_library(pg_temp.uuid_of(p_language), p_key, 'en') ->> 'id')::uuid;
$$;

create function pg_temp.new_collection(p_key text, p_library text, p_language text default 'language')
returns void
language sql
as $$
  insert into state
  select p_key, (public.create_collection(pg_temp.uuid_of(p_language), p_key, pg_temp.uuid_of(p_library)) ->> 'id')::uuid;
$$;

create function pg_temp.capture(p_library text, p_words text[], p_language text default 'language')
returns void
language sql
as $$
  select public.capture_learning_language_entry(pg_temp.uuid_of(p_language), 'en', word, word || ' meaning', null, null, false, null, pg_temp.uuid_of(p_library))
  from unnest(p_words) as word;
$$;

create function pg_temp.entries(p_library text, p_words text[])
returns uuid[]
language sql
as $$
  select array_agg(id order by created_at, id)
  from public.learning_vocabulary_entries
  where library_id = pg_temp.uuid_of(p_library)
    and expression = any(p_words);
$$;

create function pg_temp.words(p_library text)
returns text[]
language sql
as $$
  select coalesce(array_agg(expression order by expression), '{}')
  from public.learning_vocabulary_entries
  where library_id = pg_temp.uuid_of(p_library);
$$;

create function pg_temp.filed(p_library text, p_collection text)
returns text[]
language sql
as $$
  select coalesce(array_agg(entries.expression order by entries.expression), '{}')
  from public.collections
  join public.collection_memberships on collection_memberships.collection_id = collections.id
  join public.learning_vocabulary_entries as entries on entries.id = collection_memberships.learning_vocabulary_entry_id
  where collections.library_id = pg_temp.uuid_of(p_library)
    and collections.name = p_collection;
$$;

create function pg_temp.collections(p_library text)
returns text[]
language sql
as $$
  select coalesce(array_agg(name order by name), '{}')
  from public.collections
  where library_id = pg_temp.uuid_of(p_library);
$$;

create function pg_temp.transferring(p_function text, p_words text[], p_library text, p_collection_id uuid, p_collection_name text)
returns text
language sql
as $$
  select case when p_function like '%entries%'
    then format('select public.%I(%L::uuid[], %L, %L, %L)', p_function, pg_temp.entries('home', p_words), pg_temp.uuid_of(p_library), p_collection_id, p_collection_name)
    else format('select public.%I(%L::uuid, %L, %L, %L)', p_function, (pg_temp.entries('home', p_words))[1], pg_temp.uuid_of(p_library), p_collection_id, p_collection_name)
  end;
$$;

create function pg_temp.refusals(p_collection_id uuid, p_collection_name text, p_message text, p_description text)
returns setof text
language plpgsql
as $$
declare
  function_name text;
begin
  foreach function_name in array array[
    'move_vocabulary_entry_to_library', 'copy_vocabulary_entry_to_library',
    'move_vocabulary_entries_to_library', 'copy_vocabulary_entries_to_library'
  ] loop
    return next throws_ok(
      pg_temp.transferring(function_name, array['mesa'], 'travel', p_collection_id, p_collection_name),
      p_message,
      p_description || ': ' || function_name
    );
  end loop;
end;
$$;

set local role authenticated;

select pg_temp.as_learner(2);
select public.create_learning_language('es');
insert into state select 'other language', id from public.learning_languages where learner_id = auth.uid();
select pg_temp.new_library('foreign', 'other language');
select pg_temp.new_collection('Ajena', 'foreign', 'other language');

select pg_temp.as_learner(1);
select public.create_learning_language('es');
insert into state select 'language', id from public.learning_languages where learner_id = auth.uid();
select pg_temp.new_library('home');
select pg_temp.new_library('travel');
select pg_temp.capture('home', array['casa', 'perro', 'gato', 'mesa', 'silla', 'luna', 'sol', 'mar']);
select pg_temp.capture('travel', array['perro', 'tren']);
select pg_temp.new_collection('Pets', 'home');
select pg_temp.new_collection('Trips', 'travel');
select public.add_collection_membership(pg_temp.uuid_of('Pets'), id)
from unnest(pg_temp.entries('home', array['casa', 'perro', 'gato'])) as id;

select public.copy_vocabulary_entry_to_library((pg_temp.entries('home', array['casa']))[1], pg_temp.uuid_of('travel'), pg_temp.uuid_of('Trips'));
select is(pg_temp.filed('travel', 'Trips'), array['casa'], 'a copied entry is filed into an existing Collection');
select is(pg_temp.filed('home', 'Pets'), array['casa', 'gato', 'perro'], 'the original stays in its Collections');

select public.move_vocabulary_entry_to_library((pg_temp.entries('home', array['gato']))[1], pg_temp.uuid_of('travel'), pg_temp.uuid_of('Trips'));
select is(pg_temp.filed('travel', 'Trips'), array['casa', 'gato'], 'a moved entry is filed into an existing Collection');
select is(pg_temp.filed('home', 'Pets'), array['casa', 'perro'], 'a moved entry leaves its former Collections');

select public.copy_vocabulary_entry_to_library((pg_temp.entries('home', array['luna']))[1], pg_temp.uuid_of('travel'), p_collection_name => '  Sky ');
select is(pg_temp.filed('travel', 'Sky'), array['luna'], 'a copied entry is filed into a new Collection, whose name is trimmed');
select public.move_vocabulary_entry_to_library((pg_temp.entries('home', array['mar']))[1], pg_temp.uuid_of('travel'), p_collection_name => 'Sea');
select is(pg_temp.filed('travel', 'Sea'), array['mar'], 'a moved entry is filed into a new Collection');

select pg_temp.new_library('work');
select pg_temp.new_collection('Desk', 'work');
select pg_temp.capture('work', array['perro']);
select is(
  public.copy_vocabulary_entries_to_library(pg_temp.entries('home', array['casa', 'perro', 'mesa']), pg_temp.uuid_of('work'), pg_temp.uuid_of('Desk')) ->> 'transferred_count',
  '2',
  'a selection is copied into an existing Collection'
);
select is(pg_temp.filed('work', 'Desk'), array['casa', 'mesa'], 'only copied entries are filed, and the existing entry is left as it was');

select public.copy_vocabulary_entries_to_library(pg_temp.entries('home', array['silla', 'sol', 'perro']), pg_temp.uuid_of('work'), p_collection_name => 'Later');
select is(pg_temp.filed('work', 'Later'), array['silla', 'sol'], 'a selection is copied into a new Collection');
select is(pg_temp.collections('work'), array['Desk', 'Later'], 'one Collection is created for the whole selection');

select public.move_vocabulary_entries_to_library(pg_temp.entries('home', array['sol', 'perro']), pg_temp.uuid_of('travel'), pg_temp.uuid_of('Trips'));
select is(pg_temp.filed('travel', 'Trips'), array['casa', 'gato', 'sol'], 'a selection is moved into an existing Collection, without the skipped entry');
select is(pg_temp.filed('home', 'Pets'), array['casa', 'perro'], 'a skipped entry stays in its Collections');

select public.move_vocabulary_entries_to_library(pg_temp.entries('home', array['silla', 'perro']), pg_temp.uuid_of('travel'), p_collection_name => 'Furniture');
select is(pg_temp.filed('travel', 'Furniture'), array['silla'], 'a selection is moved into a new Collection');
select is(pg_temp.words('home'), array['casa', 'luna', 'mesa', 'perro'], 'moved entries left their Library');

select is(
  public.move_vocabulary_entries_to_library(pg_temp.entries('home', array['casa', 'perro']), pg_temp.uuid_of('travel'), p_collection_name => 'Nothing') ->> 'transferred_count',
  '0',
  'a move can skip everything'
);
select is(
  public.copy_vocabulary_entries_to_library(pg_temp.entries('home', array['casa', 'perro']), pg_temp.uuid_of('travel'), p_collection_name => 'Nothing') ->> 'transferred_count',
  '0',
  'a copy can skip everything'
);
select throws_ok(
  pg_temp.transferring(function_name, array['perro'], 'travel', null, 'Nothing'),
  '“travel” already has “perro”. Edit or delete that Vocabulary Entry first.',
  'an entry the Library already has is refused: ' || function_name
)
from unnest(array['move_vocabulary_entry_to_library', 'copy_vocabulary_entry_to_library']) as function_name;
select is(pg_temp.collections('travel'), array['Furniture', 'Sea', 'Sky', 'Trips'], 'skipping everything creates no Collection');

select * from pg_temp.refusals(pg_temp.uuid_of('Pets'), null, 'Collection is unavailable.', 'a Collection of another Library is refused');
select * from pg_temp.refusals(pg_temp.uuid_of('Ajena'), null, 'Collection is unavailable.', 'another Learner''s Collection is refused');
select * from pg_temp.refusals(null, '  ', 'Collection name is required.', 'a blank name is refused');
select * from pg_temp.refusals(pg_temp.uuid_of('Trips'), 'Trips', 'Choose a Collection or name a new one, not both.', 'two Collections are refused');

reset role;
create function pg_temp.fail_filing()
returns trigger
language plpgsql
as $$
begin
  raise exception 'The connection was lost.';
end;
$$;
create trigger fail_filing before insert on public.collection_memberships
for each row execute function pg_temp.fail_filing();
set local role authenticated;
select * from pg_temp.refusals(null, 'Lost', 'The connection was lost.', 'a failure while filing fails the operation');

select is(
  jsonb_build_array(pg_temp.words('home'), pg_temp.words('travel'), pg_temp.collections('travel')),
  '[["casa", "luna", "mesa", "perro"], ["casa", "gato", "luna", "mar", "perro", "silla", "sol", "tren"], ["Furniture", "Sea", "Sky", "Trips"]]'::jsonb,
  'a refused or failed operation moves, copies and creates nothing'
);

reset role;
drop trigger fail_filing on public.collection_memberships;
set local role authenticated;
select public.move_vocabulary_entries_to_library(pg_temp.entries('home', array['mesa']), pg_temp.uuid_of('travel'), p_collection_name => 'Trips');
select is(
  (select array_agg(name order by name) from public.collections where library_id = pg_temp.uuid_of('travel') and name = 'Trips'),
  array['Trips', 'Trips'],
  'a name the Library already uses is allowed, as when creating a Collection'
);

select * from finish();
rollback;
