alter table public.companions
add column reveals_since timestamptz not null default now();

create table public.accessory_reveals (
  learner_id uuid not null references public.companions(learner_id) on delete cascade,
  accessory_id text not null,
  revealed_at timestamptz not null default now(),
  primary key (learner_id, accessory_id)
);

alter table public.accessory_reveals enable row level security;
revoke all on public.accessory_reveals from anon, authenticated;

create or replace function public.accessory_reveals_read(p_learner_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', accessories.id,
      'slot', accessories.slot,
      'family', accessories.family,
      'tier', accessories.tier,
      'retroactive', achievements.earned_at < companions.reveals_since
    )
    order by accessories.catalogue_position
  ), '[]'::jsonb)
  from public.accessory_catalogue() as accessories
  join public.achievements
    on achievements.learner_id = p_learner_id
    and achievements.family = accessories.family
    and achievements.tier = accessories.tier
  join public.companions
    on companions.learner_id = p_learner_id
  where not exists (
    select 1
    from public.accessory_reveals
    where accessory_reveals.learner_id = p_learner_id
      and accessory_reveals.accessory_id = accessories.id
  );
$$;

revoke all on function public.accessory_reveals_read(uuid) from public, anon, authenticated;

create or replace function public.unrevealed_accessories()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public.accessory_reveals_read(public.provision_current_companion());
end;
$$;

revoke all on function public.unrevealed_accessories() from public, anon;
grant execute on function public.unrevealed_accessories() to authenticated;

create or replace function public.mark_accessories_revealed(p_accessory_ids text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := public.provision_current_companion();
begin
  insert into public.accessory_reveals (learner_id, accessory_id)
  select distinct current_learner_id, accessories.id
  from public.accessory_catalogue() as accessories
  where accessories.id = any(coalesce(p_accessory_ids, array[]::text[]))
    and accessories.family is not null
    and public.owns_accessory(current_learner_id, accessories.id)
  on conflict do nothing;

  return public.accessory_reveals_read(current_learner_id);
end;
$$;

revoke all on function public.mark_accessories_revealed(text[]) from public, anon;
grant execute on function public.mark_accessories_revealed(text[]) to authenticated;
