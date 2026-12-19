alter table public.themes
  add column source jsonb not null default '{}'::jsonb check (jsonb_typeof(source) = 'object');

alter table public.themes drop constraint themes_source_kind_check;
alter table public.themes add constraint themes_source_kind_check check (source_kind in ('general_topic', 'music_artist'));

create or replace function public.music_theme_source_is_valid(p_source jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    jsonb_typeof(p_source) = 'object'
      and length(btrim(coalesce(p_source #>> '{artist,id}', ''))) > 0
      and length(btrim(coalesce(p_source #>> '{artist,name}', ''))) > 0
      and jsonb_typeof(p_source -> 'tracks') = 'array'
      and jsonb_array_length(p_source -> 'tracks') between 1 and 500
      and not exists (
        select 1
        from jsonb_array_elements(p_source -> 'tracks') as track
        where length(btrim(coalesce(track ->> 'name', ''))) = 0
      ),
    false
  );
$$;

revoke all on function public.music_theme_source_is_valid(jsonb) from public, anon, authenticated;

drop function public.create_theme(uuid, text, text, text, jsonb, jsonb);

create or replace function public.create_theme(
  p_learning_language_id uuid,
  p_description text,
  p_name text,
  p_source_kind text,
  p_source_position jsonb,
  p_entries jsonb,
  p_source jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  clean_name text := btrim(p_name);
  clean_description text := btrim(p_description);
  answer_tag text;
  entry_count integer;
  distinct_expression_count integer;
  created_library_id uuid;
  created_theme public.themes%rowtype;
  generated_entry jsonb;
  lesson jsonb;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if not public.has_theme_access() then
    raise exception 'Themes are a paid feature. Theme Access is required.';
  end if;

  perform 1
  from public.learning_languages
  where id = p_learning_language_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Learning Language is unavailable.';
  end if;

  if coalesce(clean_name, '') = '' then
    raise exception 'Theme name is required.';
  end if;

  if coalesce(clean_description, '') = '' then
    raise exception 'Describe the Theme.';
  end if;

  if p_source_kind is null or p_source_kind not in ('general_topic', 'music_artist') then
    raise exception 'Theme Source kind is unsupported.';
  end if;

  if p_source_kind = 'music_artist' and not public.music_theme_source_is_valid(p_source) then
    raise exception 'A music artist Theme needs its artist and songs.';
  end if;

  if p_source_position is null or jsonb_typeof(p_source_position) <> 'object' then
    raise exception 'Source Position is required.';
  end if;

  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'A first Premium Lesson needs between 8 and 12 new Senses.';
  end if;

  select
    count(*),
    count(distinct public.expression_identity(entry ->> 'expression'))
      filter (where length(btrim(coalesce(entry ->> 'expression', ''))) > 0
        and length(btrim(coalesce(entry ->> 'translation', ''))) > 0)
  into entry_count, distinct_expression_count
  from jsonb_array_elements(p_entries) as entry;

  if entry_count <> distinct_expression_count or entry_count < 8 or entry_count > 12 then
    raise exception 'A first Premium Lesson needs between 8 and 12 new Senses.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    current_learner_id::text || p_learning_language_id::text,
    0
  ));

  if exists (
    select 1
    from public.lessons
    where learner_id = current_learner_id
      and learning_language_id = p_learning_language_id
      and status = 'active'
  ) then
    raise exception 'Finish the Lesson in progress before starting a Theme.';
  end if;

  answer_tag := public.theme_answer_language(p_learning_language_id);

  insert into public.libraries (learner_id, learning_language_id, answer_language_tag, name, is_default)
  values (current_learner_id, p_learning_language_id, answer_tag, clean_name, false)
  returning id into created_library_id;

  insert into public.themes (learner_id, learning_language_id, library_id, name, description, source_kind, source, source_position)
  values (current_learner_id, p_learning_language_id, created_library_id, clean_name, clean_description, p_source_kind, case when p_source_kind = 'music_artist' then p_source else '{}'::jsonb end, p_source_position)
  returning * into created_theme;

  for generated_entry in select value from jsonb_array_elements(p_entries)
  loop
    perform public.capture_learning_language_entry(
      p_learning_language_id,
      answer_tag,
      generated_entry ->> 'expression',
      generated_entry ->> 'translation',
      generated_entry ->> 'example',
      null,
      false,
      generated_entry ->> 'exampleTranslation',
      created_library_id
    );
  end loop;

  lesson := public.start_or_resume_vocabulary_lesson(p_learning_language_id, null, created_library_id);

  return jsonb_build_object(
    'theme', jsonb_build_object(
      'id', created_theme.id,
      'name', created_theme.name,
      'libraryId', created_theme.library_id,
      'sourceKind', created_theme.source_kind,
      'sourcePosition', created_theme.source_position
    ),
    'lesson', jsonb_build_object(
      'id', lesson ->> 'id',
      'source', lesson ->> 'source',
      'status', lesson ->> 'status'
    )
  );
end;
$$;

revoke all on function public.create_theme(uuid, text, text, text, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.create_theme(uuid, text, text, text, jsonb, jsonb, jsonb) to authenticated;

create or replace function public.theme_top_up_plan(p_theme_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  selected_theme public.themes%rowtype;
  active_lesson_id uuid;
  active_library_id uuid;
  minimum_target integer;
  available_count bigint;
  new_minimum integer;
  new_maximum integer;
  generate_minimum integer;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  select * into selected_theme
  from public.themes
  where id = p_theme_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Theme is unavailable.';
  end if;

  select lessons.id, lessons.library_id into active_lesson_id, active_library_id
  from public.lessons
  where lessons.learner_id = current_learner_id
    and lessons.learning_language_id = selected_theme.learning_language_id
    and lessons.status = 'active'
  order by lessons.created_at desc, lessons.id desc
  limit 1;

  select bounds.minimum into minimum_target from public.lesson_question_bounds() as bounds;
  select bounds.minimum, bounds.maximum into new_minimum, new_maximum from public.theme_lesson_new_sense_bounds() as bounds;

  available_count := public.lesson_eligible_sense_count(
    current_learner_id,
    selected_theme.learning_language_id,
    null,
    selected_theme.library_id,
    public.include_learned_senses(),
    public.lesson_upcoming_start_ordinal(current_learner_id, selected_theme.learning_language_id)
  );
  generate_minimum := greatest(new_minimum, minimum_target - available_count::integer);

  return jsonb_build_object(
    'id', selected_theme.id,
    'name', selected_theme.name,
    'description', selected_theme.description,
    'learningLanguageId', selected_theme.learning_language_id,
    'libraryId', selected_theme.library_id,
    'sourceKind', selected_theme.source_kind,
    'source', selected_theme.source,
    'sourcePosition', selected_theme.source_position,
    'activeLessonId', active_lesson_id,
    'activeLessonInTheme', active_lesson_id is not null and active_library_id = selected_theme.library_id,
    'availableSenseCount', available_count,
    'minimumSenseCount', minimum_target,
    'newSenseMinimum', generate_minimum,
    'newSenseMaximum', greatest(new_maximum, generate_minimum),
    'avoidExpressions', coalesce((
      select jsonb_agg(avoided.expression order by avoided.expression)
      from public.theme_avoided_expressions(current_learner_id, selected_theme.learning_language_id, selected_theme.library_id) as avoided
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.theme_top_up_plan(uuid) from public, anon;
grant execute on function public.theme_top_up_plan(uuid) to authenticated;

create or replace function public.update_theme_source(p_theme_id uuid, p_source jsonb, p_source_position jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  selected_theme public.themes%rowtype;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if not public.has_theme_access() then
    raise exception 'Themes are a paid feature. Theme Access is required.';
  end if;

  select * into selected_theme
  from public.themes
  where id = p_theme_id
    and learner_id = current_learner_id
  for update;

  if not found then
    raise exception 'Theme is unavailable.';
  end if;

  if selected_theme.source_kind <> 'music_artist' then
    raise exception 'Only a music artist Theme changes its Theme Source.';
  end if;

  if not public.music_theme_source_is_valid(p_source) then
    raise exception 'A music artist Theme needs its artist and songs.';
  end if;

  if p_source_position is not null and jsonb_typeof(p_source_position) <> 'object' then
    raise exception 'Source Position is required.';
  end if;

  update public.themes
  set source = p_source,
    source_position = coalesce(p_source_position, source_position),
    updated_at = now()
  where id = selected_theme.id
  returning * into selected_theme;

  return jsonb_build_object(
    'id', selected_theme.id,
    'sourceKind', selected_theme.source_kind,
    'source', selected_theme.source,
    'sourcePosition', selected_theme.source_position
  );
end;
$$;

revoke all on function public.update_theme_source(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.update_theme_source(uuid, jsonb, jsonb) to authenticated;
