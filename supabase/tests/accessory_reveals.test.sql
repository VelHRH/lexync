begin;

select plan(10);

insert into auth.users (id, email)
values
  ('f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', 'reveal@example.test'),
  ('a7a7a7a7-a7a7-a7a7-a7a7-a7a7a7a7a7a7', 'other-reveal@example.test');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', true);

select is(
  public.unrevealed_accessories(),
  '[]'::jsonb,
  'the starter knitted scarf is never revealed'
);

reset role;
insert into public.achievements (learner_id, family, tier, earned_at)
values
  ('f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', 'own_words', 10, now() - interval '1 day'),
  ('f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', 'longest_daily_streak', 3, now() - interval '2 days'),
  ('f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', 'completed_lessons', 1, now());
set local role authenticated;

select is(
  public.unrevealed_accessories(),
  '[
    {"id": "bow_tie", "slot": "neck", "family": "longest_daily_streak", "tier": 3, "retroactive": true},
    {"id": "round_glasses", "slot": "eyes", "family": "own_words", "tier": 10, "retroactive": true},
    {"id": "toothbrush_moustache", "slot": "face", "family": "completed_lessons", "tier": 1, "retroactive": false}
  ]'::jsonb,
  'owned Accessories wait to be revealed, retroactive when earned before reveals were tracked'
);

select is(
  public.mark_accessories_revealed(array['toothbrush_moustache']),
  '[
    {"id": "bow_tie", "slot": "neck", "family": "longest_daily_streak", "tier": 3, "retroactive": true},
    {"id": "round_glasses", "slot": "eyes", "family": "own_words", "tier": 10, "retroactive": true}
  ]'::jsonb,
  'marking an Accessory revealed returns the ones still waiting'
);

select is(
  (select count(*)::integer from jsonb_array_elements(public.unrevealed_accessories()) as accessory where accessory->>'id' = 'toothbrush_moustache'),
  0,
  'a revealed Accessory never reappears'
);

select lives_ok(
  $$select public.mark_accessories_revealed(array['bow_tie', 'round_glasses', 'bow_tie'])$$,
  'several Accessories, even repeated, can be marked revealed at once'
);

select lives_ok(
  $$select public.mark_accessories_revealed(array['tie', 'knitted_scarf', 'jetpack'])$$,
  'marking unowned, starter or unknown Accessories is ignored'
);

select is(
  public.unrevealed_accessories(),
  '[]'::jsonb,
  'nothing waits once every owned Accessory is revealed'
);

reset role;
insert into public.achievements (learner_id, family, tier)
values ('f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', 'longest_daily_streak', 7);
set local role authenticated;

select is(
  public.unrevealed_accessories(),
  '[{"id": "tie", "slot": "neck", "family": "longest_daily_streak", "tier": 7, "retroactive": false}]'::jsonb,
  'an Accessory marked before it was owned is still revealed once earned'
);

reset role;
insert into public.achievements (learner_id, family, tier)
values ('a7a7a7a7-a7a7-a7a7-a7a7-a7a7a7a7a7a7', 'completed_lessons', 1);
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a7a7a7a7-a7a7-a7a7-a7a7-a7a7a7a7a7a7', true);

select is(
  public.unrevealed_accessories(),
  '[{"id": "toothbrush_moustache", "slot": "face", "family": "completed_lessons", "tier": 1, "retroactive": false}]'::jsonb,
  'another Learner''s reveals do not hide this Learner''s Accessories'
);

select set_config('request.jwt.claim.sub', '', true);

select throws_ok(
  $$select public.unrevealed_accessories()$$,
  'P0001',
  'Authentication is required.',
  'reading Accessory reveals requires a signed-in Learner'
);

select * from finish();

rollback;
