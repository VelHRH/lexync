begin;

select plan(6);

insert into auth.users (id)
values ('12400000-0000-0000-0000-000000000001');

insert into public.learning_languages (id, learner_id, language_tag)
values ('12400000-0000-0000-0000-000000000011', '12400000-0000-0000-0000-000000000001', 'lt');

insert into public.theme_access (learner_id) values ('12400000-0000-0000-0000-000000000001');

insert into public.lessons (id, learner_id, learning_language_id, source, status, total_count, correct_count, completed_at)
values ('12400000-0000-0000-0000-000000000021', '12400000-0000-0000-0000-000000000001', '12400000-0000-0000-0000-000000000011', 'dynamic', 'completed', 2, 1, now());

insert into public.lesson_questions (lesson_id, learner_id, ordinal, prompt, question_type, direction, answer_language_tag, choices, correct_answer, selected_answer, is_correct, answered_at)
values
  ('12400000-0000-0000-0000-000000000021', '12400000-0000-0000-0000-000000000001', 1, 'muzika', 'translation', 'recognition', 'en', array['music', 'song'], 'music', 'music', true, now()),
  ('12400000-0000-0000-0000-000000000021', '12400000-0000-0000-0000-000000000001', 2, 'daina', 'translation', 'recognition', 'en', array['music', 'song'], 'song', 'music', false, now());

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
select set_config('request.jwt.claim.sub', '12400000-0000-0000-0000-000000000001', true);

select throws_ok(
  $$select public.create_dynamic_lesson('12400000-0000-0000-0000-000000000011'::uuid, pg_temp.web_questions())$$,
  'P0001',
  'Dynamic Lessons are no longer created.',
  'creating a Dynamic Lesson is refused even with Theme Access'
);
select is(
  (select count(*) from public.lessons where learning_language_id = '12400000-0000-0000-0000-000000000011' and status = 'active'),
  0::bigint,
  'the refused Dynamic Lesson leaves no Lesson behind'
);

select is(
  (public.lesson_by_id('12400000-0000-0000-0000-000000000021'::uuid))->>'source',
  'dynamic',
  'a previously completed Dynamic Lesson still opens'
);
select is(
  (public.lesson_by_id('12400000-0000-0000-0000-000000000021'::uuid))->>'status',
  'completed',
  'a previously completed Dynamic Lesson opens as completed'
);
select public.submit_lesson_answer('12400000-0000-0000-0000-000000000021'::uuid, (select id from public.lesson_questions where lesson_id = '12400000-0000-0000-0000-000000000021' and ordinal = 2), 'song');
select is(
  (select selected_answer from public.lesson_questions where lesson_id = '12400000-0000-0000-0000-000000000021' and ordinal = 2),
  'music',
  'a previously completed Dynamic Lesson keeps its answers'
);
select ok(
  exists (
    select 1
    from jsonb_array_elements(public.lesson_history('12400000-0000-0000-0000-000000000011'::uuid)->'lessons') as lessons(value)
    where value->>'id' = '12400000-0000-0000-0000-000000000021'
  ),
  'a previously completed Dynamic Lesson stays in Lesson History'
);

select * from finish();
rollback;
