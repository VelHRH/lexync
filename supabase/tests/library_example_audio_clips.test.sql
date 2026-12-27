begin;

select plan(20);

insert into auth.users (id, email)
values
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'author@example.test'),
  ('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', 'reader@example.test'),
  ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'recorder@example.test'),
  ('d4d4d4d4-d4d4-d4d4-d4d4-d4d4d4d4d4d4', 'remover@example.test'),
  ('e5e5e5e5-e5e5-e5e5-e5e5-e5e5e5e5e5e5', 'leaver@example.test'),
  ('f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', 'editor@example.test');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select public.create_learning_language('es');
select public.set_username('Clip_Author');

create temporary table author_ids on commit drop as
select
  (select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'es') as language_id,
  null::uuid as travel_id,
  null::uuid as drafts_id,
  null::uuid as example_id,
  null::uuid as draft_example_id;
grant select, update on author_ids to authenticated;

update author_ids set travel_id = (public.create_library((select language_id from author_ids), 'Travel', 'en')->>'id')::uuid;
update author_ids set drafts_id = (public.create_library((select language_id from author_ids), 'Drafts', 'en')->>'id')::uuid;

select public.capture_learning_language_entry((select language_id from author_ids), 'en', 'viaje' || n, 'trip ' || n, null, null, false, null, (select travel_id from author_ids))
from generate_series(1, 10) as n;
select public.capture_learning_language_entry((select language_id from author_ids), 'en', 'casa', 'house', 'La casa es grande.', null, false, 'The house is big.', (select travel_id from author_ids));
select public.capture_learning_language_entry((select language_id from author_ids), 'en', 'borrador', 'draft', 'Un borrador privado.', null, false, 'A private draft.', (select drafts_id from author_ids));

update author_ids set
  example_id = (select id from public.examples where text = 'La casa es grande.'),
  draft_example_id = (select id from public.examples where text = 'Un borrador privado.');

create function pg_temp.author_path(p_name text)
returns text
language sql
as $$
  select 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1/examples/' || (select example_id from author_ids)::text || '/' || p_name;
$$;

select public.set_example_audio_clip((select example_id from author_ids), pg_temp.author_path('first.webm'), 2400);
select public.set_example_audio_clip(
  (select draft_example_id from author_ids),
  'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1/examples/' || (select draft_example_id from author_ids)::text || '/draft.webm',
  900
);
select public.publish_library((select travel_id from author_ids));

reset role;

create function pg_temp.copy_example(p_learner_id uuid)
returns jsonb
language sql
security definer
as $$
  select jsonb_build_object(
    'path', examples.audio_clip_path,
    'duration', examples.audio_clip_duration_ms,
    'following', examples.shared_audio_example_id = (select example_id from author_ids)
  )
  from public.examples
  where examples.learner_id = p_learner_id
    and examples.text = 'La casa es grande.';
$$;

create function pg_temp.queued(p_path text)
returns boolean
language sql
security definer
as $$
  select exists (select 1 from public.audio_clip_object_deletions where path = p_path);
$$;

grant execute on function pg_temp.copy_example(uuid), pg_temp.queued(text) to authenticated;
set local role authenticated;

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select is(
  (select jsonb_build_object('path', example->>'audio_clip_path', 'duration', example->'audio_clip_duration_ms')
   from jsonb_array_elements(public.preview_published_library((select travel_id from author_ids))->'entries') as entry
   cross join lateral jsonb_array_elements(entry->'senses'->0->'examples') as example
   where entry->>'expression' = 'casa'),
  jsonb_build_object('path', pg_temp.author_path('first.webm'), 'duration', 2400),
  'a preview offers the Audio Clip of a Published Library''s Example'
);

select is(
  public.published_audio_clip(pg_temp.author_path('first.webm')),
  true,
  'another Learner may play an Example Audio Clip of a Published Library'
);

select is(
  public.published_audio_clip('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1/examples/' || (select draft_example_id from author_ids)::text || '/draft.webm'),
  false,
  'an Example Audio Clip of a private Library stays unreachable by other Learners'
);

select public.add_published_library((select travel_id from author_ids));

select is(
  pg_temp.copy_example(auth.uid()),
  jsonb_build_object('path', pg_temp.author_path('first.webm'), 'duration', 2400, 'following', true),
  'a Library Copy''s Example plays the author''s Example Audio Clip'
);

select is(
  (select example->>'audio_clip_path'
   from jsonb_array_elements(public.library_page(
     (select learning_language_id from public.libraries where learner_id = auth.uid() and is_copy),
     p_library_id => (select id from public.libraries where learner_id = auth.uid() and is_copy)
   )->'entries') as entry
   cross join lateral jsonb_array_elements(entry->'senses'->0->'examples') as example
   where entry->>'expression' = 'casa'),
  pg_temp.author_path('first.webm'),
  'the Library Copy page shows the followed Example Audio Clip'
);

select set_config('request.jwt.claim.sub', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', true);
select public.add_published_library((select travel_id from author_ids));
select set_config('request.jwt.claim.sub', 'd4d4d4d4-d4d4-d4d4-d4d4-d4d4d4d4d4d4', true);
select public.add_published_library((select travel_id from author_ids));
select set_config('request.jwt.claim.sub', 'e5e5e5e5-e5e5-e5e5-e5e5-e5e5e5e5e5e5', true);
select public.add_published_library((select travel_id from author_ids));
select set_config('request.jwt.claim.sub', 'f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', true);
select public.add_published_library((select travel_id from author_ids));

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);
select public.set_example_audio_clip((select example_id from author_ids), pg_temp.author_path('second.webm'), 3100);

select is(
  pg_temp.copy_example('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2'),
  jsonb_build_object('path', pg_temp.author_path('second.webm'), 'duration', 3100, 'following', true),
  'a Library Copy''s Example follows the author replacing the clip'
);

select is(
  pg_temp.queued(pg_temp.author_path('first.webm')),
  true,
  'the replaced author file is deleted once no Example uses it any more'
);

select public.remove_example_audio_clip((select example_id from author_ids));

select is(
  pg_temp.copy_example('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2'),
  jsonb_build_object('path', null, 'duration', null, 'following', true),
  'a Library Copy''s Example follows the author removing the clip'
);

select public.set_example_audio_clip((select example_id from author_ids), pg_temp.author_path('third.webm'), 1800);
select public.unpublish_library((select travel_id from author_ids));

select is(
  pg_temp.copy_example('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2'),
  jsonb_build_object('path', null, 'duration', null, 'following', true),
  'unpublishing the source hides its Example clips from Library Copies'
);

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select is(
  public.published_audio_clip(pg_temp.author_path('third.webm')),
  false,
  'an unpublished Library''s Example clip is unreachable by other Learners'
);

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);
select public.publish_library((select travel_id from author_ids));

select is(
  pg_temp.copy_example('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2'),
  jsonb_build_object('path', pg_temp.author_path('third.webm'), 'duration', 1800, 'following', true),
  'publishing the source again restores its Example clips'
);

reset role;
update public.libraries set hidden = true where id = (select travel_id from author_ids);

select is(
  pg_temp.copy_example('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2') ->> 'path',
  null,
  'hiding the source hides its Example clips from Library Copies'
);

update public.libraries set hidden = false where id = (select travel_id from author_ids);
set local role authenticated;

select set_config('request.jwt.claim.sub', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', true);
select public.set_example_audio_clip(
  (select id from public.examples where text = 'La casa es grande.'),
  'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3/examples/' || (select id from public.examples where text = 'La casa es grande.')::text || '/mine.webm',
  700
);

select is(
  pg_temp.copy_example('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3') - 'path',
  jsonb_build_object('duration', 700, 'following', null),
  'recording a clip on a Library Copy''s Example stops it following the author'
);

select set_config('request.jwt.claim.sub', 'd4d4d4d4-d4d4-d4d4-d4d4-d4d4d4d4d4d4', true);
select public.remove_example_audio_clip((select id from public.examples where text = 'La casa es grande.'));

select is(
  pg_temp.copy_example('d4d4d4d4-d4d4-d4d4-d4d4-d4d4d4d4d4d4'),
  jsonb_build_object('path', null, 'duration', null, 'following', null),
  'removing a clip on a Library Copy''s Example stops it following the author'
);

select is(
  pg_temp.queued(pg_temp.author_path('third.webm')),
  false,
  'removing a followed clip keeps the author''s file'
);

select set_config('request.jwt.claim.sub', 'f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', true);
select public.update_vocabulary_entry(
  (entry ->> 'id')::uuid,
  entry ->> 'expression',
  jsonb_set(entry -> 'senses', '{0,examples,0,text}', to_jsonb('La casa es enorme.'::text))
)
from jsonb_array_elements(public.library_page(
  (select learning_language_id from public.libraries where learner_id = auth.uid() and is_copy),
  p_library_id => (select id from public.libraries where learner_id = auth.uid() and is_copy)
) -> 'entries') as entry
where entry ->> 'expression' = 'casa';

select is(
  (select jsonb_build_object('path', audio_clip_path, 'following', shared_audio_example_id) from public.examples where text = 'La casa es enorme.'),
  '{"path": null, "following": null}'::jsonb,
  'editing a Library Copy''s Example sentence stops it following the author'
);

reset role;
delete from public.libraries where learner_id = 'e5e5e5e5-e5e5-e5e5-e5e5-e5e5e5e5e5e5' and is_copy;

select is(
  pg_temp.queued(pg_temp.author_path('third.webm')),
  false,
  'deleting a Library Copy keeps the author''s Example clip file'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);
select public.set_example_audio_clip((select example_id from author_ids), pg_temp.author_path('fourth.webm'), 2000);
reset role;
delete from public.libraries where id = (select travel_id from author_ids);

select is(
  pg_temp.copy_example('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2'),
  jsonb_build_object('path', null, 'duration', null, 'following', null),
  'deleting the source removes its Example clips from Library Copies'
);

select is(
  pg_temp.queued(pg_temp.author_path('fourth.webm')),
  true,
  'the author''s Example clip file is deleted once no Example uses it'
);

select is(
  (select count(*) from public.examples where learner_id = 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2' and text = 'La casa es grande.'),
  1::bigint,
  'a Library Copy keeps its Example after the source is deleted'
);

select * from finish();
rollback;
