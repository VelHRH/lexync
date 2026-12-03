begin;

select plan(14);

insert into auth.users (id, email)
values
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'author@example.test'),
  ('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', 'reader@example.test'),
  ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'second-reader@example.test');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select public.create_learning_language('eu');

create temporary table author_ids on commit drop as
select
  (select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'eu') as language_id,
  null::uuid as travel_id,
  null::uuid as drafts_id;
grant select, update on author_ids to authenticated;

update author_ids set travel_id = (public.create_library((select language_id from author_ids), 'Travel', 'en')->>'id')::uuid;
update author_ids set drafts_id = (public.create_library((select language_id from author_ids), 'Drafts', 'en')->>'id')::uuid;

select public.capture_learning_language_entry((select language_id from author_ids), 'en', lib.prefix || n, 'word ' || n, null, null, false, null, lib.id)
from generate_series(1, 10) as n
cross join (values ((select travel_id from author_ids), 'viaje'), ((select drafts_id from author_ids), 'borrador')) as lib(id, prefix);

select public.publish_library((select travel_id from author_ids));

select throws_ok(
  format($$select public.report_library(%L, 'Spam')$$, (select travel_id from author_ids)),
  'You cannot report your own Library.',
  'an author cannot report their own Library'
);

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

create temporary table copy_ids on commit drop as
select (public.add_published_library((select travel_id from author_ids))->>'id')::uuid as id;
grant select on copy_ids to authenticated;

select is(
  (public.preview_published_library((select travel_id from author_ids))->'library'->>'reported')::boolean,
  false,
  'a Library the Learner has not reported shows as unreported'
);

select throws_ok(
  format($$select public.report_library(%L, '   ')$$, (select travel_id from author_ids)),
  'Give a reason for the report.',
  'a report needs a reason'
);

select throws_ok(
  format($$select public.report_library(%L, %L)$$, (select travel_id from author_ids), repeat('x', 1001)),
  'A report reason uses at most 1000 characters.',
  'a report reason has a length limit'
);

select throws_ok(
  format($$select public.report_library(%L, 'Spam')$$, (select drafts_id from author_ids)),
  'Library is unavailable.',
  'a private Library cannot be reported'
);

select lives_ok(
  format($$select public.report_library(%L, '  Offensive translations  ')$$, (select travel_id from author_ids)),
  'a Learner reports a Published Library with a reason'
);

select is(
  (public.preview_published_library((select travel_id from author_ids))->'library'->>'reported')::boolean,
  true,
  'a reported Library shows as reported to its reporter'
);

select throws_ok(
  format($$select public.report_library(%L, 'Again')$$, (select travel_id from author_ids)),
  'You already reported this Library.',
  'a Learner reports a Library only once'
);

select throws_ok(
  $$select * from public.library_reports$$,
  '42501',
  null,
  'Learners cannot read reports directly'
);

select set_config('request.jwt.claim.sub', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', true);

select lives_ok(
  format($$select public.report_library(%L, 'Wrong answers')$$, (select travel_id from author_ids)),
  'another Learner reports the same Library'
);

reset role;

select results_eq(
  format($$select reporter_id, reason from public.library_reports where library_id = %L order by reporter_id$$, (select travel_id from author_ids)),
  $$values ('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2'::uuid, 'Offensive translations'), ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3'::uuid, 'Wrong answers')$$,
  'reports are stored with their trimmed reason'
);

update public.libraries set hidden = true where id = (select travel_id from author_ids);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', true);

select throws_ok(
  format($$select public.report_library(%L, 'Spam')$$, (select travel_id from author_ids)),
  'Library is unavailable.',
  'a hidden Library cannot be reported'
);

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select is(
  (select count(*) from public.learning_vocabulary_entries where library_id = (select id from copy_ids)),
  10::bigint,
  'an existing Library Copy keeps its Vocabulary Entries after the source is hidden'
);

select ok(
  exists (select 1 from public.libraries where id = (select id from copy_ids)),
  'an existing Library Copy survives its source being hidden'
);

select * from finish();
rollback;
