begin;

select plan(22);

delete from vault.secrets where name in ('project_url', 'secret_key');
select vault.create_secret('http://storage.test', 'project_url');
select vault.create_secret('test-secret', 'secret_key');

create function pg_temp.deletion_requested(p_path text)
returns boolean
language sql
as $$
  select exists (
    select 1
    from net.http_request_queue
    where method = 'DELETE'
      and url = 'http://storage.test/storage/v1/object/vocabulary-audio-clips'
      and convert_from(body, 'UTF8')::jsonb -> 'prefixes' ? p_path
  );
$$;

insert into auth.users (id)
values
  ('c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1'),
  ('d2d2d2d2-d2d2-d2d2-d2d2-d2d2d2d2d2d2');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1', true);

select public.create_learning_language('es');

create temporary table learner on commit drop as
select (select id from public.learning_languages where learner_id = auth.uid()) as language_id;
grant select on learner to authenticated;

select public.capture_learning_language_entry((select language_id from learner), 'en', 'casa', 'house', 'La casa es grande.', null, false, 'The house is big.');
select public.capture_learning_language_entry((select language_id from learner), 'en', 'grande', 'big', 'La casa es grande.');

create temporary table shown on commit drop as
select
  examples.id as example_id,
  'c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1/examples/' || examples.id::text || '/' as prefix
from public.examples
where examples.text = 'La casa es grande.';
grant select on shown to authenticated;

create function pg_temp.entry_examples(p_expression text)
returns jsonb
language sql
as $$
  select entry -> 'senses' -> 0 -> 'examples' -> 0
  from jsonb_array_elements(public.library_page((select language_id from learner)) -> 'entries') as entry
  where entry ->> 'expression' = p_expression;
$$;

select lives_ok(
  $$select public.set_example_audio_clip((select example_id from shown), (select prefix from shown) || 'first.webm', 2400)$$,
  'a Learner keeps an Audio Clip against their own Example'
);

select is(
  (pg_temp.entry_examples('casa') ->> 'audio_clip_duration_ms')::integer,
  2400,
  'the Vocabulary Entry shows the Example''s Audio Clip with the duration the Learner recorded'
);

select is(
  pg_temp.entry_examples('grande') ->> 'audio_clip_path',
  (select prefix from shown) || 'first.webm',
  'every Vocabulary Entry linked to the Example plays the same Audio Clip'
);

select throws_ok(
  $$select public.set_example_audio_clip((select example_id from shown), 'd2d2d2d2-d2d2-d2d2-d2d2-d2d2d2d2d2d2/examples/' || (select example_id from shown)::text || '/clip.webm', 1200)$$,
  '23514',
  null,
  'an Example Audio Clip stored under another Learner is rejected'
);

select throws_ok(
  $$select public.set_example_audio_clip((select example_id from shown), (select prefix from shown) || 'clip.webm', 0)$$,
  '23514',
  null,
  'an Example Audio Clip needs a positive duration'
);

select set_config('request.jwt.claim.sub', 'd2d2d2d2-d2d2-d2d2-d2d2-d2d2d2d2d2d2', true);

select throws_ok(
  $$select public.set_example_audio_clip((select example_id from shown), 'd2d2d2d2-d2d2-d2d2-d2d2-d2d2d2d2d2d2/examples/' || (select example_id from shown)::text || '/clip.webm', 1200)$$,
  'P0001',
  'Example is unavailable.',
  'a second Learner cannot record an Audio Clip against another Learner''s Example'
);

select throws_ok(
  $$select public.remove_example_audio_clip((select example_id from shown))$$,
  'P0001',
  'Example is unavailable.',
  'a second Learner cannot remove another Learner''s Example Audio Clip'
);

select set_config('request.jwt.claim.sub', 'c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1', true);

select public.remove_example_audio_clip((select example_id from shown));

select is(
  pg_temp.entry_examples('casa') ->> 'audio_clip_path',
  null,
  'removing an Example Audio Clip returns the Example to having none'
);

set constraints all immediate;
set constraints all deferred;
set local role postgres;
select ok(
  pg_temp.deletion_requested((select prefix from shown) || 'first.webm'),
  'removing an Example Audio Clip deletes its recording from storage'
);
set local role authenticated;

create function pg_temp.save_entry(p_expression text, p_path text[], p_value text)
returns void
language sql
as $$
  select public.update_vocabulary_entry(
    (entry ->> 'id')::uuid,
    entry ->> 'expression',
    jsonb_set(entry -> 'senses', p_path, to_jsonb(p_value))
  )
  from jsonb_array_elements(public.library_page((select language_id from learner)) -> 'entries') as entry
  where entry ->> 'expression' = p_expression;
$$;

select public.set_example_audio_clip((select example_id from shown), (select prefix from shown) || 'second.webm', 2400);
select public.set_example_audio_clip((select example_id from shown), (select prefix from shown) || 'third.webm', 2500);
set constraints all immediate;
set constraints all deferred;

set local role postgres;
select ok(
  pg_temp.deletion_requested((select prefix from shown) || 'second.webm')
    and not pg_temp.deletion_requested((select prefix from shown) || 'third.webm'),
  'replacing an Example Audio Clip deletes the previous recording and keeps the new one'
);
set local role authenticated;

select pg_temp.save_entry('casa', '{0,examples,0,translations,0,text}', 'The home is big.');

select is(
  pg_temp.entry_examples('casa') ->> 'audio_clip_path',
  (select prefix from shown) || 'third.webm',
  'editing an Example Translation keeps the Example''s Audio Clip'
);

select pg_temp.save_entry('casa', '{0,examples,0,text}', 'La casa es enorme.');
set constraints all immediate;
set constraints all deferred;

select is(
  pg_temp.entry_examples('grande') ->> 'audio_clip_path',
  null,
  'editing an Example''s sentence text removes its Audio Clip from every linked Vocabulary Entry'
);

set local role postgres;
select ok(
  pg_temp.deletion_requested((select prefix from shown) || 'third.webm'),
  'the recording an Example text edit removed is deleted from storage'
);
set local role authenticated;

select public.capture_learning_language_entry((select language_id from learner), 'en', 'perro', 'dog', 'El perro corre.');
select public.capture_learning_language_entry((select language_id from learner), 'en', 'gato', 'cat', 'El gato corre.');

create temporary table pair on commit drop as
select
  (select id from public.examples where text = 'El perro corre.') as kept_id,
  (select id from public.examples where text = 'El gato corre.') as merged_id;
grant select on pair to authenticated;

set local role postgres;
update public.examples set created_at = '2026-01-01T00:00:00Z' where id = (select kept_id from pair);
set local role authenticated;

select public.set_example_audio_clip((select kept_id from pair), 'c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1/examples/' || (select kept_id from pair)::text || '/perro.webm', 1500);
select public.set_example_audio_clip((select merged_id from pair), 'c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1/examples/' || (select merged_id from pair)::text || '/gato.webm', 1600);

select pg_temp.save_entry('gato', '{0,examples,0,text}', 'El perro corre.');
set constraints all immediate;
set constraints all deferred;

select is(
  pg_temp.entry_examples('gato') ->> 'audio_clip_path',
  'c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1/examples/' || (select kept_id from pair)::text || '/perro.webm',
  'when an edit merges two Examples, the surviving Example keeps its own Audio Clip'
);

set local role postgres;
select ok(
  pg_temp.deletion_requested('c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1/examples/' || (select merged_id from pair)::text || '/gato.webm')
    and not pg_temp.deletion_requested('c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1/examples/' || (select kept_id from pair)::text || '/perro.webm'),
  'the merged-away Example''s recording is deleted and the survivor''s stays'
);
set local role authenticated;

select public.move_vocabulary_entry_to_library(
  (select learning_vocabulary_entry_id from public.vocabulary_entries where expression = 'perro'),
  (public.create_library((select language_id from learner), 'Travel', 'en') ->> 'id')::uuid
);

select is(
  (select audio_clip_path from public.examples where id = (select kept_id from pair)),
  'c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1/examples/' || (select kept_id from pair)::text || '/perro.webm',
  'moving a Vocabulary Entry to another Library keeps its Examples'' Audio Clips'
);

select lives_ok(
  $$insert into storage.objects (bucket_id, name) values ('vocabulary-audio-clips', 'c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1/examples/' || (select kept_id from pair)::text || '/perro.webm')$$,
  'a Learner stores an Example Audio Clip under their own Example'
);

select throws_ok(
  $$insert into storage.objects (bucket_id, name) values ('vocabulary-audio-clips', 'c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1/examples/' || gen_random_uuid()::text || '/stray.webm')$$,
  '42501',
  null,
  'a Learner cannot store an Example Audio Clip for an Example they do not own'
);

select set_config('request.jwt.claim.sub', 'd2d2d2d2-d2d2-d2d2-d2d2-d2d2d2d2d2d2', true);

select is(
  (select count(*)::integer from storage.objects where bucket_id = 'vocabulary-audio-clips' and name like '%/perro.webm'),
  0,
  'a second Learner cannot read another Learner''s Example Audio Clip'
);

select set_config('request.jwt.claim.sub', 'c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1', true);

set local role postgres;
update storage.objects set created_at = now() - interval '2 hours' where name like '%/perro.webm';
insert into storage.objects (bucket_id, name, created_at)
values ('vocabulary-audio-clips', 'c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1/examples/' || gen_random_uuid()::text || '/stray.webm', now() - interval '2 hours');
select public.queue_unreferenced_audio_clip_objects();

select ok(
  exists (select 1 from public.audio_clip_object_deletions where path like '%/stray.webm')
    and not exists (select 1 from public.audio_clip_object_deletions where path like '%/perro.webm'),
  'the cleanup of left-behind recordings keeps every Example Audio Clip still in use'
);
set local role authenticated;

select public.delete_vocabulary_entry((select id from public.vocabulary_entries where expression = 'perro'));
set constraints all immediate;
set constraints all deferred;

set local role postgres;
select ok(
  not pg_temp.deletion_requested('c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1/examples/' || (select kept_id from pair)::text || '/perro.webm'),
  'deleting one Vocabulary Entry keeps the recording of an Example another Vocabulary Entry still links'
);
set local role authenticated;

select public.delete_vocabulary_entry((select id from public.vocabulary_entries where expression = 'gato'));
set constraints all immediate;
set constraints all deferred;

set local role postgres;
select ok(
  pg_temp.deletion_requested('c1c1c1c1-c1c1-c1c1-c1c1-c1c1c1c1c1c1/examples/' || (select kept_id from pair)::text || '/perro.webm'),
  'deleting the last Vocabulary Entry linking an Example deletes its recording'
);

select * from finish();
rollback;
