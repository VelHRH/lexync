begin;

select plan(35);

insert into auth.users (id, email) values
  ('39300000-0000-0000-0000-000000000001', 'owner-393@example.test'),
  ('39300000-0000-0000-0000-000000000002', 'author-393@example.test'),
  ('39300000-0000-0000-0000-000000000003', 'reader-393@example.test');
insert into public.theme_access (learner_id) values ('39300000-0000-0000-0000-000000000001');

create temporary table state (key text primary key, value uuid) on commit drop;
grant all on state to authenticated;

create function pg_temp.uuid_of(p_key text)
returns uuid
language sql
as $$
  select value from state where key = p_key;
$$;

create function pg_temp.as_learner(p_number integer)
returns void
language sql
as $$
  select set_config('request.jwt.claim.sub', '39300000-0000-0000-0000-00000000000' || p_number, true);
$$;

create function pg_temp.entry_of(p_library text, p_expression text)
returns uuid
language sql
as $$
  select id from public.learning_vocabulary_entries
  where library_id = pg_temp.uuid_of(p_library) and expression = p_expression;
$$;

create function pg_temp.page_entry(p_library text, p_expression text)
returns jsonb
language sql
as $$
  select entry
  from public.libraries
  cross join lateral jsonb_array_elements(public.library_page(libraries.learning_language_id, p_library_id => libraries.id) -> 'entries') as entry
  where libraries.id = pg_temp.uuid_of(p_library) and entry ->> 'expression' = p_expression;
$$;

create function pg_temp.content(p_library text, p_expression text)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'translations', jsonb_path_query_array(entry, '$.senses[*].translations[*].text'),
    'languages', jsonb_path_query_array(entry, '$.senses[*].translations[*].answer_language_tag'),
    'examples', jsonb_path_query_array(entry, '$.senses[*].examples[*].id'),
    'senses', jsonb_array_length(entry -> 'senses'),
    'clip', entry -> 'audio_clip_path',
    'duration', entry -> 'audio_clip_duration_ms'
  )
  from pg_temp.page_entry(p_library, p_expression) as entry;
$$;

create function pg_temp.copy_word(p_from text, p_expression text, p_to text)
returns void
language sql
as $$
  select public.copy_vocabulary_entry_to_library(pg_temp.entry_of(p_from, p_expression), pg_temp.uuid_of(p_to));
$$;

create function pg_temp.copying(p_from text, p_expression text, p_to text)
returns text
language sql
as $$
  select format('select public.copy_vocabulary_entry_to_library(%L, %L)', pg_temp.entry_of(p_from, p_expression), pg_temp.uuid_of(p_to));
$$;

create function pg_temp.new_library(p_key text)
returns void
language sql
as $$
  insert into state
  select p_key, (public.create_library(pg_temp.uuid_of('language'), p_key, 'en') ->> 'id')::uuid;
$$;

create function pg_temp.record(p_library text, p_expression text, p_name text)
returns text
language sql
as $$
  select public.set_vocabulary_entry_audio_clip(id, learner_id || '/' || learning_language_id || '/' || id || '/' || p_name, 900)
  from public.learning_vocabulary_entries
  where id = pg_temp.entry_of(p_library, p_expression);
  select learner_id || '/' || learning_language_id || '/' || id || '/' || p_name
  from public.learning_vocabulary_entries
  where id = pg_temp.entry_of(p_library, p_expression);
$$;

create function pg_temp.clip(p_library text, p_expression text)
returns text
language sql
as $$
  select audio_clip_path from public.learning_vocabulary_entries where id = pg_temp.entry_of(p_library, p_expression);
$$;

create function pg_temp.delete_word(p_library text, p_expression text)
returns void
language sql
as $$
  select public.delete_vocabulary_entry(id)
  from public.vocabulary_entries
  where learning_vocabulary_entry_id = pg_temp.entry_of(p_library, p_expression);
$$;

create function pg_temp.deletion_queued(p_path text)
returns boolean
language sql
security definer
as $$
  select exists (
    select 1 from public.audio_clip_object_deletions where path = p_path
  );
$$;

create function pg_temp.store_object(p_path text)
returns void
language sql
security definer
as $$
  insert into storage.objects (bucket_id, name) values ('vocabulary-audio-clips', p_path);
$$;

create function pg_temp.can_read(p_path text)
returns boolean
language sql
as $$
  select exists (select 1 from storage.objects where bucket_id = 'vocabulary-audio-clips' and name = p_path);
$$;

create function pg_temp.answer_first_question(p_lesson_id uuid)
returns text
language plpgsql
security definer
as $$
declare
  question record;
begin
  select lesson_questions.id, lesson_questions.correct_answer, vocabulary_entries.expression into question
  from public.lesson_questions
  join public.vocabulary_entries on vocabulary_entries.id = lesson_questions.vocabulary_entry_id
  where lesson_questions.lesson_id = p_lesson_id
    and vocabulary_entries.expression not in ('vuelo', 'billete')
  order by lesson_questions.id
  limit 1;
  perform public.submit_lesson_answer(p_lesson_id, question.id, question.correct_answer);
  return question.expression;
end;
$$;

set local role authenticated;

select pg_temp.as_learner(2);
select public.create_learning_language('es');
insert into state select 'language', id from public.learning_languages where learner_id = auth.uid();
select pg_temp.new_library('source');
select public.capture_learning_language_entry(pg_temp.uuid_of('language'), 'en', word, word || ' meaning', null, null, false, null, pg_temp.uuid_of('source'))
from unnest(array['mar', 'sol', 'pan', 'sal', 'luz', 'voz', 'pez', 'rey', 'ley', 'flor']) as word;
insert into state values ('author word', pg_temp.entry_of('source', 'mar'));
select pg_temp.record('source', 'mar', 'first.webm');
select public.publish_library(pg_temp.uuid_of('source'));
delete from state where key = 'language';

select pg_temp.as_learner(1);
select set_config('app.lesson_sense_pause_in_practice', '0', true);
select set_config('app.lesson_sense_pause_new_or_learned', '0', true);
select public.create_learning_language('es');
insert into state select 'language', id from public.learning_languages where learner_id = auth.uid();
select pg_temp.new_library('ordinary');
select pg_temp.new_library('work');

create temporary table theme on commit drop as
select public.create_theme(
  pg_temp.uuid_of('language'), 'Travel', 'Travel', 'general_topic', '{"subtopic":"Start","step":1}',
  (select jsonb_agg(jsonb_build_object('expression', word, 'translation', word || ' meaning', 'example', 'Una frase con ' || word || '.'))
   from unnest(array['maleta', 'vuelo', 'billete', 'frontera', 'equipaje', 'aduana', 'pasaporte', 'andén']) as word)
) as created;
insert into state
select 'theme', (created -> 'theme' ->> 'libraryId')::uuid from theme
union all
select 'lesson', (created -> 'lesson' ->> 'id')::uuid from theme;

create temporary table practised on commit drop as
select pg_temp.answer_first_question(pg_temp.uuid_of('lesson')) as expression;

select public.capture_learning_language_entry(pg_temp.uuid_of('language'), 'en', expression, 'second meaning', 'Otra frase.', null, true, 'Another sentence.', pg_temp.uuid_of('theme')) from practised;
select public.capture_learning_language_entry(pg_temp.uuid_of('language'), 'uk', expression, 'значення', null, null, true, null, pg_temp.uuid_of('theme')) from practised;
select pg_temp.record('theme', expression, 'word.webm') from practised;
select public.add_collection_membership(
  (public.create_collection(pg_temp.uuid_of('language'), 'Packing', pg_temp.uuid_of('theme')) ->> 'id')::uuid,
  pg_temp.entry_of('theme', expression)
) from practised;

create temporary table original on commit drop as
select pg_temp.page_entry('theme', expression) as entry from practised;

select is((select entry ->> 'progress_state' from original), 'in_practice', 'the word to copy has progress');
select lives_ok((select pg_temp.copying('theme', expression, 'ordinary') from practised), 'a word is copied out of a Theme');
select is(
  (select pg_temp.page_entry('theme', expression) from practised),
  (select entry from original),
  'the original keeps its content, progress and Collections'
);
select ok(
  (select (pg_temp.content('theme', expression) ->> 'senses')::integer >= 2
    and pg_temp.content('theme', expression) -> 'languages' ? 'uk'
    and jsonb_array_length(pg_temp.content('theme', expression) -> 'examples') = 2
    and pg_temp.content('theme', expression) ->> 'clip' is not null from practised),
  'the copied word has several Senses, Answer Languages and Examples, and an Audio Clip'
);
select is(
  (select pg_temp.content('ordinary', expression) from practised),
  (select pg_temp.content('theme', expression) from practised),
  'the Copied Entry has the same Senses, Translations, Examples and Audio Clip, in the same order'
);
select is(
  (select pg_temp.page_entry('ordinary', expression) ->> 'progress_state' from practised),
  'new',
  'the Copied Entry starts without progress'
);
select is(
  (select pg_temp.page_entry('ordinary', expression) -> 'collection_ids' from practised),
  '[]'::jsonb,
  'the Copied Entry joins no Collection'
);

select public.discard_lesson(pg_temp.uuid_of('lesson'));
select pg_temp.copy_word('theme', word, 'ordinary')
from unnest(array['maleta', 'vuelo', 'billete', 'frontera', 'equipaje', 'aduana', 'pasaporte', 'andén']) as word
where word <> (select expression from practised);
select lives_ok(
  format('select public.start_or_resume_vocabulary_lesson(%L)', pg_temp.uuid_of('language')),
  'Copied Entries of Theme words are practised in language-wide Vocabulary Lessons'
);
select public.discard_lesson(id) from public.lessons where learner_id = auth.uid() and status = 'active';
select is(
  (select count(*) from public.learning_vocabulary_entries where library_id = pg_temp.uuid_of('theme')),
  8::bigint,
  'every word is still in the Theme'
);

select throws_ok(
  pg_temp.copying('theme', 'vuelo', 'ordinary'),
  'P0001',
  '“ordinary” already has “vuelo”. Edit or delete that Vocabulary Entry first.',
  'copying into a Library that has the Expression is refused'
);
select public.capture_learning_language_entry(pg_temp.uuid_of('language'), 'en', 'casa', 'house', null, null, false, null, pg_temp.uuid_of('work'));
select throws_ok(
  pg_temp.copying('work', 'casa', 'theme'),
  'P0001',
  '“Travel” belongs to a Theme, and words cannot be copied into a Theme. Choose another Library.',
  'copying into a Theme is refused'
);
select public.create_learning_language('pt');
insert into state select 'portuguese', (public.create_library(id, 'Portuguese', 'en') ->> 'id')::uuid
from public.learning_languages where learner_id = auth.uid() and language_tag = 'pt';
select throws_ok(
  pg_temp.copying('work', 'casa', 'portuguese'),
  'P0001',
  'Choose a Library of the same Learning Language.',
  'copying into another Learning Language is refused'
);
select throws_ok(pg_temp.copying('work', 'casa', 'source'), 'P0001', 'Library is unavailable.', 'copying into another Learner''s Library is refused');
select throws_ok(
  format('select public.copy_vocabulary_entry_to_library(%L, %L)', pg_temp.uuid_of('author word'), pg_temp.uuid_of('work')),
  'P0001',
  'Vocabulary Entry is unavailable.',
  'copying another Learner''s word is refused'
);

select pg_temp.copy_word('ordinary', 'vuelo', 'work');
select public.update_vocabulary_entry(
  (select id from public.vocabulary_entries where learning_vocabulary_entry_id = pg_temp.entry_of('ordinary', 'vuelo') limit 1),
  'vuelo',
  '[{"translations": [{"text": "changed"}]}]'
);
select is(pg_temp.content('work', 'vuelo') -> 'translations' ->> 0, 'vuelo meaning', 'editing one entry leaves the Senses of the other');
select ok(jsonb_array_length(pg_temp.content('work', 'vuelo') -> 'examples') = 1, 'unlinking an Example from one entry keeps it on the other');
select pg_temp.delete_word('ordinary', 'vuelo');
select is(
  pg_temp.content('work', 'vuelo') -> 'translations' ->> 0,
  'vuelo meaning',
  'deleting one entry leaves the other'
);

create temporary table clips (key text primary key, path text) on commit drop;
grant all on clips to authenticated;
insert into clips values ('first', pg_temp.record('work', 'casa', 'first.webm'));
select pg_temp.store_object(path) from clips where key = 'first';
select pg_temp.copy_word('work', 'casa', 'ordinary');
insert into clips values ('second', pg_temp.record('work', 'casa', 'second.webm'));
select pg_temp.store_object(path) from clips where key = 'second';
select is(pg_temp.clip('ordinary', 'casa'), (select path from clips where key = 'first'), 'replacing the original''s Audio Clip leaves the copy''s');
select ok(not pg_temp.deletion_queued((select path from clips where key = 'first')), 'a recording the copy still uses stays in storage');

select pg_temp.delete_word('work', 'casa');
select ok(pg_temp.deletion_queued((select path from clips where key = 'second')), 'a recording only the deleted entry used leaves storage');
select ok(pg_temp.can_read((select path from clips where key = 'first')), 'the copy''s Audio Clip can be played after the original is deleted');
select pg_temp.as_learner(3);
select ok(not pg_temp.can_read((select path from clips where key = 'first')), 'another Learner cannot play it');
select pg_temp.as_learner(1);

select pg_temp.copy_word('ordinary', 'casa', 'work');
select public.set_vocabulary_entry_audio_clip(pg_temp.entry_of('work', 'casa'), null, null);
select is(pg_temp.clip('ordinary', 'casa'), (select path from clips where key = 'first'), 'removing a copy''s Audio Clip leaves the other entry''s');
insert into clips values ('third', pg_temp.record('work', 'casa', 'third.webm'));
select is(pg_temp.clip('work', 'casa'), (select path from clips where key = 'third'), 'a Copied Entry takes a recording of its own');
select public.set_vocabulary_entry_audio_clip(pg_temp.entry_of('ordinary', 'casa'), null, null);
select ok(pg_temp.deletion_queued((select path from clips where key = 'first')), 'the recording leaves storage once no entry uses it');

select pg_temp.new_library('temporary');
select pg_temp.copy_word('work', 'casa', 'temporary');
select public.delete_library(pg_temp.uuid_of('work'));
select ok(
  pg_temp.clip('temporary', 'casa') = (select path from clips where key = 'third')
    and not pg_temp.deletion_queued((select path from clips where key = 'third')),
  'deleting the original''s Library keeps the copy''s Audio Clip'
);
select public.delete_library(pg_temp.uuid_of('temporary'));
select ok(pg_temp.deletion_queued((select path from clips where key = 'third')), 'deleting the last Library that used it removes the recording');

select pg_temp.new_library('mine');
insert into state select 'copy', (public.add_published_library(pg_temp.uuid_of('source')) ->> 'id')::uuid;
select pg_temp.copy_word('copy', 'mar', 'mine');
select pg_temp.copy_word('copy', 'sol', 'mine');
select is(
  pg_temp.clip('mine', 'mar'),
  pg_temp.clip('copy', 'mar'),
  'a copy of a Library Copy''s word plays the author''s Audio Clip'
);
select pg_temp.as_learner(2);
insert into clips values ('author', pg_temp.record('source', 'mar', 'second.webm'));
select pg_temp.as_learner(1);
select is(pg_temp.clip('mine', 'mar'), (select path from clips where key = 'author'), 'it follows the author''s new recording');
select pg_temp.record('copy', 'mar', 'own.webm');
select is(pg_temp.clip('mine', 'mar'), (select path from clips where key = 'author'), 'recording on the Library Copy''s word does not stop the copy following');

select public.capture_learning_language_entry(pg_temp.uuid_of('language'), 'en', 'propia' || n, 'own ' || n, null, null, false, null, pg_temp.uuid_of('mine'))
from generate_series(1, 9) as n;
select is(
  public.library_sharing(pg_temp.uuid_of('mine')) - 'untranslated_entry_count' - 'lyric_example_count',
  '{"entry_count": 11, "shared_entry_count": 9, "copied_entry_count": 2}'::jsonb,
  'a Copied Entry of a Library Copy''s word is never shared'
);

reset role;
update public.examples set quotes_lyrics = true where learner_id = '39300000-0000-0000-0000-000000000001' and text = 'Una frase con billete.';
set local role authenticated;
select pg_temp.copy_word('theme', 'billete', 'mine');
select public.publish_library(pg_temp.uuid_of('mine'));
select pg_temp.as_learner(3);
create temporary table shared on commit drop as
select entry from jsonb_array_elements(public.preview_published_library(pg_temp.uuid_of('mine')) -> 'entries') as entry;
select is(
  (select jsonb_path_query_array(entry, '$.senses[*].translations[*]') from shared where entry ->> 'expression' = 'billete'),
  '["billete meaning"]'::jsonb,
  'a Copied Entry of a music artist Theme''s word is shared'
);
select is(
  (select jsonb_path_query_array(entry, '$.senses[*].examples[*]') from shared where entry ->> 'expression' = 'billete'),
  '[]'::jsonb,
  'its lyric line is not'
);
select ok(not exists (select 1 from shared where entry ->> 'expression' in ('mar', 'sol')), 'other Learners never see the Library Copy''s words');

reset role;
select ok(
  not has_function_privilege('anon', 'public.copy_vocabulary_entry_to_library(uuid, uuid, uuid, text)', 'execute'),
  'copying is closed to visitors'
);

select * from finish();
rollback;
