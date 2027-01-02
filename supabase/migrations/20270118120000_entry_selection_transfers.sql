create function public.library_matching_entries(
  p_learner_id uuid,
  p_library_id uuid,
  p_query text,
  p_collection_id uuid,
  p_unfiled boolean
)
returns setof public.learning_vocabulary_entries
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  search_text text := nullif(lower(btrim(regexp_replace(normalize(coalesce(p_query, ''), nfc), '\s+', ' ', 'g'))), '');
begin
  return query
  select entries.*
  from public.learning_vocabulary_entries as entries
  where entries.learner_id = p_learner_id
    and entries.library_id = p_library_id
    and exists (
      select 1
      from public.vocabulary_entries
      where vocabulary_entries.learning_vocabulary_entry_id = entries.id
        and vocabulary_entries.learner_id = p_learner_id
    )
    and (not coalesce(p_unfiled, false) or not exists (
      select 1
      from public.collection_memberships
      where collection_memberships.learning_vocabulary_entry_id = entries.id
        and collection_memberships.learner_id = p_learner_id
    ))
    and (p_collection_id is null or exists (
      select 1
      from public.collection_memberships
      where collection_memberships.collection_id = p_collection_id
        and collection_memberships.learning_vocabulary_entry_id = entries.id
        and collection_memberships.learner_id = p_learner_id
    ))
    and (search_text is null or exists (
      select 1
      from public.vocabulary_entries
      left join public.senses
        on senses.vocabulary_entry_id = vocabulary_entries.id
        and senses.learner_id = p_learner_id
      left join public.translations
        on translations.sense_id = senses.id
        and translations.learner_id = p_learner_id
      where vocabulary_entries.learning_vocabulary_entry_id = entries.id
        and vocabulary_entries.learner_id = p_learner_id
        and (
          strpos(lower(btrim(regexp_replace(normalize(vocabulary_entries.expression, nfc), '\s+', ' ', 'g'))), search_text) > 0
          or strpos(lower(btrim(regexp_replace(normalize(coalesce(translations.text, ''), nfc), '\s+', ' ', 'g'))), search_text) > 0
        )
    ));
end;
$$;

revoke all on function public.library_matching_entries(uuid, uuid, text, uuid, boolean) from public, anon, authenticated;

create or replace function public.library_page(p_learning_language_id uuid, p_query text DEFAULT NULL::text, p_collection_id uuid DEFAULT NULL::uuid, p_unfiled boolean DEFAULT false, p_progress_state text DEFAULT NULL::text, p_cursor text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_library_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  current_learner_id uuid := auth.uid();
  page_size integer := least(greatest(coalesce(p_limit, 50), 1), 500);
  cursor_created_at timestamptz;
  cursor_id uuid;
  shown_library_id uuid;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  perform 1
  from public.learning_languages
  where id = p_learning_language_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Learning Language is unavailable.';
  end if;

  if p_progress_state is not null and p_progress_state not in ('new', 'in_practice', 'learned') then
    raise exception 'Vocabulary Progress State is unavailable.';
  end if;

  if p_library_id is not null then
    select id into shown_library_id
    from public.libraries
    where id = p_library_id
      and learner_id = current_learner_id
      and learning_language_id = p_learning_language_id;

    if shown_library_id is null then
      raise exception 'Library is unavailable.';
    end if;
  end if;

  if p_collection_id is not null then
    select coalesce(shown_library_id, library_id) into shown_library_id
    from public.collections
    where id = p_collection_id
      and learner_id = current_learner_id
      and learning_language_id = p_learning_language_id
      and (p_library_id is null or library_id = p_library_id);

    if not found then
      raise exception 'Collection is unavailable.';
    end if;
  end if;

  shown_library_id := coalesce(shown_library_id, public.primary_library_id(current_learner_id, p_learning_language_id));

  if p_cursor is not null then
    begin
      cursor_created_at := split_part(p_cursor, '|', 1)::timestamptz;
      cursor_id := split_part(p_cursor, '|', 2)::uuid;
    exception when others then
      raise exception 'The Library cursor is invalid.';
    end;
  end if;

  return (
    with language_entries as (
      select learning_vocabulary_entries.*
      from public.learning_vocabulary_entries
      where learning_vocabulary_entries.learner_id = current_learner_id
        and learning_vocabulary_entries.learning_language_id = p_learning_language_id
        and learning_vocabulary_entries.library_id = shown_library_id
        and exists (
          select 1
          from public.vocabulary_entries
          where vocabulary_entries.learning_vocabulary_entry_id = learning_vocabulary_entries.id
            and vocabulary_entries.learner_id = current_learner_id
        )
    ), entry_states as (
      select states.learning_vocabulary_entry_id, states.state
      from public.vocabulary_entry_progress_states(current_learner_id, p_learning_language_id) as states
    ), filed_entries as (
      select distinct collection_memberships.learning_vocabulary_entry_id
      from public.collection_memberships
      where collection_memberships.learner_id = current_learner_id
        and collection_memberships.learning_language_id = p_learning_language_id
    ), matching_entries as (
      select matching.*
      from public.library_matching_entries(current_learner_id, shown_library_id, p_query, p_collection_id, p_unfiled) as matching
      where p_progress_state is null or exists (
        select 1
        from entry_states
        where entry_states.learning_vocabulary_entry_id = matching.id
          and entry_states.state = p_progress_state
      )
    ), page_rows as (
      select matching_entries.*
      from matching_entries
      where cursor_created_at is null
        or (matching_entries.created_at, matching_entries.id) < (cursor_created_at, cursor_id)
      order by matching_entries.created_at desc, matching_entries.id desc
      limit page_size + 1
    ), numbered_rows as (
      select page_rows.*, row_number() over (order by page_rows.created_at desc, page_rows.id desc) as position
      from page_rows
    ), shown_rows as (
      select numbered_rows.*
      from numbered_rows
      where numbered_rows.position <= page_size
    )
    select jsonb_build_object(
      'library_id', shown_library_id,
      'entries', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', first_entry.id,
            'learning_vocabulary_entry_id', shown_rows.id,
            'expression', btrim(first_entry.expression),
            'audio_clip_path', shown_rows.audio_clip_path,
            'audio_clip_duration_ms', shown_rows.audio_clip_duration_ms,
            'progress_state', (
              select entry_states.state
              from entry_states
              where entry_states.learning_vocabulary_entry_id = shown_rows.id
            ),
            'collection_ids', (
              select coalesce(jsonb_agg(collection_memberships.collection_id order by collection_memberships.created_at, collection_memberships.collection_id), '[]'::jsonb)
              from public.collection_memberships
              where collection_memberships.learning_vocabulary_entry_id = shown_rows.id
                and collection_memberships.learner_id = current_learner_id
            ),
            'senses', (
              select coalesce(jsonb_agg(
                jsonb_build_object(
                  'id', senses.id,
                  'translations', (
                    select coalesce(jsonb_agg(
                      jsonb_build_object('id', translations.id, 'text', translations.text, 'answer_language_tag', translations.answer_language_tag)
                      order by translations.created_at, translations.id
                    ), '[]'::jsonb)
                    from public.translations
                    where translations.sense_id = senses.id
                      and translations.learner_id = current_learner_id
                  ),
                  'examples', (
                    select coalesce(jsonb_agg(
                      jsonb_build_object(
                        'id', examples.id,
                        'text', examples.text,
                        'audio_clip_path', examples.audio_clip_path,
                        'audio_clip_duration_ms', examples.audio_clip_duration_ms,
                        'translations', (
                          select coalesce(jsonb_agg(
                            jsonb_build_object('id', example_translations.id, 'text', example_translations.text, 'answer_language_tag', example_translations.answer_language_tag)
                            order by example_translations.created_at, example_translations.id
                          ), '[]'::jsonb)
                          from public.example_translations
                          where example_translations.example_id = examples.id
                            and example_translations.learner_id = current_learner_id
                        )
                      )
                      order by examples.created_at, examples.id
                    ), '[]'::jsonb)
                    from public.sense_examples
                    join public.examples
                      on examples.id = sense_examples.example_id
                      and examples.learner_id = current_learner_id
                    where sense_examples.sense_id = senses.id
                      and sense_examples.learner_id = current_learner_id
                  )
                )
                order by vocabulary_entries.created_at, vocabulary_entries.id, senses.created_at, senses.id
              ), '[]'::jsonb)
              from public.vocabulary_entries
              join public.senses
                on senses.vocabulary_entry_id = vocabulary_entries.id
                and senses.learner_id = current_learner_id
              where vocabulary_entries.learning_vocabulary_entry_id = shown_rows.id
                and vocabulary_entries.learner_id = current_learner_id
            )
          )
          order by shown_rows.position
        )
        from shown_rows
        cross join lateral (
          select vocabulary_entries.id, vocabulary_entries.expression
          from public.vocabulary_entries
          where vocabulary_entries.learning_vocabulary_entry_id = shown_rows.id
            and vocabulary_entries.learner_id = current_learner_id
          order by vocabulary_entries.created_at, vocabulary_entries.id
          limit 1
        ) as first_entry
      ), '[]'::jsonb),
      'next_cursor', (
        select format('%s|%s', last_row.created_at, last_row.id)
        from shown_rows as last_row
        where last_row.position = page_size
          and exists (select 1 from numbered_rows where numbered_rows.position > page_size)
      ),
      'total_count', (select count(*) from language_entries),
      'matching_count', (select count(*) from matching_entries),
      'unfiled_count', (
        select count(*)
        from language_entries
        where not exists (
          select 1 from filed_entries where filed_entries.learning_vocabulary_entry_id = language_entries.id
        )
      )
    )
  );
end;
$function$;

create function public.library_entry_ids(
  p_library_id uuid,
  p_query text default null,
  p_collection_id uuid default null,
  p_unfiled boolean default false,
  p_progress_state text default null
)
returns uuid[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  shown_language_id uuid;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  select learning_language_id into shown_language_id
  from public.libraries
  where id = p_library_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Library is unavailable.';
  end if;

  return array(
    select matching.id
    from public.library_matching_entries(current_learner_id, p_library_id, p_query, p_collection_id, p_unfiled) as matching
    where p_progress_state is null or matching.id in (
      select states.learning_vocabulary_entry_id
      from public.vocabulary_entry_progress_states(current_learner_id, shown_language_id) as states
      where states.state = p_progress_state
    )
    order by matching.created_at desc, matching.id desc
  );
end;
$$;

revoke all on function public.library_entry_ids(uuid, text, uuid, boolean, text) from public, anon;
grant execute on function public.library_entry_ids(uuid, text, uuid, boolean, text) to authenticated;

create function public.insert_copied_entry(p_entry public.learning_vocabulary_entries, p_library_id uuid, p_copied_at timestamptz)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  source_bridge record;
  source_sense record;
  copied_entry_id uuid;
  copied_bridge_id uuid;
  copied_sense_id uuid;
begin
  insert into public.learning_vocabulary_entries (
    learner_id,
    learning_language_id,
    library_id,
    expression,
    is_copied_entry,
    from_library_copy,
    shared_audio_entry_id,
    audio_clip_path,
    audio_clip_duration_ms,
    created_at
  ) values (
    p_entry.learner_id,
    p_entry.learning_language_id,
    p_library_id,
    p_entry.expression,
    true,
    p_entry.from_library_copy,
    p_entry.shared_audio_entry_id,
    p_entry.audio_clip_path,
    p_entry.audio_clip_duration_ms,
    p_copied_at
  )
  on conflict (library_id, expression_identity) do nothing
  returning id into copied_entry_id;

  if copied_entry_id is null then
    return false;
  end if;

  for source_bridge in
    select
      vocabulary_entries.id,
      vocabulary_entries.study_pair_id,
      vocabulary_entries.expression,
      p_copied_at + row_number() over (order by vocabulary_entries.created_at, vocabulary_entries.id) * interval '1 microsecond' as copied_at
    from public.vocabulary_entries
    where vocabulary_entries.learning_vocabulary_entry_id = p_entry.id
      and vocabulary_entries.learner_id = p_entry.learner_id
    order by copied_at
  loop
    insert into public.vocabulary_entries (learner_id, study_pair_id, library_id, expression, created_at)
    values (p_entry.learner_id, source_bridge.study_pair_id, p_library_id, source_bridge.expression, source_bridge.copied_at)
    returning id into copied_bridge_id;

    for source_sense in
      select
        senses.id,
        p_copied_at + row_number() over (order by senses.created_at, senses.id) * interval '1 microsecond' as copied_at
      from public.senses
      where senses.vocabulary_entry_id = source_bridge.id
        and senses.learner_id = p_entry.learner_id
      order by copied_at
    loop
      insert into public.senses (learner_id, vocabulary_entry_id, created_at)
      values (p_entry.learner_id, copied_bridge_id, source_sense.copied_at)
      returning id into copied_sense_id;

      insert into public.translations (learner_id, sense_id, text, answer_language_tag, created_at)
      select
        p_entry.learner_id,
        copied_sense_id,
        translations.text,
        translations.answer_language_tag,
        p_copied_at + row_number() over (order by translations.created_at, translations.id) * interval '1 microsecond'
      from public.translations
      where translations.sense_id = source_sense.id
        and translations.learner_id = p_entry.learner_id;

      insert into public.sense_examples (learner_id, sense_id, example_id, created_at)
      select p_entry.learner_id, copied_sense_id, sense_examples.example_id, sense_examples.created_at
      from public.sense_examples
      where sense_examples.sense_id = source_sense.id
        and sense_examples.learner_id = p_entry.learner_id;
    end loop;
  end loop;

  return true;
end;
$$;

revoke all on function public.insert_copied_entry(public.learning_vocabulary_entries, uuid, timestamptz) from public, anon, authenticated;

create or replace function public.copy_vocabulary_entry_to_library(p_learning_vocabulary_entry_id uuid, p_library_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  selected_entry public.learning_vocabulary_entries%rowtype;
  target_library public.libraries%rowtype;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  select * into selected_entry
  from public.learning_vocabulary_entries
  where id = p_learning_vocabulary_entry_id
    and learner_id = current_learner_id
  for update;

  if not found then
    raise exception 'Vocabulary Entry is unavailable.';
  end if;

  select * into target_library
  from public.libraries
  where id = p_library_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Library is unavailable.';
  end if;

  if target_library.learning_language_id <> selected_entry.learning_language_id then
    raise exception 'Choose a Library of the same Learning Language.';
  end if;

  if exists (select 1 from public.themes where themes.library_id = target_library.id) then
    raise exception '“%” belongs to a Theme, and words cannot be copied into a Theme. Choose another Library.', target_library.name;
  end if;

  if not public.insert_copied_entry(selected_entry, target_library.id, now()) then
    raise exception '“%” already has “%”. Edit or delete that Vocabulary Entry first.', target_library.name, selected_entry.expression;
  end if;
end;
$$;

create function public.check_transfer_selection_size(p_learning_vocabulary_entry_ids uuid[])
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if coalesce(cardinality(p_learning_vocabulary_entry_ids), 0) = 0 then
    raise exception 'Select at least one Vocabulary Entry.';
  end if;

  if cardinality(p_learning_vocabulary_entry_ids) > 500 then
    raise exception 'Select at most 500 Vocabulary Entries.';
  end if;
end;
$$;

revoke all on function public.check_transfer_selection_size(uuid[]) from public, anon, authenticated;

create function public.vocabulary_entries_to_transfer(p_learner_id uuid, p_learning_vocabulary_entry_ids uuid[], p_library_id uuid)
returns table (entry_id uuid, skipped boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  target_library public.libraries%rowtype;
begin
  if p_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  perform public.check_transfer_selection_size(p_learning_vocabulary_entry_ids);

  select * into target_library
  from public.libraries
  where id = p_library_id
    and learner_id = p_learner_id;

  if not found then
    raise exception 'Library is unavailable.';
  end if;

  if exists (select 1 from public.themes where themes.library_id = target_library.id) then
    raise exception '“%” belongs to a Theme, and words cannot be moved or copied into a Theme. Choose another Library.', target_library.name;
  end if;

  if exists (
    select 1
    from unnest(p_learning_vocabulary_entry_ids) as selected(id)
    left join public.learning_vocabulary_entries as entries
      on entries.id = selected.id
      and entries.learner_id = p_learner_id
    where entries.id is null
  ) then
    raise exception 'Some of the selected Vocabulary Entries are unavailable. Select them again.';
  end if;

  if exists (
    select 1
    from public.learning_vocabulary_entries as entries
    where entries.id = any(p_learning_vocabulary_entry_ids)
      and entries.learning_language_id <> target_library.learning_language_id
  ) then
    raise exception 'Choose a Library of the same Learning Language.';
  end if;

  return query
  select
    entries.id,
    exists (
      select 1
      from public.learning_vocabulary_entries as existing
      where existing.library_id = target_library.id
        and existing.expression_identity = entries.expression_identity
    ) or row_number() over (partition by entries.expression_identity order by entries.created_at, entries.id) > 1
  from public.learning_vocabulary_entries as entries
  where entries.id = any(p_learning_vocabulary_entry_ids);
end;
$$;

revoke all on function public.vocabulary_entries_to_transfer(uuid, uuid[], uuid) from public, anon, authenticated;

create function public.lock_vocabulary_entries_transfer(p_learner_id uuid, p_learning_vocabulary_entry_ids uuid[], p_library_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.check_transfer_selection_size(p_learning_vocabulary_entry_ids);

  perform 1
  from public.libraries
  where id = p_library_id
    and learner_id = p_learner_id
  for update;

  perform 1
  from public.learning_vocabulary_entries
  where id = any(p_learning_vocabulary_entry_ids)
    and learner_id = p_learner_id
  order by id
  for update;
end;
$$;

revoke all on function public.lock_vocabulary_entries_transfer(uuid, uuid[], uuid) from public, anon, authenticated;

create or replace function public.award_own_words_achievements_from_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('app.entry_awards_deferred', true) = 'on' then
    return null;
  end if;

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

create or replace function public.award_library_reached_ten_entries_from_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('app.entry_awards_deferred', true) = 'on' then
    return null;
  end if;

  perform public.award_library_reached_ten_entries(new.library_id);
  return null;
end;
$$;

create function public.award_transferred_entries(p_learner_id uuid, p_library_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('app.entry_awards_deferred', '', true);
  perform public.award_own_words_achievements(p_learner_id);
  perform public.award_library_reached_ten_entries(p_library_id);
end;
$$;

revoke all on function public.award_transferred_entries(uuid, uuid) from public, anon, authenticated;

create function public.preview_vocabulary_entries_transfer(p_learning_vocabulary_entry_ids uuid[], p_library_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'transfer_count', count(*) filter (where not skipped),
    'skipped_count', count(*) filter (where skipped)
  )
  from public.vocabulary_entries_to_transfer(auth.uid(), p_learning_vocabulary_entry_ids, p_library_id);
$$;

revoke all on function public.preview_vocabulary_entries_transfer(uuid[], uuid) from public, anon;
grant execute on function public.preview_vocabulary_entries_transfer(uuid[], uuid) to authenticated;

create function public.move_vocabulary_entries_to_library(p_learning_vocabulary_entry_ids uuid[], p_library_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  moved_ids uuid[];
  skipped_ids uuid[];
begin
  perform public.lock_vocabulary_entries_transfer(auth.uid(), p_learning_vocabulary_entry_ids, p_library_id);

  select
    coalesce(array_agg(entry_id) filter (where not skipped), '{}'),
    coalesce(array_agg(entry_id) filter (where skipped), '{}')
  into moved_ids, skipped_ids
  from public.vocabulary_entries_to_transfer(auth.uid(), p_learning_vocabulary_entry_ids, p_library_id);

  insert into public.theme_moved_out_expressions (theme_id, expression)
  select themes.id, entries.expression
  from public.learning_vocabulary_entries as entries
  join public.themes on themes.library_id = entries.library_id
  where entries.id = any(moved_ids)
  on conflict do nothing;

  delete from public.collection_memberships
  where learning_vocabulary_entry_id = any(moved_ids);

  perform set_config('app.entry_awards_deferred', 'on', true);

  update public.learning_vocabulary_entries
  set library_id = p_library_id
  where id = any(moved_ids);

  perform public.award_transferred_entries(auth.uid(), p_library_id);

  return jsonb_build_object('transferred_count', cardinality(moved_ids), 'skipped_entry_ids', to_jsonb(skipped_ids));
end;
$$;

revoke all on function public.move_vocabulary_entries_to_library(uuid[], uuid) from public, anon;
grant execute on function public.move_vocabulary_entries_to_library(uuid[], uuid) to authenticated;

create function public.copy_vocabulary_entries_to_library(p_learning_vocabulary_entry_ids uuid[], p_library_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_entry public.learning_vocabulary_entries%rowtype;
  copied_count integer := 0;
  skipped_ids uuid[];
begin
  perform public.lock_vocabulary_entries_transfer(auth.uid(), p_learning_vocabulary_entry_ids, p_library_id);

  select coalesce(array_agg(entry_id) filter (where skipped), '{}')
  into skipped_ids
  from public.vocabulary_entries_to_transfer(auth.uid(), p_learning_vocabulary_entry_ids, p_library_id);

  perform set_config('app.entry_awards_deferred', 'on', true);

  for selected_entry in
    select *
    from public.learning_vocabulary_entries
    where id = any(p_learning_vocabulary_entry_ids)
      and id <> all(skipped_ids)
    order by created_at, id
  loop
    if public.insert_copied_entry(selected_entry, p_library_id, now() + copied_count * interval '1 microsecond') then
      copied_count := copied_count + 1;
    else
      skipped_ids := skipped_ids || selected_entry.id;
    end if;
  end loop;

  perform public.award_transferred_entries(auth.uid(), p_library_id);

  return jsonb_build_object('transferred_count', copied_count, 'skipped_entry_ids', to_jsonb(skipped_ids));
end;
$$;

revoke all on function public.copy_vocabulary_entries_to_library(uuid[], uuid) from public, anon;
grant execute on function public.copy_vocabulary_entries_to_library(uuid[], uuid) to authenticated;
