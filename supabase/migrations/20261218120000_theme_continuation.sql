create or replace function public.theme_continuation(p_learning_language_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  result jsonb;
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

  select jsonb_build_object(
    'id', themes.id,
    'name', themes.name,
    'libraryId', themes.library_id,
    'sourceKind', themes.source_kind,
    'sourcePosition', themes.source_position,
    'activeLessonId', (
      select lessons.id
      from public.lessons
      where lessons.learner_id = current_learner_id
        and lessons.library_id = themes.library_id
        and lessons.status = 'active'
      limit 1
    )
  )
  into result
  from public.themes
  where themes.learner_id = current_learner_id
    and themes.learning_language_id = p_learning_language_id
  order by coalesce((
    select max(lessons.created_at)
    from public.lessons
    where lessons.learner_id = current_learner_id
      and lessons.library_id = themes.library_id
  ), themes.created_at) desc, themes.created_at desc, themes.id desc
  limit 1;

  return result;
end;
$$;

revoke all on function public.theme_continuation(uuid) from public, anon;
grant execute on function public.theme_continuation(uuid) to authenticated;

create or replace function public.library_overview(p_learning_language_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  primary_id uuid;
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

  primary_id := public.primary_library_id(current_learner_id, p_learning_language_id);

  return (
    select coalesce(jsonb_agg(
      public.library_json(libraries) || jsonb_build_object(
        'is_primary', libraries.id = primary_id,
        'is_theme', exists (
          select 1
          from public.themes
          where themes.library_id = libraries.id
            and themes.learner_id = current_learner_id
        )
      )
      order by libraries.created_at, libraries.id
    ), '[]'::jsonb)
    from public.libraries
    where libraries.learner_id = current_learner_id
      and libraries.learning_language_id = p_learning_language_id
  );
end;
$$;
