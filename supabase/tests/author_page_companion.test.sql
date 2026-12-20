begin;

select plan(4);

insert into auth.users (id, email)
values
  ('a3a3a3a3-a3a3-a3a3-a3a3-a3a3a3a3a3a3', 'dressed-author@example.test'),
  ('b4b4b4b4-b4b4-b4b4-b4b4-b4b4b4b4b4b4', 'companion-reader@example.test');

set local role authenticated;

select set_config('request.jwt.claim.sub', 'a3a3a3a3-a3a3-a3a3-a3a3-a3a3a3a3a3a3', true);
select public.create_learning_language('eu');
select public.set_username('Dressed_Author');

select set_config('request.jwt.claim.sub', 'b4b4b4b4-b4b4-b4b4-b4b4-b4b4b4b4b4b4', true);
select public.create_learning_language('eu');
select public.set_username('Companion_Reader');

select is(
  public.author_page('Dressed_Author')->'companion',
  '{"name": null, "equipped": {"neck": "knitted_scarf"}}'::jsonb,
  'the author page shows a new author''s unnamed Companion in the starter scarf'
);

reset role;
insert into public.achievements (learner_id, family, tier)
values
  ('a3a3a3a3-a3a3-a3a3-a3a3-a3a3a3a3a3a3', 'own_words', 10),
  ('a3a3a3a3-a3a3-a3a3-a3a3-a3a3a3a3a3a3', 'own_words', 100),
  ('a3a3a3a3-a3a3-a3a3-a3a3-a3a3a3a3a3a3', 'completed_lessons', 1);
set local role authenticated;

select set_config('request.jwt.claim.sub', 'a3a3a3a3-a3a3-a3a3-a3a3-a3a3a3a3a3a3', true);
select public.equip_accessory('round_glasses');
select public.set_companion_name('Ember');

select set_config('request.jwt.claim.sub', 'b4b4b4b4-b4b4-b4b4-b4b4-b4b4b4b4b4b4', true);

select is(
  public.author_page('Dressed_Author')->'companion',
  '{"name": "Ember", "equipped": {"eyes": "round_glasses", "neck": "knitted_scarf"}}'::jsonb,
  'the author page shows the Companion''s name and only the Accessories it wears'
);

select is(
  public.author_page('Dressed_Author')->'achievements',
  '[]'::jsonb,
  'wearing an Accessory never reveals the Achievement behind it'
);

reset role;
delete from public.companions where learner_id = 'a3a3a3a3-a3a3-a3a3-a3a3-a3a3a3a3a3a3';
set local role authenticated;
select set_config('request.jwt.claim.sub', 'b4b4b4b4-b4b4-b4b4-b4b4-b4b4b4b4b4b4', true);

select is(
  public.author_page('Dressed_Author')->'companion',
  '{"name": null, "equipped": {}}'::jsonb,
  'an author without a stored Companion shows a plain fox'
);

select * from finish();

rollback;
