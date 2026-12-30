begin;

select plan(10);

insert into auth.users (id, email) values
  ('39120000-0000-0000-0000-000000000001', 'author-3912@example.test'),
  ('39120000-0000-0000-0000-000000000002', 'follower-3912@example.test');

insert into public.learning_languages (id, learner_id, language_tag) values
  ('39120000-0000-0000-0001-000000000001', '39120000-0000-0000-0000-000000000001', 'es');
insert into public.study_pairs (id, learner_id, target_language_tag, reference_language_tag, is_primary) values
  ('39120000-0000-0000-0002-000000000001', '39120000-0000-0000-0000-000000000001', 'es', 'en', true);
insert into public.libraries (id, learner_id, learning_language_id, answer_language_tag, name, is_copy) values
  ('39120000-0000-0000-0003-000000000001', '39120000-0000-0000-0000-000000000001', '39120000-0000-0000-0001-000000000001', 'en', 'Published', false),
  ('39120000-0000-0000-0003-000000000002', '39120000-0000-0000-0000-000000000001', '39120000-0000-0000-0001-000000000001', 'en', 'Primera', false),
  ('39120000-0000-0000-0003-000000000003', '39120000-0000-0000-0000-000000000001', '39120000-0000-0000-0001-000000000001', 'en', 'Travel', false),
  ('39120000-0000-0000-0003-000000000004', '39120000-0000-0000-0000-000000000001', '39120000-0000-0000-0001-000000000001', 'en', 'Added', true);
insert into public.themes (learner_id, learning_language_id, library_id, name, description, source_kind, source_position, source) values
  ('39120000-0000-0000-0000-000000000001', '39120000-0000-0000-0001-000000000001', '39120000-0000-0000-0003-000000000002', 'Primera', 'Songs', 'music_artist', '{}', '{"artist":{"id":"primera","name":"Primera"},"tracks":[{"id":"1","name":"Primera vez","album":"Mar"}],"previousArtists":[]}'),
  ('39120000-0000-0000-0000-000000000001', '39120000-0000-0000-0001-000000000001', '39120000-0000-0000-0003-000000000003', 'Travel', 'Travel', 'general_topic', '{"subtopic":"Start","step":1}', '{}');

create function pg_temp.word(p_library integer, p_expression text, p_example text)
returns void
language plpgsql
as $$
declare
  new_entry_id uuid;
  new_sense_id uuid;
  linked_example_id uuid;
begin
  insert into public.vocabulary_entries (learner_id, study_pair_id, library_id, expression)
  values ('39120000-0000-0000-0000-000000000001', '39120000-0000-0000-0002-000000000001', ('39120000-0000-0000-0003-00000000000' || p_library)::uuid, p_expression)
  returning id into new_entry_id;
  insert into public.senses (learner_id, vocabulary_entry_id) values ('39120000-0000-0000-0000-000000000001', new_entry_id) returning id into new_sense_id;
  insert into public.translations (learner_id, sense_id, text, answer_language_tag) values ('39120000-0000-0000-0000-000000000001', new_sense_id, p_expression || ' meaning', 'en');
  select id into linked_example_id from public.examples where learner_id = '39120000-0000-0000-0000-000000000001' and text = p_example;
  if linked_example_id is null then
    insert into public.examples (learner_id, text) values ('39120000-0000-0000-0000-000000000001', p_example) returning id into linked_example_id;
  end if;
  insert into public.sense_examples (learner_id, sense_id, example_id) values ('39120000-0000-0000-0000-000000000001', new_sense_id, linked_example_id);
end;
$$;

select pg_temp.word(1, 'noche', 'La noche suena.');
select pg_temp.word(2, 'suena', 'La noche suena.');
select pg_temp.word(2, 'luna', 'La luna suena.');
select pg_temp.word(3, 'maleta', 'Busco la maleta.');
select pg_temp.word(1, 'propia', 'La luna suena bien.');
select pg_temp.word(1, 'seguida', 'Una frase seguida.');
select pg_temp.word(4, 'copiada', 'Una frase copiada.');

update public.learning_vocabulary_entries
set shared_audio_entry_id = (select id from public.learning_vocabulary_entries where expression = 'propia' and learner_id = '39120000-0000-0000-0000-000000000001')
where expression = 'seguida' and learner_id = '39120000-0000-0000-0000-000000000001';

update public.learning_vocabulary_entries set from_library_copy = false where learner_id = '39120000-0000-0000-0000-000000000001';
update public.libraries set visibility = 'published' where id = '39120000-0000-0000-0003-000000000001';

update public.examples
set audio_clip_path = learner_id || '/examples/' || id || '/clip.webm', audio_clip_duration_ms = 500
where learner_id = '39120000-0000-0000-0000-000000000001' and text = 'La noche suena.';
insert into public.examples (learner_id, text, shared_audio_example_id, audio_clip_path, audio_clip_duration_ms)
select '39120000-0000-0000-0000-000000000002', text, id, audio_clip_path, audio_clip_duration_ms
from public.examples
where learner_id = '39120000-0000-0000-0000-000000000001' and text = 'La noche suena.';

create temporary table before_protection on commit drop as
select id, text, audio_clip_path from public.examples where learner_id = '39120000-0000-0000-0000-000000000001';

select is(
  (select count(*) from public.examples where learner_id = '39120000-0000-0000-0000-000000000001' and quotes_lyrics),
  0::bigint,
  'nothing is protected before the migration step'
);

select public.protect_existing_material();

create function pg_temp.lyric(p_text text)
returns boolean
language sql
as $$
  select quotes_lyrics from public.examples where learner_id = '39120000-0000-0000-0000-000000000001' and text = p_text;
$$;

create function pg_temp.copied(p_expression text)
returns boolean
language sql
as $$
  select from_library_copy from public.learning_vocabulary_entries where learner_id = '39120000-0000-0000-0000-000000000001' and expression = p_expression;
$$;

select ok(pg_temp.lyric('La luna suena.'), 'an Example in a music artist Theme is protected');
select ok(pg_temp.lyric('La noche suena.'), 'an Example of a moved word still linked to a music artist Theme is protected');
select ok(not pg_temp.lyric('Busco la maleta.'), 'an Example in another kind of Theme is left alone');
select ok(not pg_temp.lyric('La luna suena bien.'), 'an Example that only resembles a lyric line is left alone');
select ok(pg_temp.copied('copiada'), 'a word in a Library Copy is protected');
select ok(pg_temp.copied('seguida'), 'a moved word that follows an author''s Audio Clip is protected');
select ok(not pg_temp.copied('propia') and not pg_temp.copied('noche'), 'the Learner''s own words are left alone');
select is(
  (select jsonb_build_object('path', audio_clip_path, 'following', shared_audio_example_id is not null) from public.examples where learner_id = '39120000-0000-0000-0000-000000000002'),
  '{"path": null, "following": true}'::jsonb,
  'Library Copies made earlier stop playing the clip of a lyric line'
);
select results_eq(
  $$select id, text, audio_clip_path from public.examples where learner_id = '39120000-0000-0000-0000-000000000001' order by id$$,
  'select id, text, audio_clip_path from before_protection order by id',
  'the owner''s Examples and clips are untouched'
);

select * from finish();
rollback;
