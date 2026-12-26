create table public.theme_creations (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index theme_creations_learner on public.theme_creations (learner_id, created_at);

alter table public.theme_creations enable row level security;

create policy learner_reads_theme_creations on public.theme_creations
for select
to authenticated
using ((select auth.uid()) = learner_id);

revoke all on public.theme_creations from anon, authenticated;
grant select on public.theme_creations to authenticated;

create function public.theme_daily_new_theme_limit()
returns integer
language plpgsql
stable
set search_path = ''
as $$
declare
  configured integer;
begin
  begin
    configured := nullif(btrim(current_setting('app.theme_daily_new_theme_limit', true)), '')::integer;
  exception when others then
    configured := null;
  end;

  if configured is null or configured < 0 then
    return 1;
  end if;

  return configured;
end;
$$;

revoke all on function public.theme_daily_new_theme_limit() from public, anon, authenticated;

create function public.new_theme_allowance()
returns jsonb
language plpgsql
stable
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

  if public.has_theme_access() then
    return jsonb_build_object('allowed', true);
  end if;

  select coalesce(
    (select timezone from public.learner_timezones where learner_id = current_learner_id),
    'UTC'
  )
  into effective_timezone;

  day_start := (now() at time zone effective_timezone)::date::timestamp at time zone effective_timezone;

  select count(*) into used
  from public.theme_creations
  where learner_id = current_learner_id
    and created_at >= day_start;

  if used < public.theme_daily_new_theme_limit() then
    return jsonb_build_object('allowed', true);
  end if;

  return jsonb_build_object(
    'allowed', false,
    'newThemeAllowedAt', ((now() at time zone effective_timezone)::date + 1)::timestamp at time zone effective_timezone
  );
end;
$$;

revoke all on function public.new_theme_allowance() from public, anon;
grant execute on function public.new_theme_allowance() to authenticated;

do $$
declare
  definition text;
  patched text;
  access_check constant text := $old$  if not public.has_theme_access() then
    raise exception 'Themes are a paid feature. Theme Access is required.';
  end if;

$old$;
begin
  definition := pg_get_functiondef('public.claim_theme_generation()'::regprocedure);
  patched := replace(definition, access_check, '');
  if patched = definition then
    raise exception 'claim_theme_generation could not be patched for free Themes.';
  end if;
  execute patched;

  definition := pg_get_functiondef('public.create_theme(uuid, text, text, text, jsonb, jsonb, jsonb)'::regprocedure);
  patched := replace(definition, access_check, $new$  perform pg_advisory_xact_lock(hashtextextended('theme_creations' || current_learner_id::text, 0));

  if not (public.new_theme_allowance() ->> 'allowed')::boolean then
    raise exception 'You reached today’s limit for new Themes.';
  end if;

$new$);
  patched := replace(patched,
    $old$  returning * into created_theme;
$old$,
    $new$  returning * into created_theme;

  insert into public.theme_creations (learner_id) values (current_learner_id);
$new$);
  if patched = definition or patched !~ 'new_theme_allowance' or patched !~ 'insert into public.theme_creations' then
    raise exception 'create_theme could not be patched for free Themes.';
  end if;
  execute patched;
end;
$$;

do $$
declare
  definition text;
  patched text;
begin
  definition := pg_get_functiondef('public.attach_theme_audio_clips(uuid, jsonb)'::regprocedure);
  patched := replace(definition, $old$  if not public.has_theme_access() then
    raise exception 'Themes are a paid feature. Theme Access is required.';
  end if;

$old$, '');
  if patched = definition then
    raise exception 'attach_theme_audio_clips could not be patched for free Themes.';
  end if;
  execute patched;
end;
$$;
