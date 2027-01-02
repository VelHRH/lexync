drop function public.move_vocabulary_entry_to_library(uuid, uuid);
drop function public.copy_vocabulary_entry_to_library(uuid, uuid);
drop function public.move_vocabulary_entries_to_library(uuid[], uuid);
drop function public.copy_vocabulary_entries_to_library(uuid[], uuid);
drop function public.insert_copied_entry(public.learning_vocabulary_entries, uuid, timestamptz);

create function public.file_transferred_entries(p_learning_vocabulary_entry_ids uuid[], p_library_id uuid, p_collection_id uuid, p_collection_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_collection_id uuid := p_collection_id;
begin
  if p_collection_id is not null and p_collection_name is not null then
    raise exception 'Choose a Collection or name a new one, not both.';
  end if;

  if p_collection_id is not null then
    perform 1
    from public.collections
    where id = p_collection_id
      and library_id = p_library_id
      and learner_id = auth.uid()
    for key share;

    if not found then
      raise exception 'Collection is unavailable.';
    end if;
  end if;

  if cardinality(p_learning_vocabulary_entry_ids) = 0 then
    return;
  end if;

  if p_collection_name is not null then
    select (public.create_collection(libraries.learning_language_id, p_collection_name, libraries.id) ->> 'id')::uuid
    into target_collection_id
    from public.libraries
    where libraries.id = p_library_id;
  end if;

  if target_collection_id is null then
    return;
  end if;

  insert into public.collection_memberships (learner_id, collection_id, learning_language_id, learning_vocabulary_entry_id)
  select entries.learner_id, target_collection_id, entries.learning_language_id, entries.id
  from public.learning_vocabulary_entries as entries
  where entries.id = any(p_learning_vocabulary_entry_ids);
end;
$$;

revoke all on function public.file_transferred_entries(uuid[], uuid, uuid, text) from public, anon, authenticated;

create function public.insert_copied_entry(p_entry public.learning_vocabulary_entries, p_library_id uuid, p_copied_at timestamptz)
returns uuid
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
    return null;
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

  return copied_entry_id;
end;
$$;

revoke all on function public.insert_copied_entry(public.learning_vocabulary_entries, uuid, timestamptz) from public, anon, authenticated;

create function public.move_vocabulary_entry_to_library(
  p_learning_vocabulary_entry_id uuid,
  p_library_id uuid,
  p_collection_id uuid default null,
  p_collection_name text default null
)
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

  if target_library.id = selected_entry.library_id then
    raise exception 'The Vocabulary Entry is already in this Library.';
  end if;

  if exists (select 1 from public.themes where themes.library_id = target_library.id) then
    raise exception '“%” belongs to a Theme, and words cannot be moved into a Theme. Choose another Library.', target_library.name;
  end if;

  if exists (
    select 1
    from public.learning_vocabulary_entries
    where library_id = target_library.id
      and expression_identity = selected_entry.expression_identity
  ) then
    raise exception '“%” already has “%”. Edit or delete that Vocabulary Entry first.', target_library.name, selected_entry.expression;
  end if;

  insert into public.theme_moved_out_expressions (theme_id, expression)
  select themes.id, selected_entry.expression
  from public.themes
  where themes.library_id = selected_entry.library_id
  on conflict do nothing;

  delete from public.collection_memberships
  where learning_vocabulary_entry_id = selected_entry.id;

  update public.learning_vocabulary_entries
  set library_id = target_library.id
  where id = selected_entry.id;

  perform public.file_transferred_entries(array[selected_entry.id], target_library.id, p_collection_id, p_collection_name);
end;
$$;

revoke all on function public.move_vocabulary_entry_to_library(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.move_vocabulary_entry_to_library(uuid, uuid, uuid, text) to authenticated;

create function public.copy_vocabulary_entry_to_library(
  p_learning_vocabulary_entry_id uuid,
  p_library_id uuid,
  p_collection_id uuid default null,
  p_collection_name text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  selected_entry public.learning_vocabulary_entries%rowtype;
  target_library public.libraries%rowtype;
  copied_entry_id uuid;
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

  copied_entry_id := public.insert_copied_entry(selected_entry, target_library.id, now());

  if copied_entry_id is null then
    raise exception '“%” already has “%”. Edit or delete that Vocabulary Entry first.', target_library.name, selected_entry.expression;
  end if;

  perform public.file_transferred_entries(array[copied_entry_id], target_library.id, p_collection_id, p_collection_name);
end;
$$;

revoke all on function public.copy_vocabulary_entry_to_library(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.copy_vocabulary_entry_to_library(uuid, uuid, uuid, text) to authenticated;

create function public.move_vocabulary_entries_to_library(
  p_learning_vocabulary_entry_ids uuid[],
  p_library_id uuid,
  p_collection_id uuid default null,
  p_collection_name text default null
)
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

  perform public.file_transferred_entries(moved_ids, p_library_id, p_collection_id, p_collection_name);
  perform public.award_transferred_entries(auth.uid(), p_library_id);

  return jsonb_build_object('transferred_count', cardinality(moved_ids), 'skipped_entry_ids', to_jsonb(skipped_ids));
end;
$$;

revoke all on function public.move_vocabulary_entries_to_library(uuid[], uuid, uuid, text) from public, anon;
grant execute on function public.move_vocabulary_entries_to_library(uuid[], uuid, uuid, text) to authenticated;

create function public.copy_vocabulary_entries_to_library(
  p_learning_vocabulary_entry_ids uuid[],
  p_library_id uuid,
  p_collection_id uuid default null,
  p_collection_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_entry public.learning_vocabulary_entries%rowtype;
  copied_entry_id uuid;
  copied_ids uuid[] := '{}';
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
    copied_entry_id := public.insert_copied_entry(selected_entry, p_library_id, now() + cardinality(copied_ids) * interval '1 microsecond');
    if copied_entry_id is null then
      skipped_ids := skipped_ids || selected_entry.id;
    else
      copied_ids := copied_ids || copied_entry_id;
    end if;
  end loop;

  perform public.file_transferred_entries(copied_ids, p_library_id, p_collection_id, p_collection_name);
  perform public.award_transferred_entries(auth.uid(), p_library_id);

  return jsonb_build_object('transferred_count', cardinality(copied_ids), 'skipped_entry_ids', to_jsonb(skipped_ids));
end;
$$;

revoke all on function public.copy_vocabulary_entries_to_library(uuid[], uuid, uuid, text) from public, anon;
grant execute on function public.copy_vocabulary_entries_to_library(uuid[], uuid, uuid, text) to authenticated;
