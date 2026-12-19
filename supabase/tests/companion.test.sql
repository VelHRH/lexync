begin;

select plan(21);

insert into auth.users (id, email)
values
  ('d4d4d4d4-d4d4-d4d4-d4d4-d4d4d4d4d4d4', 'companion@example.test'),
  ('e5e5e5e5-e5e5-e5e5-e5e5-e5e5e5e5e5e5', 'veteran@example.test');

delete from public.companions where learner_id = 'e5e5e5e5-e5e5-e5e5-e5e5-e5e5e5e5e5e5';
insert into public.achievements (learner_id, family, tier)
values ('e5e5e5e5-e5e5-e5e5-e5e5-e5e5e5e5e5e5', 'own_words', 10);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'd4d4d4d4-d4d4-d4d4-d4d4-d4d4d4d4d4d4', true);

select is(
  public.learner_companion()->'name',
  'null'::jsonb,
  'a new Learner''s Companion has no name'
);

select is(
  public.learner_companion()->'equipped',
  '{"neck": "knitted_scarf"}'::jsonb,
  'a new Learner''s Companion wears the starter knitted scarf'
);

select is(
  (select jsonb_agg(accessory->>'id' order by ordinality) from jsonb_array_elements(public.learner_companion()->'accessories') with ordinality as listed(accessory, ordinality) where accessory->>'slot' = 'eyes'),
  '["round_glasses", "half_moon_glasses", "sunglasses", "monocle"]'::jsonb,
  'the eyes Accessories follow the Own words tiers in order'
);

select is(
  (select accessory - 'equipped' from jsonb_array_elements(public.learner_companion()->'accessories') as accessory where accessory->>'id' = 'knitted_scarf'),
  '{"id": "knitted_scarf", "slot": "neck", "family": null, "tier": null, "owned": true}'::jsonb,
  'the starter knitted scarf is owned from sign-up and comes from no Achievement'
);

select is(
  (select accessory from jsonb_array_elements(public.learner_companion()->'accessories') as accessory where accessory->>'id' = 'round_glasses'),
  '{"id": "round_glasses", "slot": "eyes", "family": "own_words", "tier": 10, "owned": false, "equipped": false}'::jsonb,
  'round glasses are locked behind the Own words 10 tier'
);

select is(
  (select count(*)::integer from jsonb_array_elements(public.learner_companion()->'accessories') as accessory where (accessory->>'owned')::boolean),
  1,
  'a new Learner owns only the starter'
);

select throws_ok(
  $$select public.equip_accessory('round_glasses')$$,
  'P0001',
  'This Accessory is not owned yet.',
  'equipping an unowned Accessory is refused'
);

select throws_ok(
  $$select public.equip_accessory('jetpack')$$,
  'P0001',
  'This Accessory does not exist.',
  'equipping an unknown Accessory is refused'
);

reset role;
insert into public.achievements (learner_id, family, tier)
values
  ('d4d4d4d4-d4d4-d4d4-d4d4-d4d4d4d4d4d4', 'own_words', 10),
  ('d4d4d4d4-d4d4-d4d4-d4d4-d4d4d4d4d4d4', 'own_words', 100);
set local role authenticated;

select is(
  (select jsonb_agg(accessory->>'id' order by ordinality) from jsonb_array_elements(public.learner_companion()->'accessories') with ordinality as listed(accessory, ordinality) where (accessory->>'owned')::boolean and accessory->>'slot' = 'eyes'),
  '["round_glasses", "half_moon_glasses"]'::jsonb,
  'earned Own words tiers make the matching eyes Accessories owned'
);

select is(
  public.equip_accessory('round_glasses')->'equipped',
  '{"eyes": "round_glasses", "neck": "knitted_scarf"}'::jsonb,
  'an owned Accessory can be put on'
);

select is(
  public.equip_accessory('half_moon_glasses')->'equipped',
  '{"eyes": "half_moon_glasses", "neck": "knitted_scarf"}'::jsonb,
  'putting on another Accessory of the same slot replaces the first'
);

select is(
  (select count(*)::integer from jsonb_array_elements(public.learner_companion()->'accessories') as accessory where (accessory->>'equipped')::boolean and accessory->>'slot' = 'eyes'),
  1,
  'each slot holds at most one Accessory'
);

select is(
  public.unequip_accessory('neck')->'equipped',
  '{"eyes": "half_moon_glasses"}'::jsonb,
  'an Accessory can be taken off, including the starter'
);

select is(
  public.equip_accessory('knitted_scarf')->'equipped',
  '{"eyes": "half_moon_glasses", "neck": "knitted_scarf"}'::jsonb,
  'the starter can be put back on'
);

select throws_ok(
  $$select public.unequip_accessory('tail')$$,
  'P0001',
  'This Accessory slot does not exist.',
  'taking off an unknown slot is refused'
);

select is(
  public.set_companion_name('  Ember  ')->'name',
  '"Ember"'::jsonb,
  'the Companion can be named, trimmed'
);

select is(
  public.set_companion_name('')->'name',
  'null'::jsonb,
  'clearing the name leaves the Companion unnamed'
);

select throws_ok(
  $$select public.set_companion_name(repeat('x', 41))$$,
  'P0001',
  'A Companion name can be at most 40 characters.',
  'an overly long name is refused'
);

select set_config('request.jwt.claim.sub', 'e5e5e5e5-e5e5-e5e5-e5e5-e5e5e5e5e5e5', true);

select is(
  public.learner_companion()->'equipped',
  '{"neck": "knitted_scarf"}'::jsonb,
  'a Learner from before Companions receives one wearing the starter scarf'
);

select is(
  (select jsonb_agg(accessory->>'id' order by ordinality) from jsonb_array_elements(public.learner_companion()->'accessories') with ordinality as listed(accessory, ordinality) where (accessory->>'owned')::boolean),
  '["knitted_scarf", "round_glasses"]'::jsonb,
  'a Learner from before Companions owns every Accessory their past Achievements earned'
);

select set_config('request.jwt.claim.sub', '', true);

select throws_ok(
  $$select public.learner_companion()$$,
  'P0001',
  'Authentication is required.',
  'reading a Companion requires a signed-in Learner'
);

select * from finish();

rollback;
