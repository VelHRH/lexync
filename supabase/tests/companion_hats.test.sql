begin;

select plan(6);

insert into auth.users (id, email)
values
  ('a7a7a7a7-a7a7-a7a7-a7a7-a7a7a7a7a7a7', 'hat-author@example.test'),
  ('b8b8b8b8-b8b8-b8b8-b8b8-b8b8b8b8b8b8', 'hat-reader@example.test');

set local role authenticated;

select set_config('request.jwt.claim.sub', 'a7a7a7a7-a7a7-a7a7-a7a7-a7a7a7a7a7a7', true);
select public.create_learning_language('eu');
select public.set_username('Hat_Author');

create temporary table hat_library on commit drop as
select (public.create_library((select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'eu'), 'Hats', 'en')->>'id')::uuid as id;
grant select on hat_library to authenticated;

select public.capture_learning_language_entry(
  (select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'eu'),
  'en', 'txapela' || n, 'beret ' || n, null, null, false, null, (select id from hat_library)
)
from generate_series(1, 10) as n;

select is(
  (select jsonb_agg(accessory->>'id' order by ordinality) from jsonb_array_elements(public.learner_companion()->'accessories') with ordinality as listed(accessory, ordinality) where accessory->>'slot' = 'head'),
  '["beret", "knit_beanie", "top_hat", "cap", "mortarboard", "crown"]'::jsonb,
  'the head Accessories follow the Published Libraries tiers, then the Library adds tiers'
);

select is(
  (select count(*)::integer from jsonb_array_elements(public.learner_companion()->'accessories') as accessory where accessory->>'slot' = 'head' and (accessory->>'owned')::boolean),
  0,
  'a Learner without Library Achievements owns no hat'
);

select public.publish_library((select id from hat_library));

select is(
  (select jsonb_agg(accessory->>'id' order by ordinality) from jsonb_array_elements(public.learner_companion()->'accessories') with ordinality as listed(accessory, ordinality) where accessory->>'slot' = 'head' and (accessory->>'owned')::boolean),
  '["beret"]'::jsonb,
  'publishing the first Library makes the beret owned and nothing else'
);

select set_config('request.jwt.claim.sub', 'b8b8b8b8-b8b8-b8b8-b8b8-b8b8b8b8b8b8', true);
select public.create_learning_language('eu');
select public.add_published_library((select id from hat_library));

select is(
  (select count(*)::integer from jsonb_array_elements(public.learner_companion()->'accessories') as accessory where accessory->>'slot' = 'head' and (accessory->>'owned')::boolean),
  0,
  'adding another author''s Library earns the adder no hat'
);

select set_config('request.jwt.claim.sub', 'a7a7a7a7-a7a7-a7a7-a7a7-a7a7a7a7a7a7', true);

select is(
  (select jsonb_agg(accessory->>'id' order by ordinality) from jsonb_array_elements(public.learner_companion()->'accessories') with ordinality as listed(accessory, ordinality) where accessory->>'slot' = 'head' and (accessory->>'owned')::boolean),
  '["beret", "cap"]'::jsonb,
  'the first Library add by another Learner makes the cap owned'
);

select is(
  public.equip_accessory('cap')->'equipped',
  '{"head": "cap", "neck": "knitted_scarf"}'::jsonb,
  'an earned hat can be put on the head slot'
);

select * from finish();

rollback;
