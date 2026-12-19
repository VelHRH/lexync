create table public.theme_generations (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references auth.users(id) on delete cascade,
  generated_at timestamptz not null default now()
);

create index theme_generations_learner on public.theme_generations (learner_id, generated_at);

alter table public.theme_generations enable row level security;

create policy learner_reads_theme_generations on public.theme_generations
for select
to authenticated
using ((select auth.uid()) = learner_id);

revoke all on public.theme_generations from anon, authenticated;
grant select on public.theme_generations to authenticated;

create or replace function public.theme_daily_generation_limit()
returns integer
language plpgsql
stable
set search_path = ''
as $$
declare
  configured integer;
begin
  begin
    configured := nullif(btrim(current_setting('app.theme_daily_generation_limit', true)), '')::integer;
  exception when others then
    configured := null;
  end;

  if configured is null or configured < 0 then
    return 20;
  end if;

  return configured;
end;
$$;

revoke all on function public.theme_daily_generation_limit() from public, anon, authenticated;

create or replace function public.claim_theme_generation()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  effective_timezone text;
  day_start timestamptz;
  used integer;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if not public.has_theme_access() then
    raise exception 'Themes are a paid feature. Theme Access is required.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('theme_generations' || current_learner_id::text, 0));

  select coalesce(
    (select timezone from public.learner_timezones where learner_id = current_learner_id),
    'UTC'
  )
  into effective_timezone;

  day_start := (now() at time zone effective_timezone)::date::timestamp at time zone effective_timezone;

  select count(*) into used
  from public.theme_generations
  where learner_id = current_learner_id
    and generated_at >= day_start;

  if used >= public.theme_daily_generation_limit() then
    return jsonb_build_object(
      'claimed', false,
      'newWordsReturnAt', ((now() at time zone effective_timezone)::date + 1)::timestamp at time zone effective_timezone
    );
  end if;

  insert into public.theme_generations (learner_id) values (current_learner_id);

  return jsonb_build_object('claimed', true);
end;
$$;

revoke all on function public.claim_theme_generation() from public, anon;
grant execute on function public.claim_theme_generation() to authenticated;

create or replace function public.continue_theme(p_theme_id uuid, p_source_position jsonb, p_entries jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  selected_theme public.themes%rowtype;
  active_library_id uuid;
  active_lesson_found boolean := false;
  answer_tag text;
  entry_count integer;
  distinct_expression_count integer;
  minimum_target integer;
  generated_entry jsonb;
  lesson jsonb;
  review_only boolean := p_entries is null;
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

  perform pg_advisory_xact_lock(hashtextextended(
    current_learner_id::text || selected_theme.learning_language_id::text,
    0
  ));

  select true, lessons.library_id into active_lesson_found, active_library_id
  from public.lessons
  where lessons.learner_id = current_learner_id
    and lessons.learning_language_id = selected_theme.learning_language_id
    and lessons.status = 'active'
  order by lessons.created_at desc, lessons.id desc
  limit 1;

  if coalesce(active_lesson_found, false) then
    if active_library_id is distinct from selected_theme.library_id then
      raise exception 'Finish the Lesson in progress before starting a Theme.';
    end if;

    lesson := public.start_vocabulary_lesson(selected_theme.learning_language_id, null, selected_theme.library_id, false);
    review_only := false;
  elsif review_only then
    select bounds.minimum into minimum_target from public.lesson_question_bounds() as bounds;

    if public.lesson_eligible_sense_count(
      current_learner_id,
      selected_theme.learning_language_id,
      null,
      selected_theme.library_id,
      public.include_learned_senses(),
      null
    ) < minimum_target then
      raise exception 'Lexync could not prepare your next Premium Lesson just now. Please try again.';
    end if;

    lesson := public.start_vocabulary_lesson(selected_theme.learning_language_id, null, selected_theme.library_id, false);
  else
    if not public.has_theme_access() then
      raise exception 'Themes are a paid feature. Theme Access is required.';
    end if;

    if p_source_position is null or jsonb_typeof(p_source_position) <> 'object' then
      raise exception 'Source Position is required.';
    end if;

    if jsonb_typeof(p_entries) <> 'array' then
      raise exception 'A Premium Lesson needs between 1 and 50 new Senses.';
    end if;

    select
      count(*),
      count(distinct public.expression_identity(entry ->> 'expression'))
        filter (where length(btrim(coalesce(entry ->> 'expression', ''))) > 0
          and length(btrim(coalesce(entry ->> 'translation', ''))) > 0)
    into entry_count, distinct_expression_count
    from jsonb_array_elements(p_entries) as entry;

    if entry_count <> distinct_expression_count or entry_count < 1 or entry_count > 50 then
      raise exception 'A Premium Lesson needs between 1 and 50 new Senses.';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(p_entries) as entry
      join public.theme_avoided_expressions(current_learner_id, selected_theme.learning_language_id, selected_theme.library_id) as avoided
        on avoided.expression_identity = public.expression_identity(entry ->> 'expression') collate public.unicode_casefold
    ) then
      raise exception 'Generated content repeats an Expression the Learner already has.';
    end if;

    select answer_language_tag into answer_tag
    from public.libraries
    where id = selected_theme.library_id
      and learner_id = current_learner_id;

    for generated_entry in select value from jsonb_array_elements(p_entries)
    loop
      perform public.capture_learning_language_entry(
        selected_theme.learning_language_id,
        answer_tag,
        generated_entry ->> 'expression',
        generated_entry ->> 'translation',
        generated_entry ->> 'example',
        null,
        false,
        generated_entry ->> 'exampleTranslation',
        selected_theme.library_id
      );
    end loop;

    update public.themes
    set source_position = p_source_position,
      updated_at = now()
    where id = selected_theme.id
    returning * into selected_theme;

    lesson := public.start_vocabulary_lesson(selected_theme.learning_language_id, null, selected_theme.library_id, true);
  end if;

  return jsonb_build_object(
    'theme', jsonb_build_object(
      'id', selected_theme.id,
      'name', selected_theme.name,
      'libraryId', selected_theme.library_id,
      'sourceKind', selected_theme.source_kind,
      'sourcePosition', selected_theme.source_position
    ),
    'lesson', jsonb_build_object(
      'id', lesson ->> 'id',
      'source', lesson ->> 'source',
      'status', lesson ->> 'status'
    ),
    'reviewOnly', review_only
  );
end;
$$;

revoke all on function public.continue_theme(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.continue_theme(uuid, jsonb, jsonb) to authenticated;
