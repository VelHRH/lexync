begin;

select plan(19);

insert into auth.users (id, email)
values
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'author@example.test'),
  ('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', 'reader@example.test');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select public.create_learning_language('es');

create temporary table spanish on commit drop as
select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'es';
grant select on spanish to authenticated;

select public.capture_learning_language_entry((select id from spanish), 'en', 'palabra' || n, 'word ' || n)
from generate_series(1, 9) as n;

create temporary table travel on commit drop as
select id from public.libraries where learner_id = auth.uid();
grant select on travel to authenticated;

select is(
  (select visibility from public.libraries where id = (select id from travel)),
  'private',
  'a Library is private by default'
);

select is(public.public_handle(), null, 'a Learner has no Public Handle until they choose one');

select throws_ok(
  format($$select public.publish_library(%L)$$, (select id from travel)),
  'P0001',
  'Choose a Public Handle before publishing a Library.',
  'publishing requires a Public Handle'
);

select throws_ok(
  $$select public.set_public_handle('a b')$$,
  'P0001',
  'A Public Handle uses 3 to 30 letters, digits, underscores or hyphens.',
  'a Public Handle must be well formed'
);

select is(public.set_public_handle('  Fox_Reader  '), 'Fox_Reader', 'a Learner chooses a Public Handle');
select is(public.public_handle(), 'Fox_Reader', 'the chosen Public Handle is read back');
select is(public.set_public_handle('fox-reader-2'), 'fox-reader-2', 'a Learner can change their Public Handle');
select lives_ok($$select public.set_public_handle('Fox_Reader')$$, 'a Learner can take back their own earlier Public Handle');

select throws_ok(
  format($$select public.publish_library(%L)$$, (select id from travel)),
  'P0001',
  'A Library needs at least 10 Vocabulary Entries to be published. This one has 9.',
  'publishing is refused below 10 Vocabulary Entries'
);

select public.capture_learning_language_entry((select id from spanish), 'en', 'palabra10', 'word 10');

select is(
  public.publish_library((select id from travel))->>'visibility',
  'published',
  'a Library with 10 Vocabulary Entries can be published'
);
select is(
  (select visibility from public.libraries where id = (select id from travel)),
  'published',
  'the published Library stays published'
);

reset role;
insert into public.libraries (id, learner_id, learning_language_id, answer_language_tag, name, is_copy)
select 'c0c0c0c0-c0c0-c0c0-c0c0-c0c0c0c0c0c0', learner_id, learning_language_id, 'uk', 'Copied', true
from public.libraries
where id = (select id from travel);
insert into public.learning_vocabulary_entries (learner_id, learning_language_id, library_id, expression)
select 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', (select id from spanish), 'c0c0c0c0-c0c0-c0c0-c0c0-c0c0c0c0c0c0', 'copia' || n
from generate_series(1, 10) as n;
set local role authenticated;

select throws_ok(
  $$select public.publish_library('c0c0c0c0-c0c0-c0c0-c0c0-c0c0c0c0c0c0')$$,
  'P0001',
  'A Library added from another Learner cannot be published.',
  'a Library Copy cannot be published'
);

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select throws_ok(
  format($$select public.unpublish_library(%L)$$, (select id from travel)),
  'P0001',
  'Library is unavailable.',
  'another Learner cannot unpublish a Library'
);
select is((select count(*) from public.learner_profiles), 0::bigint, 'another Learner cannot read a Public Handle row');

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select is(
  public.unpublish_library((select id from travel))->>'visibility',
  'private',
  'a Learner can unpublish a Library at any time'
);
select is(
  public.publish_library((select id from travel)) ? 'email',
  false,
  'a published Library never carries an email'
);

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select throws_ok(
  $$select public.set_public_handle('fox_reader')$$,
  'P0001',
  'That Public Handle is taken.',
  'a Public Handle is unique regardless of letter case'
);
select is(public.public_handle(), null, 'a refused Public Handle is not assigned');

select throws_ok(
  $$select email from auth.users$$,
  '42501',
  'permission denied for table users',
  'another Learner cannot read any email'
);

select * from finish();
rollback;
