begin;

select plan(36);

insert into auth.users (id, email)
values
  ('a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', 'author@example.test'),
  ('b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', 'reader@example.test'),
  ('c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', 'second-reader@example.test');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select public.create_learning_language('eu');
select public.set_username('Fox_Reader');

create temporary table author_ids on commit drop as
select
  (select id from public.learning_languages where learner_id = auth.uid() and language_tag = 'eu') as language_id,
  null::uuid as travel_id,
  null::uuid as drafts_id,
  null::uuid as hidden_id,
  null::uuid as work_id;
grant select, update on author_ids to authenticated;

update author_ids set travel_id = (public.create_library((select language_id from author_ids), 'Travel', 'en', 'Words for the road')->>'id')::uuid;
update author_ids set drafts_id = (public.create_library((select language_id from author_ids), 'Drafts', 'en')->>'id')::uuid;
update author_ids set work_id = (public.create_library((select language_id from author_ids), 'Work', 'en')->>'id')::uuid;
update author_ids set hidden_id = (public.create_library((select language_id from author_ids), 'Hidden', 'en')->>'id')::uuid;

select public.capture_learning_language_entry((select language_id from author_ids), 'en', lib.prefix || n, 'word ' || n, null, null, false, null, lib.id)
from generate_series(1, 10) as n
cross join (values ((select travel_id from author_ids), 'viaje'), ((select drafts_id from author_ids), 'borrador'), ((select hidden_id from author_ids), 'oculto'), ((select work_id from author_ids), 'trabajo')) as lib(id, prefix);

select public.capture_learning_language_entry((select language_id from author_ids), 'en', 'viaje1', 'word 1', 'Un viaje largo.', null, false, 'A long trip.', (select travel_id from author_ids));

create temporary table first_sense on commit drop as
select senses.id
from public.senses
join public.vocabulary_entries on vocabulary_entries.id = senses.vocabulary_entry_id
where vocabulary_entries.library_id = (select travel_id from author_ids)
  and vocabulary_entries.expression = 'viaje1';
grant select on first_sense to authenticated;

select public.capture_learning_language_entry((select language_id from author_ids), 'de', 'viaje1', 'Reise', 'Un viaje largo.', (select id from first_sense), false, 'Eine lange Reise.', (select travel_id from author_ids));
select public.capture_learning_language_entry((select language_id from author_ids), 'de', 'viaje2', 'Fahrt', null, null, true, null, (select travel_id from author_ids));

create temporary table basics on commit drop as
select (public.create_collection((select language_id from author_ids), 'Basics', (select travel_id from author_ids))->>'id')::uuid as id;
grant select on basics to authenticated;

select public.add_collection_membership((select id from basics), learning_vocabulary_entries.id)
from public.learning_vocabulary_entries
where library_id = (select travel_id from author_ids)
  and expression in ('viaje1', 'viaje2');

select public.publish_library((select travel_id from author_ids));
select public.publish_library((select hidden_id from author_ids));
select public.publish_library((select work_id from author_ids));

reset role;
update public.libraries set hidden = true where id = (select hidden_id from author_ids);
update public.learning_vocabulary_entries set audio_clip_path = learner_id::text || '/' || learning_language_id::text || '/' || id::text || '/clip.webm', audio_clip_duration_ms = 1200
where library_id = (select travel_id from author_ids) and expression = 'viaje1';
update public.learning_vocabulary_entries set audio_clip_path = learner_id::text || '/' || learning_language_id::text || '/' || id::text || '/draft.webm', audio_clip_duration_ms = 900
where library_id = (select drafts_id from author_ids) and expression = 'borrador1';
create temporary table author_audio on commit drop as
select id, audio_clip_path from public.learning_vocabulary_entries
where library_id = (select travel_id from author_ids) and expression = 'viaje1';
grant select on author_audio to authenticated;
set local role authenticated;

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select is(
  (select jsonb_agg(card->>'name') from jsonb_array_elements(public.catalogue_libraries('eu')->'libraries') as card),
  '["Work", "Travel"]'::jsonb,
  'the Catalogue lists only published, non-hidden Libraries'
);

select is(
  (public.catalogue_libraries('eu', p_query => 'TRAV')->'libraries'->0) - 'id' - 'published_at',
  jsonb_build_object(
    'name', 'Travel',
    'description', 'Words for the road',
    'learning_language_tag', 'eu',
    'answer_language_tag', 'en',
    'author_username', 'Fox_Reader',
    'entry_count', 10,
    'collection_count', 1,
    'audio_clip_count', 1,
    'add_count', 0,
    'added', false,
    'reported', false,
    'own', false
  ),
  'a Catalogue card shows name, description, author username and counts without an email'
);

select is(
  jsonb_array_length(public.catalogue_libraries('eu', p_query => 'trav')->'libraries'),
  1,
  'the Catalogue is searchable by Library name'
);

select is(
  public.catalogue_libraries('eu', p_sort => 'newest', p_limit => 1)->'libraries'->0->>'name',
  'Work',
  'the newest sort lists the latest Published Library first'
);

select is(
  public.catalogue_libraries('eu', p_sort => 'newest', p_limit => 1, p_cursor => public.catalogue_libraries('eu', p_sort => 'newest', p_limit => 1)->>'next_cursor')->'libraries'->0->>'name',
  'Travel',
  'the Catalogue pages with a cursor'
);

select is(
  (select jsonb_build_object('path', entry->>'audio_clip_path' like 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1/%', 'duration', entry->'audio_clip_duration_ms')
   from jsonb_array_elements(public.preview_published_library((select travel_id from author_ids))->'entries') as entry
   where entry->>'expression' = 'viaje1'),
  '{"path": true, "duration": 1200}'::jsonb,
  'a preview carries the Audio Clips of a Published Library'
);

select is(
  public.published_audio_clip((select audio_clip_path from author_audio)),
  true,
  'another Learner may play an Audio Clip of a Published Library'
);

select is(
  jsonb_array_length(public.catalogue_libraries('fr')->'libraries'),
  0,
  'the Catalogue is filtered by Learning Language'
);

select is(
  (select jsonb_agg(jsonb_build_object('expression', entry->>'expression', 'senses', entry->'senses') order by entry->>'expression')
   from jsonb_array_elements(public.preview_published_library((select travel_id from author_ids))->'entries') as entry
   where entry->>'expression' in ('viaje1', 'viaje2')),
  '[
    {"expression": "viaje1", "senses": [{"translations": ["word 1"], "examples": [{"text": "Un viaje largo.", "audio_clip_path": null, "audio_clip_duration_ms": null, "translations": ["A long trip."]}]}]},
    {"expression": "viaje2", "senses": [{"translations": ["word 2"], "examples": []}]}
  ]'::jsonb,
  'a preview shows only Translations and Example Translations in the declared Answer Language'
);

select is(
  public.preview_published_library((select travel_id from author_ids))->'collections',
  '[{"name": "Basics", "entry_count": 2}]'::jsonb,
  'a preview shows the Collections of a Published Library'
);

select throws_ok(
  format($$select public.preview_published_library(%L)$$, (select drafts_id from author_ids)),
  'P0001',
  'Library is unavailable.',
  'a private Library cannot be previewed'
);

select throws_ok(
  format($$select public.preview_published_library(%L)$$, (select hidden_id from author_ids)),
  'P0001',
  'Library is unavailable.',
  'a hidden Library cannot be previewed'
);

create temporary table copy_ids on commit drop as
select (public.add_published_library((select travel_id from author_ids))->>'id')::uuid as id;
grant select on copy_ids to authenticated;

select is(
  (select jsonb_build_object('name', name, 'description', description, 'answer_language_tag', answer_language_tag, 'is_copy', is_copy, 'source_library_id', source_library_id, 'visibility', visibility)
   from public.libraries where id = (select id from copy_ids)),
  jsonb_build_object('name', 'Travel', 'description', 'Words for the road', 'answer_language_tag', 'en', 'is_copy', true, 'source_library_id', (select travel_id from author_ids), 'visibility', 'private'),
  'adding creates a private Library Copy that remembers its source'
);

select is(
  (select language_tag from public.learning_languages where id = (select learning_language_id from public.libraries where id = (select id from copy_ids))),
  'eu',
  'adding gives the Learner the Learning Language of the Library'
);

select is(
  (select array_agg(expression order by expression) from public.learning_vocabulary_entries where library_id = (select id from copy_ids)),
  (select array_agg('viaje' || n order by 'viaje' || n) from generate_series(1, 10) as n),
  'the Library Copy holds every shared Expression'
);

select is(
  (select array_agg(translations.text || ':' || translations.answer_language_tag order by translations.text)
   from public.translations
   join public.senses on senses.id = translations.sense_id
   join public.vocabulary_entries on vocabulary_entries.id = senses.vocabulary_entry_id
   where vocabulary_entries.library_id = (select id from copy_ids)),
  (select array_agg('word ' || n || ':en' order by 'word ' || n) from generate_series(1, 10) as n),
  'the Library Copy holds Translations only in the declared Answer Language'
);

select is(
  (select array_agg(examples.text || ' / ' || example_translations.text)
   from public.sense_examples
   join public.senses on senses.id = sense_examples.sense_id
   join public.vocabulary_entries on vocabulary_entries.id = senses.vocabulary_entry_id
   join public.examples on examples.id = sense_examples.example_id
   left join public.example_translations on example_translations.example_id = examples.id
   where vocabulary_entries.library_id = (select id from copy_ids)),
  array['Un viaje largo. / A long trip.'],
  'the Library Copy holds Examples with Example Translations in the declared Answer Language'
);

select is(
  (select count(*) from public.example_translations where answer_language_tag <> 'en'),
  0::bigint,
  'the Library Copy holds no Example Translations in other Answer Languages'
);

select is(
  (select jsonb_agg(jsonb_build_object('name', collections.name, 'members', (
     select array_agg(learning_vocabulary_entries.expression order by learning_vocabulary_entries.expression)
     from public.collection_memberships
     join public.learning_vocabulary_entries on learning_vocabulary_entries.id = collection_memberships.learning_vocabulary_entry_id
     where collection_memberships.collection_id = collections.id)))
   from public.collections where library_id = (select id from copy_ids)),
  '[{"name": "Basics", "members": ["viaje1", "viaje2"]}]'::jsonb,
  'the Library Copy holds the Collections and their memberships'
);

select is(
  public.published_audio_clip((select audio_clip_path from public.learning_vocabulary_entries where library_id = (select drafts_id from author_ids) and expression = 'borrador1')),
  false,
  'an Audio Clip of a private Library stays private'
);

select is(
  (select jsonb_agg(jsonb_build_object('expression', expression, 'path', audio_clip_path, 'duration', audio_clip_duration_ms, 'shared', shared_audio_entry_id = (select id from author_audio)))
   from public.learning_vocabulary_entries where library_id = (select id from copy_ids) and audio_clip_path is not null),
  jsonb_build_array(jsonb_build_object('expression', 'viaje1', 'path', (select audio_clip_path from author_audio), 'duration', 1200, 'shared', true)),
  'the Library Copy plays the author''s Audio Clips'
);

select is(
  (select count(*) from public.lessons),
  0::bigint,
  'adding a Library starts no Lesson history'
);

select is(
  (select jsonb_build_object('added', card->'added', 'add_count', card->'add_count')
   from jsonb_array_elements(public.catalogue_libraries('eu')->'libraries') as card
   where card->>'name' = 'Travel'),
  '{"added": true, "add_count": 1}'::jsonb,
  'the Catalogue shows that the Learner already added the Library'
);

select throws_ok(
  format($$select public.add_published_library(%L)$$, (select travel_id from author_ids)),
  'P0001',
  'You already added this Library.',
  'a Learner can add a given Library only once'
);

select throws_ok(
  format($$select public.add_published_library(%L)$$, (select drafts_id from author_ids)),
  'P0001',
  'Library is unavailable.',
  'a private Library cannot be added'
);

select throws_ok(
  format($$select public.add_published_library(%L)$$, (select hidden_id from author_ids)),
  'P0001',
  'Library is unavailable.',
  'a hidden Library cannot be added'
);

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select throws_ok(
  format($$select public.add_published_library(%L)$$, (select travel_id from author_ids)),
  'P0001',
  'You cannot add your own Library.',
  'an author cannot add their own Library'
);

select set_config('request.jwt.claim.sub', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', true);
select public.add_published_library((select travel_id from author_ids));

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);

select is(
  (select library->'add_count' from jsonb_array_elements(public.library_overview((select language_id from author_ids))) as library where library->>'name' = 'Travel'),
  '2'::jsonb,
  'an author sees the add count of a Published Library, counting distinct Learners'
);

select is(
  (select jsonb_agg(card->>'name') from jsonb_array_elements(public.catalogue_libraries('eu')->'libraries') as card),
  '["Travel", "Work"]'::jsonb,
  'the popular sort lists the most added Library first'
);

reset role;
update public.learning_vocabulary_entries set audio_clip_path = learner_id::text || '/' || learning_language_id::text || '/' || id::text || '/again.webm', audio_clip_duration_ms = 1500
where id = (select id from author_audio);
set local role authenticated;

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select is(
  (select audio_clip_duration_ms from public.learning_vocabulary_entries where library_id = (select id from copy_ids) and expression = 'viaje1'),
  1500,
  'a Library Copy follows the author replacing an Audio Clip'
);

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);
select public.unpublish_library((select travel_id from author_ids));
select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select is(
  (select count(*) from public.learning_vocabulary_entries where library_id = (select id from copy_ids) and audio_clip_path is not null),
  0::bigint,
  'a Library Copy loses the author''s Audio Clips while the source is unpublished'
);

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);
select public.publish_library((select travel_id from author_ids));
select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select is(
  (select audio_clip_duration_ms from public.learning_vocabulary_entries where library_id = (select id from copy_ids) and expression = 'viaje1'),
  1500,
  'a Library Copy gets the Audio Clips back when the source is published again'
);

select set_config('request.jwt.claim.sub', 'c3c3c3c3-c3c3-c3c3-c3c3-c3c3c3c3c3c3', true);

create temporary table second_copy_entry on commit drop as
select learning_vocabulary_entries.id, learning_vocabulary_entries.learner_id, learning_vocabulary_entries.learning_language_id
from public.learning_vocabulary_entries
join public.libraries on libraries.id = learning_vocabulary_entries.library_id
where libraries.source_library_id = (select travel_id from author_ids)
  and libraries.learner_id = auth.uid()
  and learning_vocabulary_entries.expression = 'viaje1';
grant select on second_copy_entry to authenticated;

select public.set_vocabulary_entry_audio_clip(
  (select id from second_copy_entry),
  (select learner_id::text || '/' || learning_language_id::text || '/' || id::text || '/mine.webm' from second_copy_entry),
  700
);

select is(
  (select jsonb_build_object('duration', audio_clip_duration_ms, 'shared', shared_audio_entry_id) from public.learning_vocabulary_entries where id = (select id from second_copy_entry)),
  '{"duration": 700, "shared": null}'::jsonb,
  'recording over a shared Audio Clip stops following the author'
);

select set_config('request.jwt.claim.sub', 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1', true);
select public.unpublish_library((select travel_id from author_ids));
reset role;
delete from public.libraries where id = (select travel_id from author_ids);
set local role authenticated;

select set_config('request.jwt.claim.sub', 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2', true);

select is(
  (select count(*) from public.learning_vocabulary_entries where library_id = (select id from copy_ids) and (audio_clip_path is not null or shared_audio_entry_id is not null)),
  0::bigint,
  'a Library Copy releases the author''s Audio Clips when the source is deleted'
);

select is(
  (select count(*) from public.learning_vocabulary_entries where library_id = (select id from copy_ids)),
  10::bigint,
  'a Library Copy survives the source being unpublished and deleted'
);

select is(
  (select is_copy from public.libraries where id = (select id from copy_ids)),
  true,
  'a Library Copy stays a copy after its source is deleted'
);

select * from finish();
rollback;
