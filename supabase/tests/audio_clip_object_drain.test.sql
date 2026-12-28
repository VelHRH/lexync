begin;

select plan(9);

delete from vault.secrets where name in ('project_url', 'secret_key');

create function pg_temp.deletion_requests(p_path text)
returns setof bigint
language sql
as $$
  select id
  from net.http_request_queue
  where method = 'DELETE'
    and url = 'http://storage.test/storage/v1/object/vocabulary-audio-clips'
    and convert_from(body, 'UTF8')::jsonb -> 'prefixes' ? p_path
  order by id;
$$;

insert into auth.users (id) values ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select public.create_learning_language('es');
select public.capture_learning_language_entry((select id from public.learning_languages where learner_id = auth.uid()), 'en', word, 'meaning')
from unnest(array['casa', 'perro', 'gato']) as word;

create temporary table clips on commit drop as
select id, expression, learner_id::text || '/' || learning_language_id::text || '/' || id::text || '/' as prefix
from public.learning_vocabulary_entries;
grant select on clips to authenticated;

select public.set_vocabulary_entry_audio_clip(id, prefix || 'first.webm', 1200) from clips;
select public.set_vocabulary_entry_audio_clip(id, prefix || 'second.webm', 1200) from clips where expression in ('casa', 'perro');
set constraints all immediate;
set constraints all deferred;

set local role postgres;

select is(
  (select count(*)::integer from net.http_request_queue),
  0,
  'without Storage credentials a replaced recording waits for deletion'
);

select vault.create_secret('http://storage.test', 'project_url');
select vault.create_secret('test-secret', 'secret_key');
select public.drain_audio_clip_object_deletions();

select is(
  (select count(*)::integer from pg_temp.deletion_requests((select prefix || 'first.webm' from clips where expression = 'casa'))),
  1,
  'the drain deletes a waiting recording once Storage credentials exist'
);

insert into net._http_response (id, status_code, content)
values
  ((select pg_temp.deletion_requests((select prefix || 'first.webm' from clips where expression = 'casa'))), 200, '[]');

select public.drain_audio_clip_object_deletions();

select is(
  (select count(*)::integer from pg_temp.deletion_requests((select prefix || 'first.webm' from clips where expression = 'casa'))),
  1,
  'a recording Storage confirmed deleted is not deleted again'
);

select public.set_vocabulary_entry_audio_clip(id, prefix || 'third.webm', 1200) from clips where expression = 'perro';
set constraints all immediate;
set constraints all deferred;

insert into net._http_response (id, status_code, content)
select max(id), 503, 'unavailable' from pg_temp.deletion_requests((select prefix || 'second.webm' from clips where expression = 'perro')) as id;

select public.drain_audio_clip_object_deletions();

select is(
  (select count(*)::integer from pg_temp.deletion_requests((select prefix || 'second.webm' from clips where expression = 'perro'))),
  2,
  'a deletion Storage refused is tried again'
);

insert into storage.objects (bucket_id, name, created_at)
select 'vocabulary-audio-clips', prefix || file, now() - interval '2 days'
from clips
cross join (values ('third.webm'), ('stray.webm')) as files(file)
where expression = 'perro';

insert into storage.objects (bucket_id, name, created_at)
select 'vocabulary-audio-clips', prefix || 'second.webm', now() - interval '2 days'
from clips
where expression = 'gato';

insert into storage.objects (bucket_id, name, created_at)
select 'vocabulary-audio-clips', prefix || 'uploading.webm', now()
from clips
where expression = 'gato';

insert into storage.objects (bucket_id, name, created_at)
select 'vocabulary-audio-clips', prefix || 'first.webm', now() - interval '2 days'
from clips
where expression = 'gato';

select public.queue_unreferenced_audio_clip_objects();
set constraints all immediate;
set constraints all deferred;

select ok(
  exists (select pg_temp.deletion_requests((select prefix || 'stray.webm' from clips where expression = 'perro'))),
  'the cleanup deletes a stored recording no Vocabulary Entry uses'
);
select ok(
  exists (select pg_temp.deletion_requests((select prefix || 'second.webm' from clips where expression = 'gato'))),
  'the cleanup deletes every stored recording no Vocabulary Entry uses'
);
select ok(
  not exists (select pg_temp.deletion_requests((select prefix || 'third.webm' from clips where expression = 'perro')))
  and not exists (select pg_temp.deletion_requests((select prefix || 'first.webm' from clips where expression = 'gato'))),
  'the cleanup keeps every recording a Vocabulary Entry uses'
);
select ok(
  not exists (select pg_temp.deletion_requests((select prefix || 'uploading.webm' from clips where expression = 'gato'))),
  'the cleanup keeps a recording that is still being attached'
);

select is(
  (select count(*)::integer from cron.job where active and command = 'select public.queue_unreferenced_audio_clip_objects()'),
  1,
  'files left by an interrupted synthesis are swept on a schedule'
);

select * from finish();
rollback;
