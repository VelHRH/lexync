create table public.achievements (
  learner_id uuid not null references auth.users(id) on delete cascade,
  family text not null check (family in ('own_words', 'completed_lessons', 'longest_daily_streak', 'published_libraries', 'library_adds')),
  tier integer not null check (tier > 0),
  earned_at timestamptz not null default now(),
  primary key (learner_id, family, tier)
);

alter table public.achievements enable row level security;
revoke all on public.achievements from anon, authenticated;

create or replace function public.achievement_tiers()
returns table (family text, family_position integer, tier integer)
language sql
immutable
set search_path = ''
as $$
  select family, family_position, unnest(tiers)
  from (values
    ('own_words', 1, array[10, 100, 500, 1000]),
    ('completed_lessons', 2, array[1, 10, 100, 500]),
    ('longest_daily_streak', 3, array[3, 7, 14, 30, 60, 100, 200, 365]),
    ('published_libraries', 4, array[1, 5, 10]),
    ('library_adds', 5, array[1, 10, 100])
  ) as families(family, family_position, tiers);
$$;

revoke all on function public.achievement_tiers() from public, anon, authenticated;

create or replace function public.own_words_count(p_learner_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.learning_vocabulary_entries
  join public.libraries on libraries.id = learning_vocabulary_entries.library_id
  where libraries.learner_id = p_learner_id
    and not libraries.is_copy
    and exists (
      select 1
      from public.vocabulary_entries
      where vocabulary_entries.learning_vocabulary_entry_id = learning_vocabulary_entries.id
    );
$$;

revoke all on function public.own_words_count(uuid) from public, anon, authenticated;

create or replace function public.achievement_progress(p_learner_id uuid, p_family text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case p_family
    when 'own_words' then public.own_words_count(p_learner_id)
    else 0
  end;
$$;

revoke all on function public.achievement_progress(uuid, text) from public, anon, authenticated;

create or replace function public.award_own_words_achievements(p_learner_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  own_words integer;
begin
  if p_learner_id is null or (
    select count(*)
    from public.achievements
    where learner_id = p_learner_id
      and family = 'own_words'
  ) >= (
    select count(*)
    from public.achievement_tiers()
    where family = 'own_words'
  ) then
    return;
  end if;

  own_words := public.own_words_count(p_learner_id);

  insert into public.achievements (learner_id, family, tier)
  select p_learner_id, 'own_words', tiers.tier
  from public.achievement_tiers() as tiers
  where tiers.family = 'own_words'
    and tiers.tier <= own_words
  on conflict do nothing;
end;
$$;

revoke all on function public.award_own_words_achievements(uuid) from public, anon, authenticated;

create or replace function public.award_own_words_achievements_from_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.libraries
    where id = new.library_id
      and not is_copy
  ) then
    perform public.award_own_words_achievements(new.learner_id);
  end if;
  return null;
end;
$$;

revoke all on function public.award_own_words_achievements_from_entry() from public, anon, authenticated;

create trigger award_own_words_achievements
after insert or update of library_id on public.vocabulary_entries
for each row execute function public.award_own_words_achievements_from_entry();

create or replace function public.backfill_own_words_achievements()
returns void
language sql
security definer
set search_path = ''
as $$
  with own_entries as (
    select
      libraries.learner_id,
      learning_vocabulary_entries.created_at,
      row_number() over (
        partition by libraries.learner_id
        order by learning_vocabulary_entries.created_at, learning_vocabulary_entries.id
      ) as position
    from public.learning_vocabulary_entries
    join public.libraries on libraries.id = learning_vocabulary_entries.library_id
    where not libraries.is_copy
      and exists (
        select 1
        from public.vocabulary_entries
        where vocabulary_entries.learning_vocabulary_entry_id = learning_vocabulary_entries.id
      )
  )
  insert into public.achievements (learner_id, family, tier, earned_at)
  select own_entries.learner_id, 'own_words', tiers.tier, own_entries.created_at
  from own_entries
  join public.achievement_tiers() as tiers
    on tiers.family = 'own_words'
    and tiers.tier = own_entries.position
  on conflict do nothing;
$$;

revoke all on function public.backfill_own_words_achievements() from public, anon, authenticated;

select public.backfill_own_words_achievements();

create or replace function public.learner_achievements()
returns jsonb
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

  return (
    select jsonb_agg(
      jsonb_build_object(
        'family', families.family,
        'progress', families.progress,
        'next_tier', (
          select min(tiers.tier)
          from public.achievement_tiers() as tiers
          where tiers.family = families.family
            and not exists (
              select 1
              from public.achievements
              where achievements.learner_id = current_learner_id
                and achievements.family = tiers.family
                and achievements.tier = tiers.tier
            )
        ),
        'tiers', (
          select jsonb_agg(
            jsonb_build_object('tier', tiers.tier, 'earned_at', achievements.earned_at)
            order by tiers.tier
          )
          from public.achievement_tiers() as tiers
          left join public.achievements
            on achievements.learner_id = current_learner_id
            and achievements.family = tiers.family
            and achievements.tier = tiers.tier
          where tiers.family = families.family
        )
      )
      order by families.family_position
    )
    from (
      select distinct tiers.family, tiers.family_position, public.achievement_progress(current_learner_id, tiers.family) as progress
      from public.achievement_tiers() as tiers
    ) as families
  );
end;
$$;

revoke all on function public.learner_achievements() from public, anon;
grant execute on function public.learner_achievements() to authenticated;
