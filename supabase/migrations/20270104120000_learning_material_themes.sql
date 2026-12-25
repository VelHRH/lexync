alter table public.themes drop constraint themes_source_kind_check;
alter table public.themes add constraint themes_source_kind_check check (source_kind in ('general_topic', 'music_artist', 'learning_material'));

create function public.learning_material_theme_source_is_valid(p_learner_id uuid, p_learning_language_id uuid, p_source jsonb)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    jsonb_typeof(p_source) = 'object'
      and jsonb_typeof(p_source -> 'passages') = 'array'
      and jsonb_array_length(p_source -> 'passages') between 1 and 100
      and (
        select count(distinct passage.value ->> 'id') = count(*)
          and bool_and(
            case
              when coalesce(passage.value ->> 'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then false
              else exists (
                select 1
                from public.learning_material_passages as passages
                join public.learning_materials as materials
                  on materials.id = passages.material_id
                  and materials.learner_id = passages.learner_id
                  and materials.learning_language_id = passages.learning_language_id
                where passages.id = (passage.value ->> 'id')::uuid
                  and passages.learner_id = p_learner_id
                  and passages.learning_language_id = p_learning_language_id
                  and materials.status = 'ready'
              )
            end
          )
        from jsonb_array_elements(p_source -> 'passages') as passage
      ),
    false
  );
$$;

revoke all on function public.learning_material_theme_source_is_valid(uuid, uuid, jsonb) from public, anon, authenticated;

create function public.learning_material_position_is_general(p_position jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_typeof(p_position) = 'object' and p_position ? 'subtopic' and not p_position ? 'passageIndex', false);
$$;

revoke all on function public.learning_material_position_is_general(jsonb) from public, anon, authenticated;

create function public.learning_material_source_position_is_valid(p_source jsonb, p_position jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  passage_count integer;
  reached_index integer;
  reached_sentence integer;
  next_point jsonb;
  next_index integer;
  next_sentence integer;
begin
  if jsonb_typeof(p_position) is distinct from 'object' or jsonb_typeof(p_source -> 'passages') is distinct from 'array' then
    return false;
  end if;

  if public.learning_material_position_is_general(p_position) then
    return jsonb_typeof(p_position -> 'subtopic') = 'string' and length(btrim(p_position ->> 'subtopic')) > 0;
  end if;

  passage_count := jsonb_array_length(p_source -> 'passages');

  if coalesce(p_position ->> 'passageIndex', '') !~ '^[0-9]+$' or coalesce(p_position ->> 'sentence', '') !~ '^[0-9]+$' then
    return false;
  end if;

  reached_index := (p_position ->> 'passageIndex')::integer;
  reached_sentence := (p_position ->> 'sentence')::integer;

  if reached_index >= passage_count or reached_sentence < 1
    or p_position ->> 'passageId' is distinct from p_source -> 'passages' -> reached_index ->> 'id' then
    return false;
  end if;

  next_point := p_position -> 'next';

  if next_point is null or jsonb_typeof(next_point) = 'null' then
    return true;
  end if;

  if jsonb_typeof(next_point) <> 'object'
    or coalesce(next_point ->> 'passageIndex', '') !~ '^[0-9]+$'
    or coalesce(next_point ->> 'sentence', '') !~ '^[0-9]+$' then
    return false;
  end if;

  next_index := (next_point ->> 'passageIndex')::integer;
  next_sentence := (next_point ->> 'sentence')::integer;

  return next_index < passage_count
    and next_sentence >= 1
    and next_point ->> 'passageId' is not distinct from p_source -> 'passages' -> next_index ->> 'id'
    and (next_index, next_sentence) > (reached_index, reached_sentence);
end;
$$;

revoke all on function public.learning_material_source_position_is_valid(jsonb, jsonb) from public, anon, authenticated;

create function public.learning_material_source_position_advances(p_from jsonb, p_to jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when public.learning_material_position_is_general(p_from) then public.learning_material_position_is_general(p_to)
    when public.learning_material_position_is_general(p_to) then true
    else ((p_to ->> 'passageIndex')::integer, (p_to ->> 'sentence')::integer) > ((p_from ->> 'passageIndex')::integer, (p_from ->> 'sentence')::integer)
  end;
$$;

revoke all on function public.learning_material_source_position_advances(jsonb, jsonb) from public, anon, authenticated;

create function public.learning_material_theme_passages(p_theme_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  selected_theme public.themes%rowtype;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  select * into selected_theme
  from public.themes
  where id = p_theme_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Theme is unavailable.';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object('id', passage.value ->> 'id', 'text', passages.passage_text) order by passage.ordinality)
    from jsonb_array_elements(case when selected_theme.source_kind = 'learning_material' then selected_theme.source -> 'passages' else '[]'::jsonb end) with ordinality as passage(value, ordinality)
    left join public.learning_material_passages as passages
      on passages.id::text = passage.value ->> 'id'
      and passages.learner_id = current_learner_id
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.learning_material_theme_passages(uuid) from public, anon;
grant execute on function public.learning_material_theme_passages(uuid) to authenticated;

do $$
declare
  definition text;
  patched text;
begin
  definition := pg_get_functiondef('public.create_theme(uuid, text, text, text, jsonb, jsonb, jsonb)'::regprocedure);
  patched := replace(definition,
    $old$p_source_kind not in ('general_topic', 'music_artist') then$old$,
    $new$p_source_kind not in ('general_topic', 'music_artist', 'learning_material') then$new$);
  patched := replace(patched,
    $old$  if p_source_position is null or jsonb_typeof(p_source_position) <> 'object' then
    raise exception 'Source Position is required.';
  end if;
$old$,
    $new$  if p_source_position is null or jsonb_typeof(p_source_position) <> 'object' then
    raise exception 'Source Position is required.';
  end if;

  if p_source_kind = 'learning_material' and not public.learning_material_theme_source_is_valid(current_learner_id, p_learning_language_id, p_source) then
    raise exception 'A Learning Material Theme needs the passages that cover it.';
  end if;

  if p_source_kind = 'learning_material' and not public.learning_material_source_position_is_valid(p_source, p_source_position) then
    raise exception 'The Source Position is not in the Learning Material Theme Source.';
  end if;
$new$);
  patched := replace(patched,
    $old$case when p_source_kind = 'music_artist' then p_source else '{}'::jsonb end$old$,
    $new$case when p_source_kind in ('music_artist', 'learning_material') then p_source else '{}'::jsonb end$new$);
  if patched = definition or patched !~ 'learning_material_source_position_is_valid' or patched !~ 'in \(''music_artist'', ''learning_material''\) then p_source' then
    raise exception 'create_theme could not be patched for Learning Material Themes.';
  end if;
  execute patched;

  definition := pg_get_functiondef('public.continue_theme(uuid, jsonb, jsonb, jsonb)'::regprocedure);
  patched := replace(definition,
    $old$    if p_source_position is null or jsonb_typeof(p_source_position) <> 'object' then
      raise exception 'Source Position is required.';
    end if;
$old$,
    $new$    if p_source_position is null or jsonb_typeof(p_source_position) <> 'object' then
      raise exception 'Source Position is required.';
    end if;

    if selected_theme.source_kind = 'learning_material' then
      if not public.learning_material_source_position_is_valid(selected_theme.source, p_source_position) then
        raise exception 'The Source Position is not in the Learning Material Theme Source.';
      end if;

      if not public.learning_material_source_position_advances(selected_theme.source_position, p_source_position) then
        raise exception 'A Learning Material Theme never walks a sentence again.';
      end if;
    end if;
$new$);
  if patched = definition then
    raise exception 'continue_theme could not be patched for Learning Material Themes.';
  end if;
  execute patched;
end;
$$;
