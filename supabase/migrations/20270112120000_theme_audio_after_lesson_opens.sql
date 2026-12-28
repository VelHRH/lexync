do $$
declare
  definition text;
  patched text;
begin
  definition := pg_get_functiondef('public.start_vocabulary_lesson(uuid,uuid,uuid,boolean)'::regprocedure);
  patched := replace(definition,
    $old$  update pg_temp.lesson_selected_senses
  set is_listening = true
  where has_audio_clip
    and not is_cloze
    and random() < 1.0 / 3;$old$,
    $new$  update pg_temp.lesson_selected_senses as selected
  set is_listening = true
  where selected.has_audio_clip
    and not selected.is_cloze
    and random() < 1.0 / 3
    and (
      exists (
        select 1
        from public.sense_lesson_showings as showings
        where showings.sense_id = selected.sense_id
          and showings.learner_id = current_learner_id
      )
      or not exists (
        select 1
        from public.vocabulary_entries as bridge
        join public.learning_vocabulary_entries as entries
          on entries.id = bridge.learning_vocabulary_entry_id
          and entries.learner_id = bridge.learner_id
        join public.themes
          on themes.library_id = entries.library_id
          and themes.learner_id = entries.learner_id
        where bridge.id = selected.vocabulary_entry_id
          and bridge.learner_id = current_learner_id
      )
    );$new$);
  if patched = definition then
    raise exception 'start_vocabulary_lesson could not be patched for first showings in a Theme.';
  end if;
  execute patched;
end;
$$;

create or replace function public.attach_theme_audio_clips(p_theme_id uuid, p_clips jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := (select auth.uid());
  theme_library_id uuid;
  attached_count integer;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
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
  select count(*) into attached_count from attached;

  return attached_count;
end;
$$;

select cron.schedule(
  'queue-unreferenced-audio-clip-objects',
  '17 * * * *',
  'select public.queue_unreferenced_audio_clip_objects()'
);

create or replace function public.stop_synthesising_edited_example()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.theme_example_audio_clip_syntheses
  where example_id = new.id;
  return null;
end;
$$;

revoke all on function public.stop_synthesising_edited_example() from public, anon, authenticated;

create trigger stop_synthesising_edited_example
after update of text on public.examples
for each row
when (old.text is distinct from new.text)
execute function public.stop_synthesising_edited_example();
