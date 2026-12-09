begin;

select plan(18);

insert into auth.users (id, email)
values
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'author@example.test'),
  ('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', 'reader@example.test'),
  ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'veteran@example.test');

set local role authenticated;

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);
select public.create_learning_language('eu');
select public.set_username('Fox_Author');

create temporary table author_ids on commit drop as
select
  (select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'eu') as language_id,
  null::uuid as travel_id,
  null::uuid as work_id;
grant select, update on author_ids to authenticated;

update author_ids set travel_id = (public.create_library((select language_id from author_ids), 'Travel', 'en')->>'id')::uuid;
update author_ids set work_id = (public.create_library((select language_id from author_ids), 'Work', 'en')->>'id')::uuid;

select is(
  (select jsonb_agg(family->>'family') from jsonb_array_elements(public.learner_achievements()) as family),
  '["own_words", "completed_lessons", "longest_daily_streak", "published_libraries", "library_adds"]'::jsonb,
  'the Achievements read lists every Achievement family'
);

select is(
  public.learner_achievements()->0,
  '{"family": "own_words", "progress": 0, "next_tier": 10, "tiers": [{"tier": 10, "earned_at": null}, {"tier": 100, "earned_at": null}, {"tier": 500, "earned_at": null}, {"tier": 1000, "earned_at": null}]}'::jsonb,
  'a new Learner has no Own words tier and aims for 10'
);

select is(
  public.learner_achievements()->1,
  '{"family": "completed_lessons", "progress": 0, "next_tier": 1, "tiers": [{"tier": 1, "earned_at": null}, {"tier": 10, "earned_at": null}, {"tier": 100, "earned_at": null}, {"tier": 500, "earned_at": null}]}'::jsonb,
  'families without awards yet show zero progress toward their first tier'
);

select public.capture_learning_language_entry((select language_id from author_ids), 'en', 'viaje' || n, 'trip ' || n, null, null, false, null, (select travel_id from author_ids))
from generate_series(1, 9) as n;

select is(
  (public.learner_achievements()->0->>'progress')::integer,
  9,
  'Own words progress counts Vocabulary Entries in the Learner''s own Libraries'
);

select is(
  (select count(*)::integer from jsonb_array_elements(public.learner_achievements()->0->'tiers') as tier where tier->>'earned_at' is not null),
  0,
  '9 Vocabulary Entries earn no Own words tier'
);

select public.capture_learning_language_entry((select language_id from author_ids), 'en', 'trabajo1', 'work 1', null, null, false, null, (select work_id from author_ids));

select ok(
  (public.learner_achievements()->0->'tiers'->0->>'earned_at')::timestamptz is not null,
  'the 10th Vocabulary Entry across own Libraries earns the 10 tier with its earned time'
);

select is(
  (public.learner_achievements()->0->>'next_tier')::integer,
  100,
  'after the 10 tier the next Own words tier is 100'
);

select public.capture_learning_language_entry((select language_id from author_ids), 'en', 'trabajo' || n, 'work ' || n, null, null, false, null, (select work_id from author_ids))
from generate_series(2, 5) as n;

select throws_ok(
  'select * from public.achievements',
  '42501',
  null,
  'Learners cannot read the Achievement ledger directly'
);

select public.delete_vocabulary_entry(id)
from public.vocabulary_entries
where library_id = (select travel_id from author_ids)
  and expression in ('viaje1', 'viaje2', 'viaje3', 'viaje4', 'viaje5', 'viaje6', 'viaje7');

select is(
  (public.learner_achievements()->0->>'progress')::integer,
  7,
  'deleting Vocabulary Entries lowers Own words progress'
);

select ok(
  (public.learner_achievements()->0->'tiers'->0->>'earned_at') is not null,
  'deleting Vocabulary Entries never removes an earned Own words tier'
);

select public.capture_learning_language_entry((select language_id from author_ids), 'en', 'viaje' || n, 'trip ' || n, null, null, false, null, (select travel_id from author_ids))
from generate_series(1, 3) as n;

select is(
  (select count(*)::integer from jsonb_array_elements(public.learner_achievements()->0->'tiers') as tier where tier->>'earned_at' is not null),
  1,
  'returning to 10 Vocabulary Entries does not award the 10 tier twice'
);

select public.capture_learning_language_entry((select language_id from author_ids), 'en', 'viaje' || n, 'trip ' || n, null, null, false, null, (select travel_id from author_ids))
from generate_series(4, 10) as n;
select public.publish_library((select travel_id from author_ids));

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);
select public.create_learning_language('eu');
select public.set_username('Owl_Reader');

create temporary table reader_ids on commit drop as
select
  (select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'eu') as language_id,
  (public.add_published_library((select travel_id from author_ids))->>'id')::uuid as copy_id;
grant select on reader_ids to authenticated;

select public.capture_learning_language_entry((select language_id from reader_ids), 'en', 'extra' || n, 'extra ' || n, null, null, false, null, (select copy_id from reader_ids))
from generate_series(1, 5) as n;

select is(
  (public.learner_achievements()->0->>'progress')::integer,
  0,
  'Vocabulary Entries in a Library Copy do not count toward Own words'
);

select is(
  (select count(*)::integer from jsonb_array_elements(public.learner_achievements()->0->'tiers') as tier where tier->>'earned_at' is not null),
  0,
  'a Library Copy of 15 Vocabulary Entries earns no Own words tier'
);

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select public.move_vocabulary_entry_to_library(id, (select work_id from author_ids))
from public.learning_vocabulary_entries
where library_id = (select travel_id from author_ids)
  and expression in ('viaje8', 'viaje9');

select ok(
  (public.learner_achievements()->0->'tiers'->0->>'earned_at') is not null
    and (public.learner_achievements()->0->>'progress')::integer = 15,
  'moving Vocabulary Entries between own Libraries keeps the tier and the count'
);

select public.capture_learning_language_entry((select language_id from author_ids), 'en', 'hitza' || n, 'word ' || n, null, null, false, null, (select work_id from author_ids))
from generate_series(1, 84) as n;

select is(
  (select jsonb_agg(tier->'tier') from jsonb_array_elements(public.learner_achievements()->0->'tiers') as tier where tier->>'earned_at' is not null),
  '[10]'::jsonb,
  '99 Vocabulary Entries hold only the 10 tier'
);

select public.capture_learning_language_entry((select language_id from author_ids), 'en', 'hitza85', 'word 85', null, null, false, null, (select work_id from author_ids));

select is(
  (select jsonb_agg(tier->'tier') from jsonb_array_elements(public.learner_achievements()->0->'tiers') as tier where tier->>'earned_at' is not null),
  '[10, 100]'::jsonb,
  'the 100th Vocabulary Entry earns the 100 tier'
);

reset role;

alter table public.vocabulary_entries disable trigger award_own_words_achievements;

insert into public.learning_languages (id, learner_id, language_tag)
values ('c4000000-0000-0000-0000-000000000001', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'eu');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', true);

select public.capture_learning_language_entry('c4000000-0000-0000-0000-000000000001', 'en', 'hitz' || n, 'word ' || n, null, null, false, null, null)
from generate_series(1, 12) as n;

reset role;

update public.learning_vocabulary_entries
set created_at = '2026-10-01T00:00:00Z'::timestamptz + (substring(expression from 5)::integer * interval '1 day')
where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3';

alter table public.vocabulary_entries enable trigger award_own_words_achievements;

select is(
  (select count(*)::integer from public.achievements where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3'),
  0,
  'a Learner who reached a tier before launch holds no Achievement until the backfill'
);

select public.backfill_own_words_achievements();
select public.backfill_own_words_achievements();

select results_eq(
  $$select family, tier, earned_at from public.achievements where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3'$$,
  $$values ('own_words'::text, 10, '2026-10-11T00:00:00Z'::timestamptz)$$,
  'the backfill awards earned tiers once, dated when the threshold-th Vocabulary Entry was created'
);

select * from finish();
rollback;
