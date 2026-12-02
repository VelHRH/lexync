begin;

select plan(22);

insert into auth.users (id, email, raw_user_meta_data)
values
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'author@example.test', '{}'::jsonb),
  ('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', 'reader@example.test', '{"username": "Night_Owl"}'::jsonb),
  ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'late@example.test', '{"username": "night_owl"}'::jsonb);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select is(
  public.username(),
  '{"username": "learner-a1a1a1a1", "confirmed": true}'::jsonb,
  'a Learner who signs up without a username gets a generated one'
);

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

select throws_ok(
  $$select public.set_username('a b')$$,
  'P0001',
  'A username uses 3 to 30 letters, digits, underscores or hyphens.',
  'a username must be well formed'
);

select is(public.set_username('  Fox_Reader  '), 'Fox_Reader', 'a Learner chooses a username');
select is(public.username()->>'username', 'Fox_Reader', 'the chosen username is read back');
select is(public.set_username('fox-reader-2'), 'fox-reader-2', 'a Learner can change their username');
select lives_ok($$select public.set_username('Fox_Reader')$$, 'a Learner can take back their own earlier username');
select is(public.username_available('FOX_READER'), true, 'a Learner''s own username counts as available to them');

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

select is(public.username()->>'username', 'Night_Owl', 'a Learner keeps the username they chose at sign-up');

select throws_ok(
  format($$select public.unpublish_library(%L)$$, (select id from travel)),
  'P0001',
  'Library is unavailable.',
  'another Learner cannot unpublish a Library'
);
select is((select count(*) from public.learner_profiles), 1::bigint, 'a Learner reads only their own profile row');

select set_config('request.jwt.claim.sub', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', true);

select is(
  public.username()->>'username',
  'learner-c3c3c3c3c3',
  'a username taken at sign-up falls back to a generated one'
);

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

select is(public.username_available('fox_reader'), false, 'a username is unavailable regardless of letter case');
select throws_ok(
  $$select public.set_username('fox_reader')$$,
  'P0001',
  'That username is taken.',
  'a username is unique regardless of letter case'
);
select is(public.username()->>'username', 'Night_Owl', 'a refused username is not assigned');

select throws_ok(
  $$select email from auth.users$$,
  '42501',
  'permission denied for table users',
  'another Learner cannot read any email'
);

select * from finish();
rollback;
