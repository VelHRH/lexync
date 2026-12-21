begin;

select plan(4);

insert into auth.users (id)
values
  ('12300000-0000-0000-0000-000000000001'),
  ('12300000-0000-0000-0000-000000000002');

insert into public.learning_languages (id, learner_id, language_tag)
values
  ('12300000-0000-0000-0000-000000000011', '12300000-0000-0000-0000-000000000001', 'lt'),
  ('12300000-0000-0000-0000-000000000012', '12300000-0000-0000-0000-000000000002', 'lt');

insert into public.theme_access (learner_id) values ('12300000-0000-0000-0000-000000000002');

create function pg_temp.web_questions() returns jsonb language sql as $$
  select jsonb_build_array(
    jsonb_build_object('question_type', 'translation', 'prompt', 'muzika', 'direction', 'recognition', 'answer_language_tag', 'en', 'choices', jsonb_build_array('music', 'song'), 'correct_answer', 'music', 'passages', '[]'::jsonb),
    jsonb_build_object('question_type', 'cloze', 'prompt', 'Jis dainuoja ___.', 'choices', jsonb_build_array('dainą', 'namą'), 'correct_answer', 'dainą', 'passages', '[]'::jsonb)
  );
$$;
grant execute on function pg_temp.web_questions() to authenticated;

set local role authenticated;
select set_config('app.lesson_min_questions', '2', true);
select set_config('app.lesson_max_questions', '2', true);

select set_config('request.jwt.claim.sub', '12300000-0000-0000-0000-000000000001', true);
select throws_ok(
  $$select public.create_dynamic_lesson('12300000-0000-0000-0000-000000000011'::uuid, pg_temp.web_questions())$$,
  'P0001',
  'Lesson questions are invalid.',
  'a Learner without Theme Access cannot create a Dynamic Lesson whose questions cite no passages'
);
select is(
  (select count(*) from public.lessons where learning_language_id = '12300000-0000-0000-0000-000000000011'),
  0::bigint,
  'the refused web Dynamic Lesson leaves no Lesson behind'
);

select set_config('request.jwt.claim.sub', '12300000-0000-0000-0000-000000000002', true);
select is(
  (public.create_dynamic_lesson('12300000-0000-0000-0000-000000000012'::uuid, pg_temp.web_questions()))->>'source',
  'dynamic',
  'a Learner with Theme Access creates a Dynamic Lesson whose questions cite no passages'
);
select is(
  (select count(*) from public.lesson_question_passages where learner_id = '12300000-0000-0000-0000-000000000002'),
  0::bigint,
  'a Dynamic Lesson built from the web records no passage provenance'
);

select * from finish();
rollback;
