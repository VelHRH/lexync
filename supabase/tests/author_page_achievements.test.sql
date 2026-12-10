begin;

select plan(5);

insert into auth.users (id, email)
values
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'author@example.test'),
  ('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', 'reader@example.test');

set local role authenticated;

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);
select public.create_learning_language('eu');
select public.set_username('Reader');

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);
select public.create_learning_language('eu');
select public.set_username('Fox_Author');

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select is(
  public.author_page('Fox_Author')->'achievements',
  '[]'::jsonb,
  'an author without Library Achievements shows none'
);

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

create temporary table author_library on commit drop as
select (public.create_library((select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'eu'), 'Travel', 'en')->>'id')::uuid as id;
grant select on author_library to authenticated;

select public.capture_learning_language_entry(
  (select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'eu'),
  'en', 'hitz' || n, 'word ' || n, null, null, false, null, (select id from author_library)
)
from generate_series(1, 10) as n;

select public.publish_library((select id from author_library));

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);
select public.add_published_library((select id from author_library));

reset role;
insert into public.achievements (learner_id, family, tier)
values
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'completed_lessons', 1),
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'longest_daily_streak', 3);
set local role authenticated;
select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select is(
  (select jsonb_agg(jsonb_build_object('family', family->'family', 'tiers', (select jsonb_agg(tier->'tier') from jsonb_array_elements(family->'tiers') as tier)))
   from jsonb_array_elements(public.author_page('Fox_Author')->'achievements') as family),
  '[{"family": "published_libraries", "tiers": [1]}, {"family": "library_adds", "tiers": [1]}]'::jsonb,
  'the author page shows only earned Library Achievements, never Own words, Completed Lessons or Daily Streak'
);

select ok(
  (select bool_and((tier->>'earned_at') is not null) from jsonb_array_elements(public.author_page('Fox_Author')->'achievements') as family, jsonb_array_elements(family->'tiers') as tier),
  'each shown tier carries when it was earned'
);

select ok(
  (select bool_and(jsonb_typeof(family) = 'object' and family ?& array['family', 'tiers'] and not family ?| array['progress', 'next_tier'])
   from jsonb_array_elements(public.author_page('Fox_Author')->'achievements') as family),
  'the author page never exposes progress toward the next tier'
);

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);
select public.unpublish_library((select id from author_library));
select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select is(
  jsonb_array_length(public.author_page('Fox_Author')->'achievements'),
  2,
  'unpublishing keeps the Library Achievements on the author page'
);

select * from finish();

rollback;
