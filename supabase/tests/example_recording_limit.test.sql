begin;

select plan(24);

insert into auth.users (id, created_at)
values ('e3e3e3e3-e3e3-e3e3-e3e3-e3e3e3e3e3e3', now() - interval '45 days');

create function pg_temp.example(p_text text)
returns uuid
language sql
as $$
  select id from public.examples where text = p_text;
$$;

create function pg_temp.clip(p_text text, p_name text)
returns text
language sql
as $$
  select 'e3e3e3e3-e3e3-e3e3-e3e3-e3e3e3e3e3e3/examples/' || pg_temp.example(p_text)::text || '/' || p_name || '.webm';
$$;

create function pg_temp.record(p_text text, p_name text)
returns void
language sql
as $$
  select public.set_example_audio_clip(pg_temp.example(p_text), pg_temp.clip(p_text, p_name), 1500);
$$;

create function pg_temp.refusal_detail(p_text text, p_name text)
returns text
language plpgsql
as $$
declare
  refused_detail text;
begin
  perform pg_temp.record(p_text, p_name);
  return null;
exception when others then
  get stacked diagnostics refused_detail = pg_exception_detail;
  return refused_detail;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e3e3e3e3-e3e3-e3e3-e3e3-e3e3e3e3e3e3', true);

select public.create_learning_language('es');

create temporary table learner on commit drop as
select (select id from public.learning_languages where learner_id = auth.uid()) as language_id;
grant select on learner to authenticated;

select public.capture_learning_language_entry((select language_id from learner), 'en', 'casa', 'house', 'La casa es grande.');
select public.capture_learning_language_entry((select language_id from learner), 'en', 'perro', 'dog', 'El perro corre.');
select public.capture_learning_language_entry((select language_id from learner), 'en', 'gato', 'cat', 'El gato duerme.');
select public.capture_learning_language_entry((select language_id from learner), 'en', 'sol', 'sun', 'El sol brilla.');

select is(
  public.example_recording_allowance(),
  jsonb_build_object('limited', true, 'remaining', 30, 'periodEndsAt', now() + interval '15 days'),
  'by default a Learner without Theme Access has 30 Example recordings in a Recording Period counted from sign-up'
);

select set_config('app.example_recording_limit', '2', true);

select lives_ok($$select pg_temp.record('La casa es grande.', 'first')$$, 'the first Example recording in a period is kept');
select lives_ok($$select pg_temp.record('El perro corre.', 'first')$$, 'the second Example recording in a period is kept');

select is(
  (public.example_recording_allowance() ->> 'remaining')::integer,
  0,
  'each newly recorded Example uses one recording of the allowance'
);

select lives_ok($$select pg_temp.record('La casa es grande.', 'second')$$, 're-recording an Example already counted this period still works over the limit');

select lives_ok($$select public.remove_example_audio_clip(pg_temp.example('La casa es grande.'))$$, 'removing an Example clip is allowed over the limit');

select lives_ok($$select pg_temp.record('La casa es grande.', 'third')$$, 'recording an Example again after removing it in the same period counts once');

select throws_ok(
  $$select pg_temp.record('El gato duerme.', 'first')$$,
  'Example Recording Limit reached.',
  'a new Example recording beyond the limit is refused'
);

select is(
  pg_temp.refusal_detail('El gato duerme.', 'first')::timestamptz,
  now() + interval '15 days',
  'the refusal carries the end of the current Recording Period'
);

select is(
  (select audio_clip_path from public.examples where id = pg_temp.example('El gato duerme.')),
  null,
  'a refused recording leaves the Example without a clip'
);

select lives_ok($$select public.remove_example_audio_clip(pg_temp.example('El perro corre.'))$$, 'removing a counted Example clip is never refused');

select lives_ok(
  $$select public.set_vocabulary_entry_audio_clip(
    (select learning_vocabulary_entry_id from public.vocabulary_entries where expression = 'gato'),
    'e3e3e3e3-e3e3-e3e3-e3e3-e3e3e3e3e3e3/' || (select language_id from learner)::text || '/' || (select learning_vocabulary_entry_id from public.vocabulary_entries where expression = 'gato')::text || '/word.webm',
    900
  )$$,
  'word recordings stay unlimited over the Example Recording Limit'
);

reset role;
update auth.users set created_at = now() - interval '31 days' where id = 'e3e3e3e3-e3e3-e3e3-e3e3-e3e3e3e3e3e3';
set local role authenticated;

select is(
  public.example_recording_allowance(),
  jsonb_build_object('limited', true, 'remaining', 2, 'periodEndsAt', now() + interval '29 days'),
  'the next consecutive 30-day Recording Period brings back the full allowance'
);

reset role;
update auth.users set created_at = now() - interval '30 days' + interval '1 second' where id = 'e3e3e3e3-e3e3-e3e3-e3e3-e3e3e3e3e3e3';
set local role authenticated;

select is(
  public.example_recording_allowance() ->> 'periodEndsAt',
  (to_jsonb(now() + interval '1 second') #>> '{}'),
  'Recording Periods are measured as exact moments from sign-up'
);

reset role;
update auth.users set created_at = now() - interval '45 days' where id = 'e3e3e3e3-e3e3-e3e3-e3e3-e3e3e3e3e3e3';
insert into public.theme_access (learner_id) values ('e3e3e3e3-e3e3-e3e3-e3e3-e3e3e3e3e3e3');
set local role authenticated;

select is(
  public.example_recording_allowance(),
  jsonb_build_object('limited', false),
  'a Learner with Theme Access is not limited'
);

select lives_ok($$select pg_temp.record('El gato duerme.', 'second')$$, 'a Learner with Theme Access records beyond the limit');
select lives_ok($$select pg_temp.record('El sol brilla.', 'first')$$, 'a Learner with Theme Access records every Example they want');

reset role;
delete from public.theme_access where learner_id = 'e3e3e3e3-e3e3-e3e3-e3e3-e3e3e3e3e3e3';
set local role authenticated;

select is(
  (select lost_at from public.theme_access_losses where learner_id = auth.uid()),
  now(),
  'the account records when Theme Access was lost'
);

select is(
  public.example_recording_allowance(),
  jsonb_build_object('limited', true, 'remaining', 2, 'periodEndsAt', now() + interval '30 days'),
  'losing Theme Access restarts the Recording Periods and recordings made with access never count'
);

reset role;
update public.theme_access_losses set lost_at = now() - interval '10 days' where learner_id = 'e3e3e3e3-e3e3-e3e3-e3e3-e3e3e3e3e3e3';
set local role authenticated;

select is(
  public.example_recording_allowance() ->> 'periodEndsAt',
  (to_jsonb(now() + interval '20 days') #>> '{}'),
  'the Recording Periods run from the latest loss of Theme Access when it is later than sign-up'
);

reset role;
update public.theme_access_losses set lost_at = now() - interval '50 days' where learner_id = 'e3e3e3e3-e3e3-e3e3-e3e3-e3e3e3e3e3e3';
set local role authenticated;

select is(
  public.example_recording_allowance() ->> 'periodEndsAt',
  (to_jsonb(now() + interval '15 days') #>> '{}'),
  'a loss of Theme Access before sign-up leaves the periods counted from sign-up'
);

reset role;
insert into public.theme_access (learner_id) values ('e3e3e3e3-e3e3-e3e3-e3e3-e3e3e3e3e3e3');
delete from public.theme_access where learner_id = 'e3e3e3e3-e3e3-e3e3-e3e3-e3e3e3e3e3e3';
set local role authenticated;

select is(
  public.example_recording_allowance() ->> 'periodEndsAt',
  (to_jsonb(now() + interval '30 days') #>> '{}'),
  'regaining and then losing Theme Access restarts the periods from the new loss'
);

select set_config('app.example_recording_limit', '0', true);

select throws_ok(
  $$select pg_temp.record('El perro corre.', 'second')$$,
  'Example Recording Limit reached.',
  'the configured limit applies to Learners without Theme Access'
);

select is(
  (select count(*)::integer from public.example_recordings where learner_id = auth.uid()),
  2,
  'a Learner reads only the counted recordings of their own account'
);

select * from finish();
rollback;
