create table public.theme_access_losses (
  learner_id uuid primary key references auth.users(id) on delete cascade,
  lost_at timestamptz not null
);

alter table public.theme_access_losses enable row level security;

create policy learner_reads_theme_access_losses on public.theme_access_losses
for select
to authenticated
using ((select auth.uid()) = learner_id);

revoke all on public.theme_access_losses from anon, authenticated;
grant select on public.theme_access_losses to authenticated;

create function public.record_theme_access_loss()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from auth.users where id = old.learner_id) then
    insert into public.theme_access_losses (learner_id, lost_at)
    values (old.learner_id, now())
    on conflict (learner_id) do update set lost_at = excluded.lost_at;
  end if;
  return old;
end;
$$;

revoke all on function public.record_theme_access_loss() from public, anon, authenticated;

create trigger record_theme_access_loss
after delete on public.theme_access
for each row execute function public.record_theme_access_loss();

create table public.example_recordings (
  learner_id uuid not null references auth.users(id) on delete cascade,
  example_id uuid not null,
  period_started_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  primary key (learner_id, period_started_at, example_id)
);

alter table public.example_recordings enable row level security;

create policy learner_reads_example_recordings on public.example_recordings
for select
to authenticated
using ((select auth.uid()) = learner_id);

revoke all on public.example_recordings from anon, authenticated;
grant select on public.example_recordings to authenticated;

create function public.example_recording_limit()
returns integer
language plpgsql
stable
set search_path = ''
as $$
declare
  configured integer;
begin
  begin
    configured := nullif(btrim(current_setting('app.example_recording_limit', true)), '')::integer;
  exception when others then
    configured := null;
  end;

  if configured is null or configured < 0 then
    return 30;
  end if;

  return configured;
end;
$$;

revoke all on function public.example_recording_limit() from public, anon, authenticated;

create function public.example_recording_period(p_learner_id uuid, out started_at timestamptz, out ends_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  anchor timestamptz;
  elapsed_periods bigint;
begin
  select coalesce(greatest(users.created_at, losses.lost_at), 'epoch'::timestamptz)
  into anchor
  from auth.users
  left join public.theme_access_losses as losses on losses.learner_id = users.id
  where users.id = p_learner_id;

  anchor := coalesce(anchor, 'epoch'::timestamptz);
  elapsed_periods := greatest(floor(extract(epoch from now() - anchor) / extract(epoch from interval '720 hours')), 0)::bigint;
  started_at := anchor + elapsed_periods * interval '720 hours';
  ends_at := started_at + interval '720 hours';
end;
$$;

revoke all on function public.example_recording_period(uuid) from public, anon, authenticated;

create function public.example_recording_allowance()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := (select auth.uid());
  period record;
  used integer;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if public.has_theme_access() then
    return jsonb_build_object('limited', false);
  end if;

  select * into period from public.example_recording_period(current_learner_id);

  select count(*) into used
  from public.example_recordings
  where learner_id = current_learner_id
    and period_started_at = period.started_at;

  return jsonb_build_object(
    'limited', true,
    'remaining', greatest(public.example_recording_limit() - used, 0),
    'periodEndsAt', period.ends_at
  );
end;
$$;

revoke all on function public.example_recording_allowance() from public, anon;
grant execute on function public.example_recording_allowance() to authenticated;

create or replace function public.set_example_audio_clip(
  p_example_id uuid,
  p_audio_clip_path text,
  p_audio_clip_duration_ms integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := (select auth.uid());
  period record;
  used integer;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if nullif(btrim(coalesce(p_audio_clip_path, '')), '') is null then
    raise exception 'An Audio Clip is required.';
  end if;

  update public.examples
  set audio_clip_path = btrim(p_audio_clip_path),
      audio_clip_duration_ms = p_audio_clip_duration_ms
  where id = p_example_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Example is unavailable.';
  end if;

  if public.has_theme_access() then
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('example_recordings' || current_learner_id::text, 0));

  select * into period from public.example_recording_period(current_learner_id);

  if exists (
    select 1
    from public.example_recordings
    where learner_id = current_learner_id
      and period_started_at = period.started_at
      and example_id = p_example_id
  ) then
    return;
  end if;

  select count(*) into used
  from public.example_recordings
  where learner_id = current_learner_id
    and period_started_at = period.started_at;

  if used >= public.example_recording_limit() then
    raise exception 'Example Recording Limit reached.'
      using detail = to_jsonb(period.ends_at) #>> '{}';
  end if;

  insert into public.example_recordings (learner_id, example_id, period_started_at)
  values (current_learner_id, p_example_id, period.started_at);
end;
$$;

revoke all on function public.set_example_audio_clip(uuid, text, integer) from public, anon;
grant execute on function public.set_example_audio_clip(uuid, text, integer) to authenticated;
