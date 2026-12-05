create table public.reputation_awards (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (reason in ('library_reached_ten_entries', 'library_added')),
  points integer not null check (points > 0),
  library_id uuid references public.libraries(id) on delete set null,
  adder_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create unique index reputation_awards_library_reached_ten_entries
on public.reputation_awards (library_id)
where reason = 'library_reached_ten_entries';

create unique index reputation_awards_library_added
on public.reputation_awards (learner_id, adder_id)
where reason = 'library_added';

create index reputation_awards_learner on public.reputation_awards (learner_id);

alter table public.reputation_awards enable row level security;
revoke all on public.reputation_awards from anon, authenticated;

create or replace function public.award_library_reached_ten_entries(p_library_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_library public.libraries%rowtype;
begin
  if p_library_id is null or exists (
    select 1
    from public.reputation_awards
    where reason = 'library_reached_ten_entries'
      and library_id = p_library_id
  ) then
    return;
  end if;

  select * into selected_library
  from public.libraries
  where id = p_library_id;

  if not found or selected_library.is_copy then
    return;
  end if;

  if (
    select count(*)
    from public.learning_vocabulary_entries
    where learning_vocabulary_entries.library_id = selected_library.id
      and exists (
        select 1
        from public.vocabulary_entries
        where vocabulary_entries.learning_vocabulary_entry_id = learning_vocabulary_entries.id
      )
  ) < 10 then
    return;
  end if;

  insert into public.reputation_awards (learner_id, reason, points, library_id)
  values (selected_library.learner_id, 'library_reached_ten_entries', 5, selected_library.id)
  on conflict do nothing;
end;
$$;

revoke all on function public.award_library_reached_ten_entries(uuid) from public, anon, authenticated;

create or replace function public.award_library_reached_ten_entries_from_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.award_library_reached_ten_entries(new.library_id);
  return null;
end;
$$;

revoke all on function public.award_library_reached_ten_entries_from_entry() from public, anon, authenticated;

create trigger award_library_reached_ten_entries
after insert or update of library_id on public.vocabulary_entries
for each row execute function public.award_library_reached_ten_entries_from_entry();

create or replace function public.award_library_added()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.learner_id <> new.author_id then
    insert into public.reputation_awards (learner_id, reason, points, library_id, adder_id)
    values (new.author_id, 'library_added', 10, new.source_library_id, new.learner_id)
    on conflict do nothing;
  end if;
  return null;
end;
$$;

revoke all on function public.award_library_added() from public, anon, authenticated;

create trigger award_library_added
after insert on public.library_adds
for each row execute function public.award_library_added();

select public.award_library_reached_ten_entries(libraries.id)
from public.libraries
where not libraries.is_copy;

insert into public.reputation_awards (learner_id, reason, points, library_id, adder_id, created_at)
select distinct on (library_adds.author_id, library_adds.learner_id)
  library_adds.author_id, 'library_added', 10, library_adds.source_library_id, library_adds.learner_id, library_adds.created_at
from public.library_adds
where library_adds.learner_id <> library_adds.author_id
order by library_adds.author_id, library_adds.learner_id, library_adds.created_at
on conflict do nothing;

create or replace function public.reputation_ranks()
returns table (name text, threshold integer)
language sql
immutable
set search_path = ''
as $$
  values ('Newcomer', 0), ('Collector', 50), ('Curator', 200), ('Lexicographer', 500), ('Luminary', 1500);
$$;

revoke all on function public.reputation_ranks() from public, anon, authenticated;

create or replace function public.reputation_rank(p_reputation integer)
returns text
language sql
immutable
security definer
set search_path = ''
as $$
  select ranks.name
  from public.reputation_ranks() as ranks
  where ranks.threshold <= greatest(p_reputation, 0)
  order by ranks.threshold desc
  limit 1;
$$;

revoke all on function public.reputation_rank(integer) from public, anon;
grant execute on function public.reputation_rank(integer) to authenticated;

create or replace function public.learner_reputation_points(p_learner_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(points), 0)::integer
  from public.reputation_awards
  where learner_id = p_learner_id;
$$;

revoke all on function public.learner_reputation_points(uuid) from public, anon, authenticated;

create or replace function public.learner_reputation()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  points integer;
  next_threshold integer;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  points := public.learner_reputation_points(current_learner_id);
  next_threshold := (
    select min(ranks.threshold)
    from public.reputation_ranks() as ranks
    where ranks.threshold > points
  );

  return jsonb_build_object(
    'reputation', points,
    'rank', public.reputation_rank(points),
    'next_rank', case when next_threshold is null then null else public.reputation_rank(next_threshold) end,
    'next_rank_at', next_threshold
  );
end;
$$;

revoke all on function public.learner_reputation() from public, anon;
grant execute on function public.learner_reputation() to authenticated;

create or replace function public.author_page(p_username text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  author public.learner_profiles%rowtype;
  points integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.';
  end if;

  select * into author
  from public.learner_profiles
  where lower(username) = lower(btrim(coalesce(p_username, '')));

  if not found then
    raise exception 'Author is unavailable.';
  end if;

  points := public.learner_reputation_points(author.learner_id);

  return jsonb_build_object(
    'username', author.username,
    'reputation', points,
    'rank', public.reputation_rank(points),
    'libraries', coalesce((
      select jsonb_agg(public.catalogue_card_json(libraries) order by public.library_add_count(libraries.id) desc, libraries.published_at desc, libraries.id desc)
      from public.libraries
      where libraries.learner_id = author.learner_id
        and libraries.visibility = 'published'
        and not libraries.hidden
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.author_page(text) from public, anon;
grant execute on function public.author_page(text) to authenticated;
