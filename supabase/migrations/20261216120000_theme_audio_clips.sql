insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vocabulary-audio-clips', 'vocabulary-audio-clips', false, 2097152, array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav']::text[])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.attach_theme_audio_clips(p_theme_id uuid, p_clips jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := (select auth.uid());
  theme_library_id uuid;
  attached_entry_ids uuid[];
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if not public.has_theme_access() then
    raise exception 'Themes are a paid feature. Theme Access is required.';
  end if;

  select library_id into theme_library_id
  from public.themes
  where id = p_theme_id
    and learner_id = current_learner_id;

  if theme_library_id is null then
    raise exception 'Theme is unavailable.';
  end if;

  if p_clips is null or jsonb_typeof(p_clips) <> 'array' then
    raise exception 'Audio Clips are required.';
  end if;

  with clips as (
    select distinct on ((clip ->> 'entryId')::uuid)
      (clip ->> 'entryId')::uuid as entry_id,
      nullif(btrim(clip ->> 'path'), '') as path,
      (clip ->> 'durationMs')::integer as duration_ms
    from jsonb_array_elements(p_clips) as clip
  ), attached as (
    update public.learning_vocabulary_entries as entries
    set audio_clip_path = clips.path,
        audio_clip_duration_ms = clips.duration_ms
    from clips
    where entries.id = clips.entry_id
      and entries.learner_id = current_learner_id
      and entries.library_id = theme_library_id
      and entries.audio_clip_path is null
      and clips.path is not null
      and clips.duration_ms > 0
    returning entries.id
  )
  select coalesce(array_agg(id), '{}') into attached_entry_ids from attached;

  update public.lesson_questions as questions
  set question_type = 'listening'
  from public.lessons, public.vocabulary_entries as bridge
  where lessons.id = questions.lesson_id
    and lessons.learner_id = current_learner_id
    and lessons.library_id = theme_library_id
    and lessons.status = 'active'
    and questions.learner_id = current_learner_id
    and questions.question_type = 'translation'
    and questions.direction = 'recognition'
    and questions.selected_answer is null
    and bridge.id = questions.vocabulary_entry_id
    and bridge.learner_id = current_learner_id
    and bridge.learning_vocabulary_entry_id = any(attached_entry_ids)
    and random() < 1.0 / 3;

  return cardinality(attached_entry_ids);
end;
$$;

revoke all on function public.attach_theme_audio_clips(uuid, jsonb) from public, anon;
grant execute on function public.attach_theme_audio_clips(uuid, jsonb) to authenticated;
