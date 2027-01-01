begin;

select plan(9);

insert into auth.users (id, email) values ('39310000-0000-0000-0000-000000000001', 'owner-3931@example.test');

create temporary table state (key text primary key, value uuid) on commit drop;
grant all on state to authenticated;

create function pg_temp.uuid_of(p_key text)
returns uuid
language sql
as $$
  select value from state where key = p_key;
$$;

create function pg_temp.entry_of(p_library text, p_expression text)
returns uuid
language sql
as $$
  select id from public.learning_vocabulary_entries
  where library_id = pg_temp.uuid_of(p_library) and expression = p_expression;
$$;

create function pg_temp.new_library(p_key text)
returns void
language sql
as $$
  insert into state
  select p_key, (public.create_library(pg_temp.uuid_of('language'), p_key, 'en') ->> 'id')::uuid;
$$;

create function pg_temp.add_word(p_library text, p_expression text, p_answer_language_tag text default 'en')
returns void
language sql
as $$
  select public.capture_learning_language_entry(
    pg_temp.uuid_of('language'), p_answer_language_tag, p_expression, p_expression || ' meaning', null, null, p_answer_language_tag <> 'en', null, pg_temp.uuid_of(p_library)
  );
$$;

create function pg_temp.rename_word(p_library text, p_from text, p_to text, p_answer_language_tag text)
returns void
language sql
as $$
  select public.update_vocabulary_entry(vocabulary_entries.id, p_to, '[{"translations": [{"text": "renamed"}]}]')
  from public.vocabulary_entries
  join public.study_pairs on study_pairs.id = vocabulary_entries.study_pair_id
  where vocabulary_entries.learning_vocabulary_entry_id = pg_temp.entry_of(p_library, p_from)
    and study_pairs.reference_language_tag = p_answer_language_tag;
$$;

create function pg_temp.own_words()
returns integer
language sql
as $$
  select (public.learner_achievements() -> 0 ->> 'progress')::integer;
$$;

create function pg_temp.reputation()
returns integer
language sql
as $$
  select (public.learner_reputation() ->> 'reputation')::integer;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '39310000-0000-0000-0000-000000000001', true);
select public.create_learning_language('es');
insert into state select 'language', id from public.learning_languages where learner_id = auth.uid();
select pg_temp.new_library('first');
select pg_temp.new_library('second');
select pg_temp.new_library('third');

select pg_temp.add_word('first', 'palabra' || n) from generate_series(1, 9) as n;
select pg_temp.add_word('first', 'palabra1', 'uk');
select pg_temp.add_word('second', 'propia');
select public.copy_vocabulary_entry_to_library(pg_temp.entry_of('first', 'palabra' || n), pg_temp.uuid_of('second'))
from generate_series(1, 9) as n;

select is(pg_temp.own_words(), 10, 'Copied Entries do not count toward Own words');
select is(pg_temp.reputation(), 0, 'Copied Entries do not bring a Library to its 10 entries');
select is(
  (select (library ->> 'entry_count')::integer from jsonb_array_elements(public.library_overview(pg_temp.uuid_of('language'))) as library where library ->> 'name' = 'second'),
  10,
  'Copied Entries count as entries of their Library'
);
select lives_ok(
  format('select public.publish_library(%L)', pg_temp.uuid_of('second')),
  'Copied Entries count toward the 10 entries publishing needs'
);

select pg_temp.rename_word('second', 'palabra2', 'otra2', 'en');
select pg_temp.rename_word('second', 'palabra1', 'otra1', 'uk');
select ok(
  pg_temp.entry_of('second', 'palabra1') is not null and pg_temp.entry_of('second', 'otra1') is not null and pg_temp.own_words() = 10,
  'edited Copied Entries still do not count, even when a rename separates an Answer Language'
);

select public.move_vocabulary_entry_to_library(pg_temp.entry_of('second', 'palabra3'), pg_temp.uuid_of('third'));
select is(pg_temp.own_words(), 10, 'a moved Copied Entry still does not count');

select public.create_learning_language('pt');
insert into state select 'portuguese', id from public.learning_languages where learner_id = auth.uid() and language_tag = 'pt';
select public.capture_learning_language_entry(pg_temp.uuid_of('portuguese'), 'en', 'luz', 'light');
select public.move_vocabulary_entries(
  array(select id from public.vocabulary_entries where learning_vocabulary_entry_id = pg_temp.entry_of('second', 'palabra4')),
  (select id from public.study_pairs where learner_id = auth.uid() and target_language_tag = 'pt' and reference_language_tag = 'en')
);
select is(pg_temp.own_words(), 11, 'a Copied Entry corrected to another Learning Language still does not count');

select is(pg_temp.reputation(), 0, 'editing and moving Copied Entries earns no Reputation');
select pg_temp.add_word('second', 'propia' || n) from generate_series(2, 10) as n;
select is(pg_temp.reputation(), 5, 'ten words that are not Copied Entries earn the Library its Reputation');

select * from finish();
rollback;
