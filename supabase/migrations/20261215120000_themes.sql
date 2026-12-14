create table public.theme_access (
  learner_id uuid primary key references auth.users(id) on delete cascade,
  granted_at timestamptz not null default now()
);

alter table public.theme_access enable row level security;

create policy learner_reads_theme_access on public.theme_access
for select
to authenticated
using ((select auth.uid()) = learner_id);

revoke all on public.theme_access from anon, authenticated;
grant select on public.theme_access to authenticated;

create table public.themes (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references auth.users(id) on delete cascade,
  learning_language_id uuid not null,
  library_id uuid not null unique,
  name text not null check (length(btrim(name)) > 0),
  description text not null check (length(btrim(description)) > 0),
  source_kind text not null check (source_kind in ('general_topic')),
  source_position jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (library_id, learner_id, learning_language_id)
    references public.libraries(id, learner_id, learning_language_id) on delete cascade
);

create index themes_learning_language on public.themes (learner_id, learning_language_id, created_at);

alter table public.themes enable row level security;

create policy learner_reads_themes on public.themes
for select
to authenticated
using ((select auth.uid()) = learner_id);

revoke all on public.themes from anon, authenticated;
grant select on public.themes to authenticated;

create or replace function public.has_theme_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.theme_access
    where learner_id = (select auth.uid())
  );
$$;

revoke all on function public.has_theme_access() from public, anon;
grant execute on function public.has_theme_access() to authenticated;

create or replace function public.theme_answer_language(p_learning_language_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    public.preferred_answer_language(p_learning_language_id),
    public.fallback_answer_language((select auth.uid()), p_learning_language_id)
  )
  from public.learning_languages
  where id = p_learning_language_id
    and learner_id = (select auth.uid());
$$;

revoke all on function public.theme_answer_language(uuid) from public, anon;
grant execute on function public.theme_answer_language(uuid) to authenticated;

create or replace function public.create_theme(
  p_learning_language_id uuid,
  p_description text,
  p_name text,
  p_source_kind text,
  p_source_position jsonb,
  p_entries jsonb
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

  if p_source_kind is distinct from 'general_topic' then
    raise exception 'Theme Source kind is unsupported.';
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

  insert into public.themes (learner_id, learning_language_id, library_id, name, description, source_kind, source_position)
  values (current_learner_id, p_learning_language_id, created_library_id, clean_name, clean_description, p_source_kind, p_source_position)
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

revoke all on function public.create_theme(uuid, text, text, text, jsonb, jsonb) from public, anon;
grant execute on function public.create_theme(uuid, text, text, text, jsonb, jsonb) to authenticated;
