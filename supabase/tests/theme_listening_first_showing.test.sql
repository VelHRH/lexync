begin;

select plan(6);

insert into auth.users (id) values ('38500000-0000-0000-0000-000000000001');
insert into public.theme_access (learner_id) values ('38500000-0000-0000-0000-000000000001');

create temporary table asked_questions (
  library_name text,
  lesson_id uuid,
  sense_id uuid,
  question_type text,
  first_showing boolean
) on commit drop;
grant all on asked_questions to authenticated;

set local role authenticated;
select set_config('app.lesson_min_questions', '8', true);
select set_config('app.lesson_max_questions', '8', true);
select set_config('request.jwt.claim.sub', '38500000-0000-0000-0000-000000000001', true);

select public.create_learning_language('es');
select set_config('test.ll', (select id::text from public.learning_languages where learner_id = auth.uid()), true);
select public.capture_learning_language_entry(current_setting('test.ll')::uuid, 'en', 'casa', 'house');
select set_config('test.ordinary', (select id::text from public.libraries where learner_id = auth.uid()), true);

select set_config('test.created', public.create_theme(
  current_setting('test.ll')::uuid,
  'travel',
  'Travel',
  'general_topic',
  '{"subtopic":"Airports","step":1}',
  (select jsonb_agg(jsonb_build_object('expression', 'tema' || word, 'translation', 'theme ' || word)) from generate_series(1, 8) as word)
)::text, true);
select set_config('test.theme', current_setting('test.created')::jsonb -> 'theme' ->> 'id', true);
select set_config('test.theme_library', current_setting('test.created')::jsonb -> 'theme' ->> 'libraryId', true);
select set_config('test.theme_lesson', current_setting('test.created')::jsonb -> 'lesson' ->> 'id', true);

select is(
  public.attach_theme_audio_clips(
    current_setting('test.theme')::uuid,
    (
      select jsonb_agg(jsonb_build_object(
        'entryId', entries.id,
        'path', entries.learner_id::text || '/' || entries.learning_language_id::text || '/' || entries.id::text || '/clip.wav',
        'durationMs', 700
      ))
      from public.learning_vocabulary_entries as entries
      where entries.library_id = current_setting('test.theme_library')::uuid
    )
  ),
  8,
  'every word of the first Theme Lesson receives its Audio Clip after the Lesson opened'
);

select is(
  (select count(*) from public.lesson_questions where lesson_id = current_setting('test.theme_lesson')::uuid and question_type = 'listening'),
  0::bigint,
  'an Audio Clip that arrives during a Lesson never turns its questions into Listening questions'
);

insert into asked_questions
select 'theme', lesson_id, sense_id, question_type, true
from public.lesson_questions
where lesson_id = current_setting('test.theme_lesson')::uuid;
select public.discard_lesson(current_setting('test.theme_lesson')::uuid);

create function pg_temp.ask_new_words(p_library_name text, p_library_id uuid, p_rounds integer)
returns void
language plpgsql
as $$
declare
  started_id uuid;
begin
  for round in 1..p_rounds loop
    perform public.capture_learning_language_entry(
      current_setting('test.ll')::uuid, 'en',
      p_library_name || 'nuevo' || round || 'n' || word,
      p_library_name || ' new ' || round || ' ' || word,
      null, null, false, null, p_library_id
    )
    from generate_series(1, 4) as word;

    perform public.set_vocabulary_entry_audio_clip(
      entries.id,
      entries.learner_id::text || '/' || entries.learning_language_id::text || '/' || entries.id::text || '/clip.wav',
      700
    )
    from public.learning_vocabulary_entries as entries
    where entries.library_id = p_library_id
      and entries.audio_clip_path is null;

    if (select count(*) from public.learning_vocabulary_entries where library_id = p_library_id) < 8 then
      continue;
    end if;

    started_id := (public.start_or_resume_vocabulary_lesson(current_setting('test.ll')::uuid, null, p_library_id) ->> 'id')::uuid;
    insert into asked_questions
    select
      p_library_name,
      questions.lesson_id,
      questions.sense_id,
      questions.question_type,
      not exists (select 1 from asked_questions as earlier where earlier.sense_id = questions.sense_id)
    from public.lesson_questions as questions
    where questions.lesson_id = started_id;
    perform public.discard_lesson(started_id);
  end loop;
end;
$$;

select pg_temp.ask_new_words('theme', current_setting('test.theme_library')::uuid, 12);
select pg_temp.ask_new_words('ordinary', current_setting('test.ordinary')::uuid, 12);

select ok(
  (select count(*) from asked_questions where library_name = 'theme' and first_showing) >= 50,
  'the Theme Lessons show many words for the first time'
);
select is(
  (select count(*) from asked_questions where library_name = 'theme' and first_showing and question_type = 'listening'),
  0::bigint,
  'a Sense in a Theme Library is never a Listening question the first time it is shown'
);
select ok(
  (select count(*) from asked_questions where library_name = 'theme' and not first_showing and question_type = 'listening') > 0,
  'a Sense in a Theme Library shown before can be a Listening question'
);
select ok(
  (select count(*) from asked_questions where library_name = 'ordinary' and first_showing and question_type = 'listening') > 0,
  'a Sense outside Theme Libraries can be a Listening question the first time it is shown'
);

select * from finish();
rollback;
