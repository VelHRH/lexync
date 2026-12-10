begin;

select plan(12);

insert into auth.users (id, email)
values
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'lessons@example.test'),
  ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'veteran@example.test');

insert into public.learning_languages (id, learner_id, language_tag)
values
  ('e1000000-0000-0000-0000-000000000001', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'es'),
  ('e1000000-0000-0000-0000-000000000002', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'es');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select is(
  public.learner_achievements()->1,
  '{"family": "completed_lessons", "progress": 0, "next_tier": 1, "tiers": [{"tier": 1, "earned_at": null}, {"tier": 10, "earned_at": null}, {"tier": 100, "earned_at": null}, {"tier": 500, "earned_at": null}]}'::jsonb,
  'a Learner without completed Lessons aims for the 1 tier'
);

reset role;

insert into public.lessons (id, learner_id, learning_language_id, source, status, created_at)
values ('e2000000-0000-0000-0000-000000000001', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'e1000000-0000-0000-0000-000000000001', 'vocabulary', 'active', '2026-11-01T08:00:00Z');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select is(
  (public.learner_achievements()->1->>'progress')::integer,
  0,
  'an unfinished Lesson does not count'
);

reset role;

update public.lessons
set status = 'completed', completed_at = '2026-11-01T08:30:00Z'
where id = 'e2000000-0000-0000-0000-000000000001';

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select ok(
  (public.learner_achievements()->1->'tiers'->0->>'earned_at') is not null
    and (public.learner_achievements()->1->>'progress')::integer = 1
    and (public.learner_achievements()->1->>'next_tier')::integer = 10,
  'completing the first Lesson earns the 1 tier and aims for 10'
);

reset role;

insert into public.lessons (learner_id, learning_language_id, source, status, created_at, completed_at)
select 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'e1000000-0000-0000-0000-000000000001', 'dynamic', 'completed', '2026-11-01T09:00:00Z', '2026-11-01T09:00:00Z'::timestamptz + n * interval '1 minute'
from generate_series(1, 8) as n;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select is(
  (select jsonb_agg(tier->'tier') from jsonb_array_elements(public.learner_achievements()->1->'tiers') as tier where tier->>'earned_at' is not null),
  '[1]'::jsonb,
  '9 completed Lessons hold only the 1 tier'
);

select is(
  public.learner_achievements()->2,
  '{"family": "longest_daily_streak", "progress": 1, "next_tier": 3, "tiers": [{"tier": 3, "earned_at": null}, {"tier": 7, "earned_at": null}, {"tier": 14, "earned_at": null}, {"tier": 30, "earned_at": null}, {"tier": 60, "earned_at": null}, {"tier": 100, "earned_at": null}, {"tier": 200, "earned_at": null}, {"tier": 365, "earned_at": null}]}'::jsonb,
  'many Lessons on one Active Day make a Longest Daily Streak of 1'
);

reset role;

insert into public.lessons (learner_id, learning_language_id, source, status, created_at, completed_at)
values
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'e1000000-0000-0000-0000-000000000001', 'vocabulary', 'completed', '2026-11-02T10:00:00Z', '2026-11-02T10:00:00Z'),
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'e1000000-0000-0000-0000-000000000001', 'vocabulary', 'completed', '2026-11-03T10:00:00Z', '2026-11-03T10:00:00Z');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select is(
  (select jsonb_agg(tier->'tier') from jsonb_array_elements(public.learner_achievements()->1->'tiers') as tier where tier->>'earned_at' is not null),
  '[1, 10]'::jsonb,
  'the 10th completed Lesson earns the 10 tier'
);

select ok(
  (public.learner_achievements()->2->'tiers'->0->>'earned_at') is not null
    and (public.learner_achievements()->2->>'progress')::integer = 3
    and (public.learner_achievements()->2->>'next_tier')::integer = 7,
  'a third consecutive Active Day earns the 3-day tier and aims for 7'
);

reset role;

insert into public.lessons (learner_id, learning_language_id, source, status, created_at, completed_at)
values ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'e1000000-0000-0000-0000-000000000001', 'vocabulary', 'completed', '2026-11-10T10:00:00Z', '2026-11-10T10:00:00Z');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select ok(
  (public.learner_achievements()->2->>'progress')::integer = 3
    and (select jsonb_agg(tier->'tier') from jsonb_array_elements(public.learner_achievements()->2->'tiers') as tier where tier->>'earned_at' is not null) = '[3]'::jsonb,
  'a broken Daily Streak keeps the Longest Daily Streak and its earned tier'
);

reset role;

insert into public.lessons (learner_id, learning_language_id, source, status, created_at, completed_at)
select 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'e1000000-0000-0000-0000-000000000001', 'dynamic', 'completed', day, day
from generate_series('2026-11-04T10:00:00Z'::timestamptz, '2026-11-09T10:00:00Z'::timestamptz, interval '1 day') as day;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select ok(
  (public.learner_achievements()->2->>'progress')::integer = 10
    and (public.learner_achievements()->2->>'next_tier')::integer = 14
    and (select jsonb_agg(tier->'tier') from jsonb_array_elements(public.learner_achievements()->2->'tiers') as tier where tier->>'earned_at' is not null) = '[3, 7]'::jsonb,
  'filling the gap joins the runs into a 10-day Longest Daily Streak that earns the 7-day tier'
);

reset role;

alter table public.lessons disable trigger award_completed_lessons_achievements;
alter table public.active_days disable trigger award_longest_daily_streak_achievements;

insert into public.learner_timezones (learner_id, timezone)
values ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'America/New_York');

insert into public.lessons (learner_id, learning_language_id, source, status, created_at, completed_at)
values
  ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'e1000000-0000-0000-0000-000000000002', 'vocabulary', 'completed', '2026-10-01T14:00:00Z', '2026-10-01T14:00:00Z'),
  ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'e1000000-0000-0000-0000-000000000002', 'vocabulary', 'completed', '2026-10-02T14:00:00Z', '2026-10-02T14:00:00Z'),
  ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'e1000000-0000-0000-0000-000000000002', 'vocabulary', 'completed', '2026-10-04T14:00:00Z', '2026-10-04T14:00:00Z'),
  ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'e1000000-0000-0000-0000-000000000002', 'vocabulary', 'completed', '2026-10-05T14:00:00Z', '2026-10-05T14:00:00Z'),
  ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'e1000000-0000-0000-0000-000000000002', 'dynamic', 'completed', '2026-10-07T02:00:00Z', '2026-10-07T02:00:00Z');

insert into public.lessons (learner_id, learning_language_id, source, status, created_at, completed_at)
select 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'e1000000-0000-0000-0000-000000000002', 'dynamic', 'completed', '2026-10-07T03:00:00Z', '2026-10-07T03:00:00Z'::timestamptz + n * interval '1 minute'
from generate_series(1, 5) as n;

insert into public.lessons (learner_id, learning_language_id, source, status, created_at)
values ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'e1000000-0000-0000-0000-000000000002', 'vocabulary', 'active', '2026-10-08T14:00:00Z');

alter table public.lessons enable trigger award_completed_lessons_achievements;
alter table public.active_days enable trigger award_longest_daily_streak_achievements;

select is(
  (select count(*)::integer from public.achievements where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3'),
  0,
  'a Learner who reached Lesson tiers before launch holds no Achievement until the backfill'
);

select public.backfill_lesson_achievements();
select public.backfill_lesson_achievements();

select results_eq(
  $$select family, tier, earned_at from public.achievements where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3' order by family, tier$$,
  $$values
    ('completed_lessons'::text, 1, '2026-10-01T14:00:00Z'::timestamptz),
    ('completed_lessons'::text, 10, '2026-10-07T03:05:00Z'::timestamptz),
    ('longest_daily_streak'::text, 3, '2026-10-07T02:00:00Z'::timestamptz)$$,
  'the backfill awards Lesson tiers once, dated by the threshold-th completion and the first Lesson of the threshold-th consecutive Active Day'
);

select is(
  (select count(*)::integer from public.achievements where learner_id = 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1'),
  4,
  'the backfill adds nothing to tiers already awarded'
);

select * from finish();
rollback;
