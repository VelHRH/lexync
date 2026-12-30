create or replace function public.lesson_scope_includes(
  p_collection_id uuid,
  p_library_id uuid,
  p_learning_vocabulary_entry_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_collection_id is null and p_library_id is null then not exists (
      select 1
      from public.learning_vocabulary_entries
      join public.themes
        on themes.library_id = learning_vocabulary_entries.library_id
      where learning_vocabulary_entries.id = p_learning_vocabulary_entry_id
    )
    else public.lesson_collection_includes(p_collection_id, p_learning_vocabulary_entry_id)
      and (
        p_library_id is null or exists (
          select 1
          from public.learning_vocabulary_entries
          where learning_vocabulary_entries.id = p_learning_vocabulary_entry_id
            and learning_vocabulary_entries.library_id = p_library_id
        )
      )
  end;
$$;

create or replace function public.vocabulary_lesson_eligible_sense_count(
  p_learning_language_id uuid,
  p_collection_id uuid default null
)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  perform 1
  from public.learning_languages
  where id = p_learning_language_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Learning Language is unavailable.';
  end if;

  return public.lesson_eligible_sense_count(
    current_learner_id,
    p_learning_language_id,
    p_collection_id,
    null,
    public.include_learned_senses(),
    null
  );
end;
$$;
