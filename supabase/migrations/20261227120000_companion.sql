create or replace function public.accessory_catalogue()
returns table (id text, slot text, family text, tier integer, catalogue_position integer)
language sql
immutable
set search_path = ''
as $$
  select id, slot, family, tier, catalogue_position
  from (values
    ('knitted_scarf', 'neck', null, null, 1),
    ('bow_tie', 'neck', 'longest_daily_streak', 3, 2),
    ('tie', 'neck', 'longest_daily_streak', 7, 3),
    ('bandana', 'neck', 'longest_daily_streak', 14, 4),
    ('striped_scarf', 'neck', 'longest_daily_streak', 30, 5),
    ('jabot', 'neck', 'longest_daily_streak', 60, 6),
    ('bolo_tie', 'neck', 'longest_daily_streak', 100, 7),
    ('silver_medal', 'neck', 'longest_daily_streak', 200, 8),
    ('gold_medal', 'neck', 'longest_daily_streak', 365, 9),
    ('round_glasses', 'eyes', 'own_words', 10, 10),
    ('half_moon_glasses', 'eyes', 'own_words', 100, 11),
    ('sunglasses', 'eyes', 'own_words', 500, 12),
    ('monocle', 'eyes', 'own_words', 1000, 13),
    ('toothbrush_moustache', 'face', 'completed_lessons', 1, 14),
    ('horseshoe_moustache', 'face', 'completed_lessons', 10, 15),
    ('curled_moustache', 'face', 'completed_lessons', 100, 16),
    ('sideburns', 'face', 'completed_lessons', 500, 17),
    ('beret', 'head', 'published_libraries', 1, 18),
    ('knit_beanie', 'head', 'published_libraries', 5, 19),
    ('top_hat', 'head', 'published_libraries', 10, 20),
    ('cap', 'head', 'library_adds', 1, 21),
    ('mortarboard', 'head', 'library_adds', 10, 22),
    ('crown', 'head', 'library_adds', 100, 23)
  ) as accessories(id, slot, family, tier, catalogue_position);
$$;

revoke all on function public.accessory_catalogue() from public, anon, authenticated;

create table public.companions (
  learner_id uuid primary key references auth.users(id) on delete cascade,
  name text check (name is null or (char_length(name) between 1 and 40 and name = btrim(name))),
  created_at timestamptz not null default now()
);

alter table public.companions enable row level security;
revoke all on public.companions from anon, authenticated;

create table public.companion_equipment (
  learner_id uuid not null references public.companions(learner_id) on delete cascade,
  slot text not null check (slot in ('head', 'eyes', 'face', 'neck')),
  accessory_id text not null,
  primary key (learner_id, slot)
);

alter table public.companion_equipment enable row level security;
revoke all on public.companion_equipment from anon, authenticated;

create or replace function public.create_companion(p_learner_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  with created as (
    insert into public.companions (learner_id)
    values (p_learner_id)
    on conflict do nothing
    returning learner_id
  )
  insert into public.companion_equipment (learner_id, slot, accessory_id)
  select learner_id, 'neck', 'knitted_scarf'
  from created;
$$;

revoke all on function public.create_companion(uuid) from public, anon, authenticated;

create or replace function public.create_companion_on_sign_up()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.create_companion(new.id);
  return new;
end;
$$;

revoke all on function public.create_companion_on_sign_up() from public, anon, authenticated;

create trigger create_companion_on_sign_up
after insert on auth.users
for each row execute function public.create_companion_on_sign_up();

select public.create_companion(users.id)
from auth.users;

create or replace function public.owns_accessory(p_learner_id uuid, p_accessory_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.accessory_catalogue() as accessories
    where accessories.id = p_accessory_id
      and (
        accessories.family is null
        or exists (
          select 1
          from public.achievements
          where achievements.learner_id = p_learner_id
            and achievements.family = accessories.family
            and achievements.tier = accessories.tier
        )
      )
  );
$$;

revoke all on function public.owns_accessory(uuid, text) from public, anon, authenticated;

create or replace function public.provision_current_companion()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;
  perform public.create_companion(current_learner_id);
  return current_learner_id;
end;
$$;

revoke all on function public.provision_current_companion() from public, anon, authenticated;

create or replace function public.companion_read(p_learner_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'name', companions.name,
    'equipped', coalesce((
      select jsonb_object_agg(equipment.slot, equipment.accessory_id)
      from public.companion_equipment as equipment
      where equipment.learner_id = p_learner_id
    ), '{}'::jsonb),
    'accessories', (
      select jsonb_agg(
        jsonb_build_object(
          'id', accessories.id,
          'slot', accessories.slot,
          'family', accessories.family,
          'tier', accessories.tier,
          'owned', public.owns_accessory(p_learner_id, accessories.id),
          'equipped', exists (
            select 1
            from public.companion_equipment as equipment
            where equipment.learner_id = p_learner_id
              and equipment.accessory_id = accessories.id
          )
        )
        order by accessories.catalogue_position
      )
      from public.accessory_catalogue() as accessories
    )
  )
  from public.companions
  where companions.learner_id = p_learner_id;
$$;

revoke all on function public.companion_read(uuid) from public, anon, authenticated;

create or replace function public.learner_companion()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  return public.companion_read(public.provision_current_companion());
end;
$$;

revoke all on function public.learner_companion() from public, anon;
grant execute on function public.learner_companion() to authenticated;

create or replace function public.equip_accessory(p_accessory_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := public.provision_current_companion();
  accessory_slot text;
begin
  select slot into accessory_slot
  from public.accessory_catalogue()
  where id = p_accessory_id;

  if accessory_slot is null then
    raise exception 'This Accessory does not exist.';
  end if;

  if not public.owns_accessory(current_learner_id, p_accessory_id) then
    raise exception 'This Accessory is not owned yet.';
  end if;

  insert into public.companion_equipment (learner_id, slot, accessory_id)
  values (current_learner_id, accessory_slot, p_accessory_id)
  on conflict (learner_id, slot) do update set accessory_id = excluded.accessory_id;

  return public.companion_read(current_learner_id);
end;
$$;

revoke all on function public.equip_accessory(text) from public, anon;
grant execute on function public.equip_accessory(text) to authenticated;

create or replace function public.unequip_accessory(p_slot text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := public.provision_current_companion();
begin
  if p_slot is null or p_slot not in ('head', 'eyes', 'face', 'neck') then
    raise exception 'This Accessory slot does not exist.';
  end if;

  delete from public.companion_equipment
  where learner_id = current_learner_id
    and slot = p_slot;

  return public.companion_read(current_learner_id);
end;
$$;

revoke all on function public.unequip_accessory(text) from public, anon;
grant execute on function public.unequip_accessory(text) to authenticated;

create or replace function public.set_companion_name(p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := public.provision_current_companion();
  trimmed text := nullif(btrim(coalesce(p_name, '')), '');
begin
  if char_length(trimmed) > 40 then
    raise exception 'A Companion name can be at most 40 characters.';
  end if;

  update public.companions
  set name = trimmed
  where learner_id = current_learner_id;

  return public.companion_read(current_learner_id);
end;
$$;

revoke all on function public.set_companion_name(text) from public, anon;
grant execute on function public.set_companion_name(text) to authenticated;
