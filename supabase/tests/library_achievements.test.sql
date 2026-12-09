begin;

select plan(17);

insert into auth.users (id, email)
select (lpad(n::text, 8, '0') || '-dddd-dddd-dddd-dddddddddddd')::uuid, 'adder' || n || '@example.test'
from generate_series(1, 11) as n;

insert into auth.users (id, email)
values
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'author@example.test'),
  ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'veteran@example.test');

set local role authenticated;

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);
select public.create_learning_language('eu');
select public.set_username('Fox_Author');

create temporary table author_libraries on commit drop as
select n as position, null::uuid as id
from generate_series(1, 11) as n;
grant select, update on author_libraries to authenticated;

update author_libraries
set id = (public.create_library((select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'eu'), 'Library ' || position, 'en')->>'id')::uuid;

select public.capture_learning_language_entry(
  (select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'eu'),
  'en', 'hitz' || author_libraries.position || '_' || n, 'word ' || n, null, null, false, null, author_libraries.id
)
from author_libraries, generate_series(1, 10) as n;

select is(
  public.learner_achievements()->3,
  '{"family": "published_libraries", "progress": 0, "next_tier": 1, "tiers": [{"tier": 1, "earned_at": null}, {"tier": 5, "earned_at": null}, {"tier": 10, "earned_at": null}]}'::jsonb,
  'a Learner without Published Libraries aims for the 1 tier'
);

select public.publish_library((select id from author_libraries where position = 1));

select ok(
  (public.learner_achievements()->3->'tiers'->0->>'earned_at') is not null
    and (public.learner_achievements()->3->>'progress')::integer = 1
    and (public.learner_achievements()->3->>'next_tier')::integer = 5,
  'publishing the first Library earns the 1 tier and aims for 5'
);

select public.publish_library(id) from author_libraries where position between 2 and 4;

select is(
  (select jsonb_agg(tier->'tier') from jsonb_array_elements(public.learner_achievements()->3->'tiers') as tier where tier->>'earned_at' is not null),
  '[1]'::jsonb,
  '4 Published Libraries hold only the 1 tier'
);

reset role;
update public.libraries set hidden = true where id = (select id from author_libraries where position = 1);
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select is(
  (public.learner_achievements()->3->>'progress')::integer,
  4,
  'a hidden Published Library still counts'
);

select public.publish_library((select id from author_libraries where position = 5));

select is(
  (select jsonb_agg(tier->'tier') from jsonb_array_elements(public.learner_achievements()->3->'tiers') as tier where tier->>'earned_at' is not null),
  '[1, 5]'::jsonb,
  'the 5th Published Library earns the 5 tier, hidden Libraries included'
);

select public.unpublish_library((select id from author_libraries where position = 5));
select public.delete_library((select id from author_libraries where position = 4));

select ok(
  (public.learner_achievements()->3->>'progress')::integer = 3
    and (select count(*) from jsonb_array_elements(public.learner_achievements()->3->'tiers') as tier where tier->>'earned_at' is not null) = 2,
  'unpublishing or deleting a Library lowers progress but never removes an earned tier'
);

select public.publish_library((select id from author_libraries where position = 5));
select public.publish_library((select id from author_libraries where position = 6));

select is(
  (select count(*)::integer from jsonb_array_elements(public.learner_achievements()->3->'tiers') as tier where tier->>'earned_at' is not null),
  2,
  'returning to 5 Published Libraries does not award the 5 tier twice'
);

select public.publish_library(id) from author_libraries where position between 7 and 11;

select is(
  (select jsonb_agg(tier->'tier') from jsonb_array_elements(public.learner_achievements()->3->'tiers') as tier where tier->>'earned_at' is not null),
  '[1, 5, 10]'::jsonb,
  'the 10th Published Library earns the 10 tier'
);

select is(
  public.learner_achievements()->4,
  '{"family": "library_adds", "progress": 0, "next_tier": 1, "tiers": [{"tier": 1, "earned_at": null}, {"tier": 10, "earned_at": null}, {"tier": 100, "earned_at": null}]}'::jsonb,
  'an author whose Libraries nobody added aims for the 1 tier'
);

do $$
declare
  adder integer;
begin
  for adder in 1..9 loop
    perform set_config('request.jwt.claim.sub', lpad(adder::text, 8, '0') || '-dddd-dddd-dddd-dddddddddddd', true);
    perform public.create_learning_language('eu');
    perform public.add_published_library((select id from author_libraries where position = 2));
    if adder = 1 then
      perform public.add_published_library((select id from author_libraries where position = 3));
    end if;
  end loop;
end;
$$;

select set_config('request.jwt.claim.sub', '00000001-dddd-dddd-dddd-dddddddddddd', true);

select is(
  (public.learner_achievements()->4->>'progress')::integer,
  0,
  'adding another author''s Library earns the adder no Library adds progress'
);

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select ok(
  (public.learner_achievements()->4->>'progress')::integer = 9
    and (public.learner_achievements()->4->>'next_tier')::integer = 10,
  'Library adds progress counts distinct adding Learners across the author''s Libraries'
);

select is(
  (select jsonb_agg(tier->'tier') from jsonb_array_elements(public.learner_achievements()->4->'tiers') as tier where tier->>'earned_at' is not null),
  '[1]'::jsonb,
  'the first add by another Learner earns the 1 tier'
);

select set_config('request.jwt.claim.sub', '00000010-dddd-dddd-dddd-dddddddddddd', true);
select public.create_learning_language('eu');
select public.add_published_library((select id from author_libraries where position = 3));

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select is(
  (select jsonb_agg(tier->'tier') from jsonb_array_elements(public.learner_achievements()->4->'tiers') as tier where tier->>'earned_at' is not null),
  '[1, 10]'::jsonb,
  'the 10th distinct adding Learner earns the 10 tier'
);

select public.delete_library((select id from author_libraries where position = 2));

select ok(
  (public.learner_achievements()->4->>'progress')::integer = 10
    and (select count(*) from jsonb_array_elements(public.learner_achievements()->4->'tiers') as tier where tier->>'earned_at' is not null) = 2,
  'deleting an added Library keeps the Library adds tiers and the adds already made'
);

reset role;

alter table public.libraries disable trigger award_published_libraries_achievements;
alter table public.library_adds disable trigger award_library_adds_achievements;

insert into public.learning_languages (id, learner_id, language_tag)
values ('c4000000-0000-0000-0000-000000000001', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'eu');

insert into public.libraries (id, learner_id, learning_language_id, name, answer_language_tag, visibility, published_at)
values
  ('c5000000-0000-0000-0000-000000000001', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'c4000000-0000-0000-0000-000000000001', 'Old one', 'en', 'published', '2026-10-03T00:00:00Z'),
  ('c5000000-0000-0000-0000-000000000002', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'c4000000-0000-0000-0000-000000000001', 'Old two', 'en', 'private', '2026-10-01T00:00:00Z');

insert into public.library_adds (learner_id, author_id, source_library_id, created_at)
values
  ('00000011-dddd-dddd-dddd-dddddddddddd', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'c5000000-0000-0000-0000-000000000002', '2026-10-05T00:00:00Z'),
  ('00000011-dddd-dddd-dddd-dddddddddddd', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'c5000000-0000-0000-0000-000000000001', '2026-10-04T00:00:00Z');

alter table public.libraries enable trigger award_published_libraries_achievements;
alter table public.library_adds enable trigger award_library_adds_achievements;

select is(
  (select count(*)::integer from public.achievements where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3'),
  0,
  'an author who reached Library tiers before launch holds no Achievement until the backfill'
);

select public.backfill_library_achievements();
select public.backfill_library_achievements();

select results_eq(
  $$select family, tier, earned_at from public.achievements where learner_id = 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3' order by family$$,
  $$values ('library_adds'::text, 1, '2026-10-04T00:00:00Z'::timestamptz), ('published_libraries'::text, 1, '2026-10-03T00:00:00Z'::timestamptz)$$,
  'the backfill awards Library tiers once, dated by the threshold-th publish and first add'
);

select is(
  (select count(*)::integer from public.achievements where learner_id = 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1' and family in ('published_libraries', 'library_adds')),
  5,
  'the backfill adds nothing to tiers already awarded'
);

select * from finish();
rollback;
