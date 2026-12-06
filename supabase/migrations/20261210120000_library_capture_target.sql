create or replace function public.set_default_library(p_library_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  selected_library public.libraries%rowtype;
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

  update public.libraries
  set is_default = false,
      updated_at = now()
  where learner_id = current_learner_id
    and learning_language_id = selected_library.learning_language_id
    and answer_language_tag = selected_library.answer_language_tag
    and is_default
    and id <> selected_library.id;

  update public.libraries
  set is_default = true,
      updated_at = now()
  where id = selected_library.id
    and not is_default;
end;
$$;

revoke all on function public.set_default_library(uuid) from public, anon;
grant execute on function public.set_default_library(uuid) to authenticated;

create or replace function public.libraries_with_expression(p_learning_language_id uuid, p_expression text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  clean_expression text := regexp_replace(
    normalize(coalesce(p_expression, ''), NFC),
    '(^[[:space:]]+|[[:space:]]+$)',
    '',
    'g'
  );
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

  if clean_expression = '' then
    return '[]'::jsonb;
  end if;

  return (
    select coalesce(jsonb_agg(
      jsonb_build_object('id', libraries.id, 'name', libraries.name)
      order by libraries.name, libraries.created_at, libraries.id
    ), '[]'::jsonb)
    from public.libraries
    where libraries.learner_id = current_learner_id
      and libraries.learning_language_id = p_learning_language_id
      and exists (
        select 1
        from public.learning_vocabulary_entries
        where learning_vocabulary_entries.library_id = libraries.id
          and learning_vocabulary_entries.expression_identity = public.expression_identity(clean_expression)
      )
  );
end;
$$;

revoke all on function public.libraries_with_expression(uuid, text) from public, anon;
grant execute on function public.libraries_with_expression(uuid, text) to authenticated;
