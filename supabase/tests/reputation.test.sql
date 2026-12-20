begin;

select plan(24);

insert into auth.users (id, email)
values
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'author@example.test'),
  ('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', 'reader@example.test'),
  ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'second-reader@example.test');

set local role authenticated;

select set_config('request.jwt.claim.sub', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', true);
select public.create_learning_language('eu');
select public.set_username('Second_Reader');

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);
select public.create_learning_language('eu');
select public.set_username('Owl_Reader');

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);
select public.create_learning_language('eu');
select public.set_username('Fox_Author');

create temporary table author_ids on commit drop as
select
  (select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'eu') as language_id,
  null::uuid as travel_id,
  null::uuid as work_id,
  null::uuid as hidden_id,
  null::uuid as drafts_id;
grant select, update on author_ids to authenticated;

update author_ids set travel_id = (public.create_library((select language_id from author_ids), 'Travel', 'en')->>'id')::uuid;
update author_ids set work_id = (public.create_library((select language_id from author_ids), 'Work', 'en')->>'id')::uuid;
update author_ids set hidden_id = (public.create_library((select language_id from author_ids), 'Hidden', 'en')->>'id')::uuid;
update author_ids set drafts_id = (public.create_library((select language_id from author_ids), 'Drafts', 'en')->>'id')::uuid;

select is(
  public.learner_reputation(),
  '{"reputation": 0, "rank": "Newcomer", "next_rank": "Collector", "next_rank_at": 50}'::jsonb,
  'a new Learner starts at 0 Reputation as a Newcomer'
);

select public.capture_learning_language_entry((select language_id from author_ids), 'en', 'viaje' || n, 'trip ' || n, null, null, false, null, (select travel_id from author_ids))
from generate_series(1, 9) as n;

select is((public.learner_reputation()->>'reputation')::integer, 0, 'a Library with 9 entries awards nothing');

select public.capture_learning_language_entry((select language_id from author_ids), 'en', 'viaje10', 'trip 10', null, null, false, null, (select travel_id from author_ids));

select is((public.learner_reputation()->>'reputation')::integer, 5, 'a Library reaching 10 entries awards 5 Reputation');

select public.capture_learning_language_entry((select language_id from author_ids), 'en', 'viaje11', 'trip 11', null, null, false, null, (select travel_id from author_ids));

select is((public.learner_reputation()->>'reputation')::integer, 5, 'the 10-entry award is recorded once per Library');

select public.capture_learning_language_entry((select language_id from author_ids), 'en', lib.prefix || n, 'word ' || n, null, null, false, null, lib.id)
from generate_series(1, 10) as n
cross join (values ((select work_id from author_ids), 'trabajo'), ((select hidden_id from author_ids), 'oculto'), ((select drafts_id from author_ids), 'borrador')) as lib(id, prefix);

select is((public.learner_reputation()->>'reputation')::integer, 20, 'private Libraries reaching 10 entries award Reputation too');

select public.delete_vocabulary_entry(id)
from public.vocabulary_entries
where library_id = (select travel_id from author_ids)
  and expression in ('viaje1', 'viaje2', 'viaje3');

select public.capture_learning_language_entry((select language_id from author_ids), 'en', 'viaje' || n, 'trip ' || n, null, null, false, null, (select travel_id from author_ids))
from generate_series(1, 3) as n;

select is((public.learner_reputation()->>'reputation')::integer, 20, 'dropping below and returning to 10 entries neither revokes nor repeats the award');

select public.publish_library((select travel_id from author_ids));
select public.publish_library((select work_id from author_ids));
select public.publish_library((select hidden_id from author_ids));

reset role;
update public.libraries set hidden = true where id = (select hidden_id from author_ids);
set local role authenticated;

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

create temporary table reader_copy on commit drop as
select (public.add_published_library((select travel_id from author_ids))->>'id')::uuid as id;
grant select on reader_copy to authenticated;

select is(
  (select (card->>'entry_count')::integer from jsonb_array_elements(public.library_overview((select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'eu'))) as card where (card->>'id')::uuid = (select id from reader_copy)),
  11,
  'the Library Copy holds more than 10 entries'
);

select is((public.learner_reputation()->>'reputation')::integer, 0, 'a Library Copy never awards Reputation to the adder');

select public.capture_learning_language_entry(
  (select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'eu'),
  'en', 'extra', 'extra', null, null, false, null, (select id from reader_copy)
);

select is((public.learner_reputation()->>'reputation')::integer, 0, 'growing a Library Copy never awards Reputation');

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select is((public.learner_reputation()->>'reputation')::integer, 30, 'an add by another Learner awards the author 10 Reputation');

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);
select public.add_published_library((select work_id from author_ids));

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select is((public.learner_reputation()->>'reputation')::integer, 30, 'a Learner adding a second Library of the same author awards nothing more');

select throws_ok(
  format('select public.add_published_library(%L)', (select work_id from author_ids)),
  'You cannot add your own Library.',
  'self-adds are refused'
);

select is((public.learner_reputation()->>'reputation')::integer, 30, 'a refused self-add awards nothing');

select set_config('request.jwt.claim.sub', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', true);
select public.add_published_library((select travel_id from author_ids));

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select is((public.learner_reputation()->>'reputation')::integer, 40, 'every distinct adding Learner awards the author 10 Reputation');

reset role;
delete from public.libraries where id = (select id from reader_copy);
set local role authenticated;

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select is((public.learner_reputation()->>'reputation')::integer, 40, 'removing a Library Copy keeps the author''s Reputation');

select public.unpublish_library((select work_id from author_ids));

select is((public.learner_reputation()->>'reputation')::integer, 40, 'unpublishing keeps earned Reputation');

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select is(
  public.author_page('fox_author') - 'libraries' - 'achievements' - 'companion',
  '{"username": "Fox_Author", "reputation": 40, "rank": "Newcomer"}'::jsonb,
  'the author page finds the author by Username regardless of case and shows Reputation and Rank'
);

select is(
  (select jsonb_agg(card->>'name' order by card->>'name') from jsonb_array_elements(public.author_page('Fox_Author')->'libraries') as card),
  '["Travel"]'::jsonb,
  'the author page lists only published, non-hidden Libraries'
);

select ok(
  public.author_page('Fox_Author')::text not like '%author@example.test%',
  'the author page never shows the email'
);

select throws_ok(
  'select public.author_page(''nobody_here'')',
  'Author is unavailable.',
  'an unknown Username has no author page'
);

reset role;
delete from public.libraries where id = (select travel_id from author_ids);
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select is((public.learner_reputation()->>'reputation')::integer, 40, 'deleting a Library keeps earned Reputation');

select is(
  (select jsonb_agg(public.reputation_rank(points)) from unnest(array[0, 49, 50, 199, 200, 499, 500, 1499, 1500, 9000]) as points),
  '["Newcomer", "Newcomer", "Collector", "Collector", "Curator", "Curator", "Lexicographer", "Lexicographer", "Luminary", "Luminary"]'::jsonb,
  'Rank follows the thresholds 0, 50, 200, 500 and 1500'
);

reset role;
insert into public.reputation_awards (learner_id, reason, points)
values ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'library_added', 1460);
set local role authenticated;

select is(
  public.learner_reputation(),
  '{"reputation": 1500, "rank": "Luminary", "next_rank": null, "next_rank_at": null}'::jsonb,
  'the top Rank has no next Rank'
);

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select throws_ok(
  'select * from public.reputation_awards',
  '42501',
  null,
  'Learners cannot read the Reputation ledger directly'
);

select * from finish();
rollback;
