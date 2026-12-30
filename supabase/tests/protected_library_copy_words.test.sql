begin;

select plan(21);

insert into auth.users (id, email) values
  ('39110000-0000-0000-0000-000000000001', 'author-3911@example.test'),
  ('39110000-0000-0000-0000-000000000002', 'copier-3911@example.test'),
  ('39110000-0000-0000-0000-000000000003', 'reader-3911@example.test');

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
  select set_config('request.jwt.claim.sub', '39110000-0000-0000-0000-00000000000' || p_number, true);
$$;

create function pg_temp.entry_of(p_library text, p_expression text)
returns uuid
language sql
as $$
  select id from public.learning_vocabulary_entries
  where library_id = pg_temp.uuid_of(p_library) and expression = p_expression;
$$;

create function pg_temp.add_word(p_library text, p_expression text, p_answer_language_tag text default 'en')
returns void
language sql
as $$
  select public.capture_learning_language_entry(
    (select learning_language_id from public.libraries where id = pg_temp.uuid_of(p_library)),
    p_answer_language_tag, p_expression, p_expression || ' meaning', null, null, p_answer_language_tag <> 'en', null, pg_temp.uuid_of(p_library)
  );
$$;

create function pg_temp.new_library(p_key text, p_name text)
returns void
language sql
as $$
  insert into state
  select p_key, (public.create_library(learning_languages.id, p_name, 'en') ->> 'id')::uuid
  from public.learning_languages
  where learner_id = auth.uid();
$$;

create function pg_temp.rename_word(p_library text, p_from text, p_to text, p_answer_language_tag text default 'en')
returns void
language sql
as $$
  select public.update_vocabulary_entry(
    vocabulary_entries.id,
    p_to,
    (select jsonb_agg(jsonb_build_object(
      'id', senses.id,
      'translations', (select jsonb_agg(jsonb_build_object('id', translations.id, 'text', translations.text)) from public.translations where translations.sense_id = senses.id)
    )) from public.senses where senses.vocabulary_entry_id = vocabulary_entries.id)
  )
  from public.vocabulary_entries
  join public.study_pairs on study_pairs.id = vocabulary_entries.study_pair_id
  where vocabulary_entries.learning_vocabulary_entry_id = pg_temp.entry_of(p_library, p_from)
    and study_pairs.reference_language_tag = p_answer_language_tag;
$$;

create function pg_temp.shared_words()
returns text
language sql
as $$
  select string_agg(entry ->> 'expression', ',' order by entry ->> 'expression')
  from jsonb_array_elements(public.preview_published_library(pg_temp.uuid_of('mine')) -> 'entries') as entry
  where entry ->> 'expression' not like 'propia%';
$$;

create function pg_temp.sharing(p_library text)
returns jsonb
language sql
as $$
  select public.library_sharing(pg_temp.uuid_of(p_library));
$$;

create function pg_temp.follower_clip(p_expression text)
returns text
language sql
security definer
as $$
  select audio_clip_path from public.learning_vocabulary_entries
  where learner_id = '39110000-0000-0000-0000-000000000003' and expression = p_expression;
$$;
grant execute on function pg_temp.follower_clip(text) to authenticated;

set local role authenticated;
select pg_temp.as_learner(1);
select public.create_learning_language('es');
select pg_temp.new_library('source', 'Source');
select pg_temp.add_word('source', word) from unnest(array['mar', 'sol', 'pan', 'sal', 'luz', 'voz', 'pez', 'rey', 'ley', 'flor']) as word;
select public.publish_library(pg_temp.uuid_of('source'));

select pg_temp.as_learner(2);
select public.create_learning_language('es');
select pg_temp.new_library('mine', 'Mine');
insert into state select 'copy', (public.add_published_library(pg_temp.uuid_of('source')) ->> 'id')::uuid;
select pg_temp.add_word('mine', 'propia' || n) from generate_series(1, 9) as n;

select is(
  pg_temp.sharing('mine'),
  '{"entry_count": 9, "shared_entry_count": 9, "copied_entry_count": 0, "untranslated_entry_count": 0, "lyric_example_count": 0}'::jsonb,
  'a Library of the Learner''s own words withholds nothing'
);

select public.move_vocabulary_entry_to_library(pg_temp.entry_of('copy', 'mar'), pg_temp.uuid_of('mine'));
select public.move_vocabulary_entry_to_library(pg_temp.entry_of('copy', 'sol'), pg_temp.uuid_of('mine'));

select is(
  pg_temp.sharing('mine') - 'untranslated_entry_count' - 'lyric_example_count',
  '{"entry_count": 11, "shared_entry_count": 9, "copied_entry_count": 2}'::jsonb,
  'words moved out of a Library Copy are counted as withheld'
);
select throws_ok(
  format('select public.publish_library(%L)', pg_temp.uuid_of('mine')),
  'P0001',
  'A Library needs at least 10 Vocabulary Entries to be published, counting only those that would be shared. This one would share 9 of 11.',
  'publishing is refused when fewer than 10 words would be shared, and the message explains the count'
);

select pg_temp.add_word('mine', 'propia10');
select lives_ok(format('select public.publish_library(%L)', pg_temp.uuid_of('mine')), 'ten shared words are enough to publish');

insert into state values ('mar', pg_temp.entry_of('mine', 'mar')), ('propia1', pg_temp.entry_of('mine', 'propia1'));
select public.set_vocabulary_entry_audio_clip(id, auth.uid() || '/' || learning_language_id || '/' || id || '/clip.webm', 500)
from public.learning_vocabulary_entries
where id in (pg_temp.uuid_of('mar'), pg_temp.uuid_of('propia1'));
insert into state select 'language', learning_language_id from public.learning_vocabulary_entries where id = pg_temp.uuid_of('mar');

create function pg_temp.clip(p_key text)
returns text
language sql
as $$
  select '39110000-0000-0000-0000-000000000002/' || pg_temp.uuid_of('language') || '/' || pg_temp.uuid_of(p_key) || '/clip.webm';
$$;

select is(
  (select count(*) from jsonb_array_elements(public.library_page(pg_temp.uuid_of('language'), p_library_id => pg_temp.uuid_of('mine')) -> 'entries')),
  12::bigint,
  'the owner still sees the withheld words'
);

select pg_temp.as_learner(3);
select is(pg_temp.shared_words(), null, 'a word moved from a Library Copy never appears to other Learners');
select is(
  (public.preview_published_library(pg_temp.uuid_of('mine')) -> 'library' ->> 'entry_count')::integer,
  10,
  'the Catalogue counts only shared words'
);
select ok(not public.published_audio_clip(pg_temp.clip('mar')), 'a clip recorded on such a word is unreachable by other Learners');
select ok(public.published_audio_clip(pg_temp.clip('propia1')), 'the clip of the Learner''s own word stays reachable');

select public.create_learning_language('es');
select public.add_published_library(pg_temp.uuid_of('mine'));
select is(
  (select count(*) from public.learning_vocabulary_entries where learner_id = auth.uid()),
  10::bigint,
  'a new Library Copy leaves the withheld words out'
);

select pg_temp.as_learner(2);
select pg_temp.rename_word('mine', 'mar', 'marea');
select pg_temp.as_learner(3);
select is(pg_temp.shared_words(), null, 'an edited word stays private');

select is(pg_temp.follower_clip('propia1'), pg_temp.clip('propia1'), 'a Library Copy follows the clip of a shared word');
select pg_temp.as_learner(2);
select pg_temp.add_word('mine', 'sol', 'uk');
select pg_temp.rename_word('mine', 'sol', 'propia1', 'uk');
select is(
  pg_temp.sharing('mine') -> 'copied_entry_count',
  '3'::jsonb,
  'a protected word renamed into another word protects the result'
);
select is(pg_temp.follower_clip('propia1'), null, 'Library Copies stop following the clip of a word that became protected');
select is(
  (select visibility from public.libraries where id = pg_temp.uuid_of('mine')),
  'published',
  'a Published Library stays published with fewer than 10 shared words'
);
select pg_temp.as_learner(3);
select is(
  (public.preview_published_library(pg_temp.uuid_of('mine')) -> 'library' ->> 'entry_count')::integer,
  9,
  'the Catalogue keeps listing it with the words that are left'
);

select pg_temp.as_learner(2);
select pg_temp.new_library('other', 'Other');
select public.move_vocabulary_entry_to_library(pg_temp.entry_of('mine', 'marea'), pg_temp.uuid_of('other'));
select is(pg_temp.sharing('other') -> 'copied_entry_count', '1'::jsonb, 'protection survives another move');

select pg_temp.add_word('other', 'hola', 'uk');
select is(
  pg_temp.sharing('other'),
  '{"entry_count": 2, "shared_entry_count": 0, "copied_entry_count": 1, "untranslated_entry_count": 1, "lyric_example_count": 0}'::jsonb,
  'a word without a Translation in the Library''s Answer Language is counted apart'
);

select public.create_learning_language('pt');
insert into state select 'portuguese', id from public.learning_languages where learner_id = auth.uid() and language_tag = 'pt';
select public.capture_learning_language_entry(pg_temp.uuid_of('portuguese'), 'en', 'luz', 'light');
insert into state select 'portuguese words', id from public.libraries where learning_language_id = pg_temp.uuid_of('portuguese');
select public.move_vocabulary_entries(
  array(select id from public.vocabulary_entries where learning_vocabulary_entry_id = pg_temp.entry_of('copy', 'luz')),
  (select id from public.study_pairs where target_language_tag = 'pt' and reference_language_tag = 'en')
);
select is(
  pg_temp.sharing('portuguese words') - 'untranslated_entry_count' - 'lyric_example_count',
  '{"entry_count": 1, "shared_entry_count": 0, "copied_entry_count": 1}'::jsonb,
  'merging a protected word into a word of another Learning Language protects the result'
);

select pg_temp.as_learner(3);
select throws_ok(
  format('select public.library_sharing(%L)', pg_temp.uuid_of('mine')),
  'P0001',
  'Library is unavailable.',
  'another Learner cannot read what a Library withholds'
);
reset role;
select ok(
  not has_function_privilege('anon', 'public.library_sharing(uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.protect_existing_material()', 'execute'),
  'the new functions are closed to those who do not need them'
);

select * from finish();
rollback;
