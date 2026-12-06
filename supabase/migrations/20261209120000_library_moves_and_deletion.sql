create or replace function public.move_vocabulary_entry_to_library(p_learning_vocabulary_entry_id uuid, p_library_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  selected_entry public.learning_vocabulary_entries%rowtype;
  target_library public.libraries%rowtype;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  select * into selected_entry
  from public.learning_vocabulary_entries
  where id = p_learning_vocabulary_entry_id
    and learner_id = current_learner_id
  for update;

  if not found then
    raise exception 'Vocabulary Entry is unavailable.';
  end if;

  select * into target_library
  from public.libraries
  where id = p_library_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Library is unavailable.';
  end if;

  if target_library.learning_language_id <> selected_entry.learning_language_id then
    raise exception 'Choose a Library of the same Learning Language.';
  end if;

  if target_library.id = selected_entry.library_id then
    raise exception 'The Vocabulary Entry is already in this Library.';
  end if;

  if exists (
    select 1
    from public.learning_vocabulary_entries
    where library_id = target_library.id
      and expression_identity = selected_entry.expression_identity
  ) then
    raise exception '“%” already has “%”. Edit or delete that Vocabulary Entry first.', target_library.name, selected_entry.expression;
  end if;

  delete from public.collection_memberships
  where learning_vocabulary_entry_id = selected_entry.id;

  update public.learning_vocabulary_entries
  set library_id = target_library.id
  where id = selected_entry.id;
end;
$$;

revoke all on function public.move_vocabulary_entry_to_library(uuid, uuid) from public, anon;
grant execute on function public.move_vocabulary_entry_to_library(uuid, uuid) to authenticated;

create or replace function public.delete_library(p_library_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  selected_library public.libraries%rowtype;
  deleted_entry_count bigint;
  released_audio_clip_paths text[];
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  select * into selected_library
  from public.libraries
  where id = p_library_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Library is unavailable.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('library:' || current_learner_id::text || selected_library.learning_language_id::text, 0));

  if not exists (
    select 1
    from public.libraries
    where learner_id = current_learner_id
      and learning_language_id = selected_library.learning_language_id
      and id <> selected_library.id
  ) then
    raise exception 'Your last Library in a Learning Language cannot be deleted.';
  end if;

  select
    count(*) filter (where exists (
      select 1
      from public.vocabulary_entries
      where vocabulary_entries.learning_vocabulary_entry_id = learning_vocabulary_entries.id
    )),
    coalesce(array_agg(audio_clip_path) filter (where audio_clip_path is not null and shared_audio_entry_id is null), '{}')
  into deleted_entry_count, released_audio_clip_paths
  from public.learning_vocabulary_entries
  where library_id = selected_library.id;

  delete from public.libraries where id = selected_library.id;

  if selected_library.is_default then
    update public.libraries
    set is_default = true,
        updated_at = now()
    where id = (
      select id
      from public.libraries
      where learner_id = current_learner_id
        and learning_language_id = selected_library.learning_language_id
        and answer_language_tag = selected_library.answer_language_tag
      order by created_at, id
      limit 1
    );
  end if;

  return jsonb_build_object(
    'deleted_entry_count', deleted_entry_count,
    'released_audio_clip_paths', to_jsonb(released_audio_clip_paths)
  );
end;
$$;

revoke all on function public.delete_library(uuid) from public, anon;
grant execute on function public.delete_library(uuid) to authenticated;
