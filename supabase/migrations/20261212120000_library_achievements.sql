create or replace function public.published_libraries_count(p_learner_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.libraries
  where learner_id = p_learner_id
    and visibility = 'published';
$$;

revoke all on function public.published_libraries_count(uuid) from public, anon, authenticated;

create or replace function public.library_adds_count(p_learner_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(distinct learner_id)::integer
  from public.library_adds
  where author_id = p_learner_id
    and learner_id <> p_learner_id;
$$;

revoke all on function public.library_adds_count(uuid) from public, anon, authenticated;

create or replace function public.achievement_progress(p_learner_id uuid, p_family text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case p_family
    when 'own_words' then public.own_words_count(p_learner_id)
    when 'published_libraries' then public.published_libraries_count(p_learner_id)
    when 'library_adds' then public.library_adds_count(p_learner_id)
    else 0
  end;
$$;

create or replace function public.award_achievements(p_learner_id uuid, p_family text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  progress integer;
begin
  if p_learner_id is null or (
    select count(*)
    from public.achievements
    where learner_id = p_learner_id
      and family = p_family
  ) >= (
    select count(*)
    from public.achievement_tiers()
    where family = p_family
  ) then
    return;
  end if;

  progress := public.achievement_progress(p_learner_id, p_family);

  insert into public.achievements (learner_id, family, tier)
  select p_learner_id, p_family, tiers.tier
  from public.achievement_tiers() as tiers
  where tiers.family = p_family
    and tiers.tier <= progress
  on conflict do nothing;
end;
$$;

revoke all on function public.award_achievements(uuid, text) from public, anon, authenticated;

create or replace function public.award_own_words_achievements(p_learner_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  select public.award_achievements(p_learner_id, 'own_words');
$$;

create or replace function public.award_published_libraries_achievements_from_library()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.award_achievements(new.learner_id, 'published_libraries');
  return null;
end;
$$;

revoke all on function public.award_published_libraries_achievements_from_library() from public, anon, authenticated;

create trigger award_published_libraries_achievements
after insert or update of visibility on public.libraries
for each row
when (new.visibility = 'published')
execute function public.award_published_libraries_achievements_from_library();

create or replace function public.award_library_adds_achievements_from_add()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.award_achievements(new.author_id, 'library_adds');
  return null;
end;
$$;

revoke all on function public.award_library_adds_achievements_from_add() from public, anon, authenticated;

create trigger award_library_adds_achievements
after insert on public.library_adds
for each row execute function public.award_library_adds_achievements_from_add();

create or replace function public.backfill_library_achievements()
returns void
language sql
security definer
set search_path = ''
as $$
  with published as (
    select
      learner_id,
      coalesce(published_at, updated_at) as earned_at,
      row_number() over (partition by learner_id order by coalesce(published_at, updated_at), id) as position
    from public.libraries
    where visibility = 'published'
  )
  insert into public.achievements (learner_id, family, tier, earned_at)
  select published.learner_id, 'published_libraries', tiers.tier, published.earned_at
  from published
  join public.achievement_tiers() as tiers
    on tiers.family = 'published_libraries'
    and tiers.tier = published.position
  on conflict do nothing;

  with first_adds as (
    select author_id, learner_id, min(created_at) as created_at
    from public.library_adds
    where learner_id <> author_id
    group by author_id, learner_id
  ),
  ranked as (
    select
      author_id,
      created_at,
      row_number() over (partition by author_id order by created_at, learner_id) as position
    from first_adds
  )
  insert into public.achievements (learner_id, family, tier, earned_at)
  select ranked.author_id, 'library_adds', tiers.tier, ranked.created_at
  from ranked
  join public.achievement_tiers() as tiers
    on tiers.family = 'library_adds'
    and tiers.tier = ranked.position
  on conflict do nothing;
$$;

revoke all on function public.backfill_library_achievements() from public, anon, authenticated;

select public.backfill_library_achievements();
