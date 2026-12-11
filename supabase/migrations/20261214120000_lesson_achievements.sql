create or replace function public.completed_lessons_count(p_learner_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.lessons
  where learner_id = p_learner_id
    and status = 'completed';
$$;

revoke all on function public.completed_lessons_count(uuid) from public, anon, authenticated;

create or replace function public.longest_daily_streak_count(p_learner_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(max(length), 0)::integer
  from (
    select count(*) as length
    from (
      select local_date - (row_number() over (order by local_date))::integer as run_key
      from public.active_days
      where learner_id = p_learner_id
    ) as numbered
    group by run_key
  ) as runs;
$$;

revoke all on function public.longest_daily_streak_count(uuid) from public, anon, authenticated;

create or replace function public.achievement_progress(p_learner_id uuid, p_family text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case p_family
    when 'own_words' then public.own_words_count(p_learner_id)
    when 'completed_lessons' then public.completed_lessons_count(p_learner_id)
    when 'longest_daily_streak' then public.longest_daily_streak_count(p_learner_id)
    when 'published_libraries' then public.published_libraries_count(p_learner_id)
    when 'library_adds' then public.library_adds_count(p_learner_id)
    else 0
  end;
$$;

create or replace function public.award_completed_lessons_achievements_from_lesson()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.award_achievements(new.learner_id, 'completed_lessons');
  return null;
end;
$$;

revoke all on function public.award_completed_lessons_achievements_from_lesson() from public, anon, authenticated;

create trigger award_completed_lessons_achievements
after insert or update of status on public.lessons
for each row
when (new.status = 'completed')
execute function public.award_completed_lessons_achievements_from_lesson();

create or replace function public.award_longest_daily_streak_achievements_from_active_day()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.award_achievements(new.learner_id, 'longest_daily_streak');
  return null;
end;
$$;

revoke all on function public.award_longest_daily_streak_achievements_from_active_day() from public, anon, authenticated;

create trigger award_longest_daily_streak_achievements
after insert on public.active_days
for each row execute function public.award_longest_daily_streak_achievements_from_active_day();

create or replace function public.backfill_lesson_achievements()
returns void
language sql
security definer
set search_path = ''
as $$
  with completed as (
    select
      learner_id,
      completed_at,
      row_number() over (partition by learner_id order by completed_at, id) as position
    from public.lessons
    where status = 'completed'
  )
  insert into public.achievements (learner_id, family, tier, earned_at)
  select completed.learner_id, 'completed_lessons', tiers.tier, completed.completed_at
  from completed
  join public.achievement_tiers() as tiers
    on tiers.family = 'completed_lessons'
    and tiers.tier = completed.position
  on conflict do nothing;

  with numbered as (
    select
      learner_id,
      local_date,
      timezone,
      recorded_at,
      local_date - (row_number() over (partition by learner_id order by local_date))::integer as run_key
    from public.active_days
  ),
  positioned as (
    select
      learner_id,
      local_date,
      timezone,
      recorded_at,
      row_number() over (partition by learner_id, run_key order by local_date) as position
    from numbered
  ),
  reached as (
    select
      positioned.learner_id,
      tiers.tier,
      min(coalesce((
        select min(lessons.completed_at)
        from public.lessons
        where lessons.learner_id = positioned.learner_id
          and lessons.status = 'completed'
          and (lessons.completed_at at time zone positioned.timezone)::date = positioned.local_date
      ), positioned.recorded_at)) as earned_at
    from positioned
    join public.achievement_tiers() as tiers
      on tiers.family = 'longest_daily_streak'
      and tiers.tier = positioned.position
    group by positioned.learner_id, tiers.tier
  )
  insert into public.achievements (learner_id, family, tier, earned_at)
  select learner_id, 'longest_daily_streak', tier, earned_at
  from reached
  on conflict do nothing;
$$;

revoke all on function public.backfill_lesson_achievements() from public, anon, authenticated;

select public.backfill_lesson_achievements();
