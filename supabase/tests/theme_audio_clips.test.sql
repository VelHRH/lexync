begin;

select plan(14);

insert into auth.users (id)
values
  ('e5e5e5e5-e5e5-e5e5-e5e5-e5e5e5e5e5e5'),
  ('f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6');

insert into public.theme_access (learner_id)
values ('e5e5e5e5-e5e5-e5e5-e5e5-e5e5e5e5e5e5');

select is(
  (select 'audio/wav' = any(allowed_mime_types) from storage.buckets where id = 'vocabulary-audio-clips'),
  true,
  'the Audio Clip bucket accepts synthesised WAV clips'
);

create temporary table theme_entries on commit drop as
select jsonb_agg(jsonb_build_object(
  'expression', expression,
  'translation', translation,
  'example', 'Una frase con ' || expression || '.',
  'exampleTranslation', 'A sentence with ' || translation || '.'
) order by ordinal) as entries
from (values
  (1, 'maleta', 'suitcase'),
  (2, 'vuelo', 'flight'),
  (3, 'billete', 'ticket'),
  (4, 'frontera', 'border'),
  (5, 'equipaje', 'luggage'),
  (6, 'aduana', 'customs'),
  (7, 'pasaporte', 'passport'),
  (8, 'andén', 'platform')
) as words(ordinal, expression, translation);
grant select on theme_entries to authenticated;

create temporary table generated_questions (
  round integer,
  question_type text,
  direction text,
  prompt text,
  expression text,
  has_audio_clip boolean,
  answered_before_attach boolean
) on commit drop;
grant all on generated_questions to authenticated;

set local role authenticated;
select set_config('app.lesson_min_questions', '8', true);
select set_config('app.lesson_max_questions', '8', true);
select set_config('request.jwt.claim.sub', 'e5e5e5e5-e5e5-e5e5-e5e5-e5e5e5e5e5e5', true);

select public.create_learning_language('es');
select set_config('test.ll', (select id::text from public.learning_languages where learner_id = auth.uid()), true);
select public.capture_learning_language_entry(current_setting('test.ll')::uuid, 'en', 'casa', 'house');

select set_config('test.theme', (public.create_theme(
  current_setting('test.ll')::uuid,
  'travel',
  'Travel',
  'general_topic',
  '{"subtopic":"Airports","step":1}',
  (select entries from theme_entries)
) -> 'theme' ->> 'id'), true);
select set_config('test.library', (select library_id::text from public.themes where id = current_setting('test.theme')::uuid), true);

create function pg_temp.clip_for(p_expression text)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'entryId', entries.id,
    'path', entries.learner_id::text || '/' || entries.learning_language_id::text || '/' || entries.id::text || '/' || gen_random_uuid()::text || '.wav',
    'durationMs', 700
  )
  from public.learning_vocabulary_entries as entries
  where entries.learner_id = auth.uid()
    and entries.expression = p_expression;
$$;

create function pg_temp.theme_clips(p_except text default null)
returns jsonb
language sql
as $$
  select jsonb_agg(pg_temp.clip_for(entries.expression))
  from public.learning_vocabulary_entries as entries
  where entries.library_id = current_setting('test.library')::uuid
    and entries.expression is distinct from p_except;
$$;

select public.set_vocabulary_entry_audio_clip(
  (select id from public.learning_vocabulary_entries where expression = 'maleta' and learner_id = auth.uid()),
  (pg_temp.clip_for('maleta') ->> 'path'),
  1200
);
select set_config('test.recorded_path', (select audio_clip_path from public.learning_vocabulary_entries where expression = 'maleta' and learner_id = auth.uid()), true);

select is(
  public.attach_theme_audio_clips(
    current_setting('test.theme')::uuid,
    pg_temp.theme_clips() || jsonb_build_array(pg_temp.clip_for('casa'))
  ),
  7,
  'attaching reports how many synthesised Audio Clips were attached'
);

select is(
  (select count(*) from public.learning_vocabulary_entries where library_id = current_setting('test.library')::uuid and audio_clip_path like '%.wav' and audio_clip_duration_ms = 700),
  7::bigint,
  'every generated Vocabulary Entry without a clip receives its synthesised Audio Clip'
);

select is(
  (select audio_clip_path from public.learning_vocabulary_entries where expression = 'maleta' and learner_id = auth.uid()),
  current_setting('test.recorded_path'),
  'an Audio Clip the Vocabulary Entry already has is never replaced'
);

select is(
  (select audio_clip_path from public.learning_vocabulary_entries where expression = 'casa' and learner_id = auth.uid()),
  null,
  'a Vocabulary Entry outside the Theme Library receives no synthesised Audio Clip'
);

select lives_ok(
  format(
    $$select public.set_vocabulary_entry_audio_clip(%L, null, null)$$,
    (select id from public.learning_vocabulary_entries where expression = 'vuelo' and learner_id = auth.uid())
  ),
  'the Learner removes a synthesised Audio Clip like any Audio Clip'
);

select is(
  (select audio_clip_path from public.learning_vocabulary_entries where expression = 'vuelo' and learner_id = auth.uid()),
  null,
  'a removed synthesised Audio Clip is gone'
);

create function pg_temp.round_with_attach(p_round integer)
returns void
language plpgsql
as $$
declare
  started_lesson_id uuid;
  first_question record;
begin
  perform public.set_vocabulary_entry_audio_clip(entries.id, null, null)
  from public.learning_vocabulary_entries as entries
  where entries.library_id = current_setting('test.library')::uuid;

  started_lesson_id := (public.start_or_resume_vocabulary_lesson(current_setting('test.ll')::uuid, null, current_setting('test.library')::uuid) ->> 'id')::uuid;

  select id, correct_answer into first_question
  from public.lesson_questions
  where lesson_questions.lesson_id = started_lesson_id
  order by ordinal
  limit 1;
  perform public.submit_lesson_answer(started_lesson_id, first_question.id, first_question.correct_answer);

  perform public.attach_theme_audio_clips(current_setting('test.theme')::uuid, pg_temp.theme_clips('aduana'));

  insert into generated_questions
  select
    p_round,
    questions.question_type,
    questions.direction,
    questions.prompt,
    entries.expression,
    entries.audio_clip_path is not null,
    questions.id = first_question.id
  from public.lesson_questions as questions
  join public.vocabulary_entries as bridge on bridge.id = questions.vocabulary_entry_id and bridge.learner_id = questions.learner_id
  join public.learning_vocabulary_entries as entries on entries.id = bridge.learning_vocabulary_entry_id and entries.learner_id = bridge.learner_id
  where questions.lesson_id = started_lesson_id;

  perform public.discard_lesson(started_lesson_id);
end;
$$;

select public.discard_lesson(id) from public.lessons where learner_id = auth.uid() and status = 'active';
select pg_temp.round_with_attach(round) from generate_series(1, 40) as round;

select ok(
  (select count(*) from generated_questions where question_type = 'listening') > 0,
  'synthesised Audio Clips attached to a started Premium Lesson bring Listening questions into it'
);

select is(
  (select count(*) from generated_questions where question_type = 'listening' and (expression = 'aduana' or not has_audio_clip)),
  0::bigint,
  'a Vocabulary Entry that received no clip never becomes a Listening question'
);

select is(
  (select count(*) from generated_questions where question_type = 'listening' and answered_before_attach),
  0::bigint,
  'an already answered question is never changed'
);

select is(
  (select count(*) from generated_questions where question_type = 'listening' and (direction <> 'recognition' or prompt <> expression)),
  0::bigint,
  'a Listening question keeps the recognition Card it was built from'
);

select ok(
  (select count(*) from generated_questions where has_audio_clip and question_type = 'translation' and not answered_before_attach) > 0,
  'clipped Vocabulary Entries still produce translation questions'
);

select set_config('request.jwt.claim.sub', 'f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6', true);

select throws_ok(
  format($$select public.attach_theme_audio_clips(%L, '[]')$$, current_setting('test.theme')),
  'P0001',
  'Themes are a paid feature. Theme Access is required.',
  'a Learner without Theme Access cannot attach synthesised Audio Clips'
);

reset role;
insert into public.theme_access (learner_id) values ('f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6');
set local role authenticated;

select throws_ok(
  format($$select public.attach_theme_audio_clips(%L, '[]')$$, current_setting('test.theme')),
  'P0001',
  'Theme is unavailable.',
  'a Learner cannot attach Audio Clips to another Learner''s Theme'
);

select * from finish();
rollback;
