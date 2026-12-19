begin;

select plan(9);

insert into auth.users (id) values
  ('32300000-0000-0000-0000-000000000001'),
  ('32300000-0000-0000-0000-000000000002');

insert into public.theme_access (learner_id)
values ('32300000-0000-0000-0000-000000000001');

insert into public.learner_timezones (learner_id, timezone)
values ('32300000-0000-0000-0000-000000000001', 'Pacific/Auckland');

set local role authenticated;
select set_config('request.jwt.claim.sub', '32300000-0000-0000-0000-000000000001', true);
select set_config('app.theme_daily_generation_limit', '2', true);

select is(
  (public.claim_theme_generation() -> 'claimed'),
  'true'::jsonb,
  'a Learner under the daily limit claims a Theme generation'
);

select is(
  (public.claim_theme_generation() -> 'claimed'),
  'true'::jsonb,
  'a Learner claims Theme generations up to the daily limit'
);

select is(
  (public.claim_theme_generation() -> 'claimed'),
  'false'::jsonb,
  'a Learner over the daily limit is refused a Theme generation'
);

select is(
  (public.claim_theme_generation() ->> 'newWordsReturnAt')::timestamptz,
  ((now() at time zone 'Pacific/Auckland')::date + 1)::timestamp at time zone 'Pacific/Auckland',
  'new words return at the next midnight in the Learner Timezone'
);

select is(
  (select count(*) from public.theme_generations),
  2::bigint,
  'refused claims are not counted'
);

select set_config('app.theme_daily_generation_limit', '3', true);

select is(
  (public.claim_theme_generation() -> 'claimed'),
  'true'::jsonb,
  'the daily limit is read from configuration'
);

reset role;
update public.theme_generations
set generated_at = generated_at - interval '1 day'
where learner_id = '32300000-0000-0000-0000-000000000001';
set local role authenticated;

select is(
  (public.claim_theme_generation() -> 'claimed'),
  'true'::jsonb,
  'generations from an earlier day do not count toward today'
);

select throws_ok(
  $$ insert into public.theme_generations (learner_id) values ('32300000-0000-0000-0000-000000000001') $$,
  '42501',
  null,
  'a Learner cannot record Theme generations directly'
);

select set_config('request.jwt.claim.sub', '32300000-0000-0000-0000-000000000002', true);

select throws_ok(
  $$ select public.claim_theme_generation() $$,
  'Themes are a paid feature. Theme Access is required.',
  'a Learner without Theme Access cannot claim a Theme generation'
);

select * from finish();
rollback;
