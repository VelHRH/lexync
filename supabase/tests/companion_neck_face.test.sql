begin;

select plan(7);

insert into auth.users (id, email)
values ('f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', 'dapper@example.test');

insert into public.learning_languages (id, learner_id, language_tag)
values ('e3000000-0000-0000-0000-000000000001', 'f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', 'it');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', true);

select is(
  (select jsonb_agg(accessory->>'id' order by ordinality) from jsonb_array_elements(public.learner_companion()->'accessories') with ordinality as listed(accessory, ordinality) where accessory->>'slot' = 'neck'),
  '["knitted_scarf", "bow_tie", "tie", "bandana", "striped_scarf", "jabot", "bolo_tie", "silver_medal", "gold_medal"]'::jsonb,
  'the neck Accessories start with the starter scarf, then follow the Longest Daily Streak tiers'
);

select is(
  (select jsonb_agg(accessory->>'id' order by ordinality) from jsonb_array_elements(public.learner_companion()->'accessories') with ordinality as listed(accessory, ordinality) where accessory->>'slot' = 'face'),
  '["toothbrush_moustache", "horseshoe_moustache", "curled_moustache", "sideburns"]'::jsonb,
  'the face Accessories follow the Completed Lessons tiers'
);

select is(
  (select jsonb_agg(accessory->>'id' order by ordinality) from jsonb_array_elements(public.learner_companion()->'accessories') with ordinality as listed(accessory, ordinality) where accessory->>'slot' in ('neck', 'face') and (accessory->>'owned')::boolean),
  '["knitted_scarf"]'::jsonb,
  'a Learner without completed Lessons owns only the starter scarf on the neck and nothing on the face'
);

reset role;

insert into public.lessons (learner_id, learning_language_id, source, status, created_at, completed_at)
values ('f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', 'e3000000-0000-0000-0000-000000000001', 'vocabulary', 'completed', '2026-11-01T10:00:00Z', '2026-11-01T10:00:00Z');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', true);

select is(
  (select jsonb_agg(accessory->>'id' order by ordinality) from jsonb_array_elements(public.learner_companion()->'accessories') with ordinality as listed(accessory, ordinality) where accessory->>'slot' in ('neck', 'face') and (accessory->>'owned')::boolean),
  '["knitted_scarf", "toothbrush_moustache"]'::jsonb,
  'the first completed Lesson makes the toothbrush moustache owned and no streak Accessory'
);

reset role;

insert into public.lessons (learner_id, learning_language_id, source, status, created_at, completed_at)
values
  ('f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', 'e3000000-0000-0000-0000-000000000001', 'vocabulary', 'completed', '2026-11-02T10:00:00Z', '2026-11-02T10:00:00Z'),
  ('f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', 'e3000000-0000-0000-0000-000000000001', 'vocabulary', 'completed', '2026-11-03T10:00:00Z', '2026-11-03T10:00:00Z');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', true);

select is(
  (select jsonb_agg(accessory->>'id' order by ordinality) from jsonb_array_elements(public.learner_companion()->'accessories') with ordinality as listed(accessory, ordinality) where accessory->>'slot' in ('neck', 'face') and (accessory->>'owned')::boolean),
  '["knitted_scarf", "bow_tie", "toothbrush_moustache"]'::jsonb,
  'a 3-day Longest Daily Streak makes the bow tie owned, and 3 completed Lessons earn no second moustache'
);

select is(
  public.equip_accessory('bow_tie')->'equipped',
  '{"neck": "bow_tie"}'::jsonb,
  'an earned bow tie replaces the scarf on the neck slot'
);

select is(
  public.equip_accessory('toothbrush_moustache')->'equipped',
  '{"face": "toothbrush_moustache", "neck": "bow_tie"}'::jsonb,
  'an earned moustache is worn on the face slot alongside the bow tie'
);

select * from finish();

rollback;
