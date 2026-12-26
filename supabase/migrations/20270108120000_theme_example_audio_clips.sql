create table public.theme_example_audio_clip_syntheses (
  example_id uuid primary key references public.examples(id) on delete cascade,
  theme_id uuid not null references public.themes(id) on delete cascade,
  learner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index theme_example_audio_clip_syntheses_theme on public.theme_example_audio_clip_syntheses (theme_id);

alter table public.theme_example_audio_clip_syntheses enable row level security;
revoke all on public.theme_example_audio_clip_syntheses from public, anon, authenticated;

create or replace function public.resolve_example(p_learner_id uuid, p_learning_language_id uuid, p_text text, OUT resolved_example_id uuid, OUT example_reused boolean)
 RETURNS record
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  synthesising_theme_id uuid := nullif(current_setting('lexync.synthesising_theme_id', true), '')::uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(
    'example:' || p_learner_id::text || p_learning_language_id::text || public.example_identity(p_text),
    0
  ));

  select examples.id into resolved_example_id
  from public.examples
  where examples.learner_id = p_learner_id
    and public.example_identity(examples.text) = public.example_identity(p_text)
    and exists (
      select 1
      from public.sense_examples
      join public.senses
        on senses.id = sense_examples.sense_id
        and senses.learner_id = sense_examples.learner_id
      join public.vocabulary_entries
        on vocabulary_entries.id = senses.vocabulary_entry_id
        and vocabulary_entries.learner_id = senses.learner_id
      where sense_examples.example_id = examples.id
        and sense_examples.learner_id = p_learner_id
        and vocabulary_entries.learning_language_id = p_learning_language_id
    )
  order by examples.created_at, examples.id
  limit 1;

  example_reused := resolved_example_id is not null;

  if not example_reused then
    insert into public.examples (learner_id, text)
    values (p_learner_id, p_text)
    returning id into resolved_example_id;

    if synthesising_theme_id is not null then
      insert into public.theme_example_audio_clip_syntheses (example_id, theme_id, learner_id)
      select resolved_example_id, themes.id, themes.learner_id
      from public.themes
      where themes.id = synthesising_theme_id
        and themes.learner_id = p_learner_id
      on conflict do nothing;
    end if;
  end if;
end;
$function$;

do $$
declare
  definition text;
  patched text;
begin
  definition := pg_get_functiondef('public.create_theme(uuid,text,text,text,jsonb,jsonb,jsonb)'::regprocedure);
  patched := replace(
    replace(definition,
      $old$  for generated_entry in select value from jsonb_array_elements(p_entries)$old$,
      $new$  perform set_config('lexync.synthesising_theme_id', created_theme.id::text, true);

  for generated_entry in select value from jsonb_array_elements(p_entries)$new$),
    $old$  lesson := public.start_or_resume_vocabulary_lesson(p_learning_language_id, null, created_library_id);$old$,
    $new$  perform set_config('lexync.synthesising_theme_id', '', true);

  lesson := public.start_or_resume_vocabulary_lesson(p_learning_language_id, null, created_library_id);$new$);
  if (length(patched) - length(replace(patched, 'lexync.synthesising_theme_id', ''))) / length('lexync.synthesising_theme_id') <> 2 then
    raise exception 'create_theme could not be patched for Example synthesis.';
  end if;
  execute patched;

  definition := pg_get_functiondef('public.continue_theme(uuid,jsonb,jsonb,jsonb)'::regprocedure);
  patched := replace(
    replace(definition,
      $old$    for generated_entry in select value from jsonb_array_elements(p_entries)$old$,
      $new$    perform set_config('lexync.synthesising_theme_id', selected_theme.id::text, true);

    for generated_entry in select value from jsonb_array_elements(p_entries)$new$),
    $old$    update public.themes
    set source_position = p_source_position,$old$,
    $new$    perform set_config('lexync.synthesising_theme_id', '', true);

    update public.themes
    set source_position = p_source_position,$new$);
  if (length(patched) - length(replace(patched, 'lexync.synthesising_theme_id', ''))) / length('lexync.synthesising_theme_id') <> 2 then
    raise exception 'continue_theme could not be patched for Example synthesis.';
  end if;
  execute patched;
end;
$$;

create or replace function public.pending_theme_example_audio_clips(p_theme_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := (select auth.uid());
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if not exists (select 1 from public.themes where id = p_theme_id and learner_id = current_learner_id) then
    raise exception 'Theme is unavailable.';
  end if;

  return (
    select coalesce(jsonb_agg(jsonb_build_object('exampleId', examples.id, 'text', examples.text) order by syntheses.created_at, examples.id), '[]'::jsonb)
    from public.theme_example_audio_clip_syntheses as syntheses
    join public.examples
      on examples.id = syntheses.example_id
      and examples.learner_id = syntheses.learner_id
    where syntheses.theme_id = p_theme_id
      and syntheses.learner_id = current_learner_id
      and examples.audio_clip_path is null
  );
end;
$$;

revoke all on function public.pending_theme_example_audio_clips(uuid) from public, anon;
grant execute on function public.pending_theme_example_audio_clips(uuid) to authenticated;

create or replace function public.attach_theme_example_audio_clips(p_theme_id uuid, p_clips jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := (select auth.uid());
  attached_count integer;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if not exists (select 1 from public.themes where id = p_theme_id and learner_id = current_learner_id) then
    raise exception 'Theme is unavailable.';
  end if;

  if p_clips is null or jsonb_typeof(p_clips) <> 'array' then
    raise exception 'Audio Clips are required.';
  end if;

  with attempted as (
    select distinct on (syntheses.example_id)
      syntheses.example_id,
      nullif(btrim(clip ->> 'path'), '') as path,
      (clip ->> 'durationMs')::integer as duration_ms
    from jsonb_array_elements(p_clips) as clip
    join public.theme_example_audio_clip_syntheses as syntheses
      on syntheses.example_id::text = clip ->> 'exampleId'
      and syntheses.theme_id = p_theme_id
      and syntheses.learner_id = current_learner_id
  ), cleared as (
    delete from public.theme_example_audio_clip_syntheses as syntheses
    using attempted
    where syntheses.example_id = attempted.example_id
  ), attached as (
    update public.examples
    set audio_clip_path = attempted.path,
        audio_clip_duration_ms = attempted.duration_ms
    from attempted
    where examples.id = attempted.example_id
      and examples.learner_id = current_learner_id
      and examples.audio_clip_path is null
      and attempted.duration_ms > 0
      and attempted.path like current_learner_id::text || '/examples/' || examples.id::text || '/%'
    returning examples.id
  )
  select count(*) into attached_count from attached;

  return attached_count;
end;
$$;

revoke all on function public.attach_theme_example_audio_clips(uuid, jsonb) from public, anon;
grant execute on function public.attach_theme_example_audio_clips(uuid, jsonb) to authenticated;

create or replace function public.remove_example_audio_clip(p_example_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := (select auth.uid());
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  update public.examples
  set audio_clip_path = null,
      audio_clip_duration_ms = null
  where id = p_example_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Example is unavailable.';
  end if;

  delete from public.theme_example_audio_clip_syntheses
  where example_id = p_example_id
    and learner_id = current_learner_id;
end;
$$;
