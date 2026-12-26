begin;

select plan(9);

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
      and headers ->> 'apikey' = 'test-secret'
      and convert_from(body, 'UTF8')::jsonb -> 'prefixes' ? p_path
  );
$$;

insert into auth.users (id)
values
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1'),
  ('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select public.create_learning_language('es');
select public.set_username('Clip_Author');

create temporary table author on commit drop as
select
  (select id from public.learning_languages where learner_id = auth.uid()) as language_id,
  null::uuid as travel_id;
grant select, update on author to authenticated;

update author set travel_id = (public.create_library((select language_id from author), 'Travel', 'en')->>'id')::uuid;

select public.capture_learning_language_entry((select language_id from author), 'en', 'casa', 'house');
select public.capture_learning_language_entry((select language_id from author), 'en', 'viaje' || n, 'trip ' || n, null, null, false, null, (select travel_id from author))
from generate_series(1, 10) as n;

create temporary table clips on commit drop as
select
  entries.id as learning_id,
  bridge.id as entry_id,
  entries.expression,
  entries.learner_id::text || '/' || entries.learning_language_id::text || '/' || entries.id::text || '/' as prefix
from public.learning_vocabulary_entries as entries
join public.vocabulary_entries as bridge on bridge.learning_vocabulary_entry_id = entries.id;
grant select on clips to authenticated;

select public.set_vocabulary_entry_audio_clip(learning_id, prefix || 'first.webm', 1200)
from clips
where expression in ('casa', 'viaje1', 'viaje2');
set constraints all immediate;
set constraints all deferred;

select public.set_vocabulary_entry_audio_clip(learning_id, prefix || 'second.webm', 1300)
from clips
where expression = 'casa';
set constraints all immediate;
set constraints all deferred;

set local role postgres;
select ok(
  pg_temp.deletion_requested((select prefix || 'first.webm' from clips where expression = 'casa')),
  'replacing an Audio Clip deletes the previous recording from storage'
);
select ok(
  not pg_temp.deletion_requested((select prefix || 'second.webm' from clips where expression = 'casa')),
  'the recording that replaced it stays in storage'
);
set local role authenticated;

select public.set_vocabulary_entry_audio_clip((select learning_id from clips where expression = 'casa'), null, null);
set constraints all immediate;
set constraints all deferred;

set local role postgres;
select ok(
  pg_temp.deletion_requested((select prefix || 'second.webm' from clips where expression = 'casa')),
  'removing an Audio Clip deletes its recording from storage'
);
set local role authenticated;

select public.publish_library((select travel_id from author));

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);
select public.create_learning_language('es');
select public.add_published_library((select travel_id from author));

create temporary table copies on commit drop as
select id, expression, audio_clip_path
from public.learning_vocabulary_entries
where learner_id = auth.uid()
  and expression in ('viaje1', 'viaje2');
grant select on copies to authenticated;

select public.set_vocabulary_entry_audio_clip((select id from copies where expression = 'viaje1'), null, null);
select public.delete_vocabulary_entry((select id from public.vocabulary_entries where learning_vocabulary_entry_id = (select id from copies where expression = 'viaje2')));
set constraints all immediate;
set constraints all deferred;

set local role postgres;
select is(
  (select count(*)::integer from copies where audio_clip_path is not null),
  2,
  'the Library Copy followed the author''s Audio Clips'
);
select ok(
  not pg_temp.deletion_requested((select prefix || 'first.webm' from clips where expression = 'viaje1')),
  'removing the Audio Clip a Library Copy follows keeps the author''s recording'
);
select ok(
  not pg_temp.deletion_requested((select prefix || 'first.webm' from clips where expression = 'viaje2')),
  'deleting a Library Copy entry keeps the author''s recording'
);
set local role authenticated;

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);
select public.set_vocabulary_entry_audio_clip(learning_id, prefix || 'third.webm', 1200)
from clips
where expression = 'casa';
set constraints all immediate;
set constraints all deferred;
select public.delete_vocabulary_entry((select entry_id from clips where expression = 'casa'));
set constraints all immediate;
set constraints all deferred;

set local role postgres;
select ok(
  pg_temp.deletion_requested((select prefix || 'third.webm' from clips where expression = 'casa')),
  'deleting a Vocabulary Entry deletes its Audio Clip recording'
);
set local role authenticated;

select public.create_library((select language_id from author), 'Other', 'en');
select public.delete_library((select travel_id from author));
set constraints all immediate;
set constraints all deferred;

set local role postgres;
select ok(
  pg_temp.deletion_requested((select prefix || 'first.webm' from clips where expression = 'viaje1')),
  'deleting a Library deletes the Audio Clip recordings of its Vocabulary Entries'
);
select ok(
  pg_temp.deletion_requested((select prefix || 'first.webm' from clips where expression = 'viaje2')),
  'deleting a Library deletes every Audio Clip recording it held'
);

select * from finish();
rollback;
