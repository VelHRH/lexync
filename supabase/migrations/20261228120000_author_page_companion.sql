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
    'companion', jsonb_build_object(
      'name', (select companions.name from public.companions where companions.learner_id = author.learner_id),
      'equipped', coalesce((
        select jsonb_object_agg(equipment.slot, equipment.accessory_id)
        from public.companion_equipment as equipment
        where equipment.learner_id = author.learner_id
      ), '{}'::jsonb)
    ),
    'achievements', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'family', families.family,
          'tiers', (
            select jsonb_agg(jsonb_build_object('tier', achievements.tier, 'earned_at', achievements.earned_at) order by achievements.tier)
            from public.achievements
            where achievements.learner_id = author.learner_id
              and achievements.family = families.family
          )
        )
        order by families.family_position
      )
      from (
        select distinct tiers.family, tiers.family_position
        from public.achievement_tiers() as tiers
        where tiers.family in ('published_libraries', 'library_adds')
      ) as families
      where exists (
        select 1
        from public.achievements
        where achievements.learner_id = author.learner_id
          and achievements.family = families.family
      )
    ), '[]'::jsonb),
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
