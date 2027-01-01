alter table public.learning_vocabulary_entries
  add column is_copied_entry boolean not null default false;

alter table public.learning_vocabulary_entries
  drop constraint learning_vocabulary_entries_audio_clip_check,
  add constraint learning_vocabulary_entries_audio_clip_check check (
    (audio_clip_path is null and audio_clip_duration_ms is null)
    or (
      audio_clip_path is not null
      and audio_clip_duration_ms is not null
      and audio_clip_duration_ms > 0
      and (
        shared_audio_entry_id is not null
        or audio_clip_path like learner_id::text || '/' || learning_language_id::text || '/' || id::text || '/%'
        or (is_copied_entry and audio_clip_path like learner_id::text || '/' || learning_language_id::text || '/%')
      )
    )
  );

drop index public.learning_vocabulary_entries_own_audio_clip_path;

create unique index learning_vocabulary_entries_own_audio_clip_path
on public.learning_vocabulary_entries (audio_clip_path)
where shared_audio_entry_id is null and not is_copied_entry;

create policy learner_reads_copied_entry_audio_clip_objects on storage.objects
for select to authenticated
using (
  bucket_id = 'vocabulary-audio-clips'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and exists (
    select 1
    from public.learning_vocabulary_entries
    where learning_vocabulary_entries.audio_clip_path = objects.name
      and learning_vocabulary_entries.learner_id = (select auth.uid())
  )
);

create function public.copy_vocabulary_entry_to_library(p_learning_vocabulary_entry_id uuid, p_library_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  selected_entry public.learning_vocabulary_entries%rowtype;
  target_library public.libraries%rowtype;
  source_bridge record;
  source_sense record;
  copied_entry_id uuid;
  copied_bridge_id uuid;
  copied_sense_id uuid;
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

  insert into public.learning_vocabulary_entries (
    learner_id,
    learning_language_id,
    library_id,
    expression,
    is_copied_entry,
    from_library_copy,
    shared_audio_entry_id,
    audio_clip_path,
    audio_clip_duration_ms
  ) values (
    current_learner_id,
    selected_entry.learning_language_id,
    target_library.id,
    selected_entry.expression,
    true,
    selected_entry.from_library_copy,
    selected_entry.shared_audio_entry_id,
    selected_entry.audio_clip_path,
    selected_entry.audio_clip_duration_ms
  )
  on conflict (library_id, expression_identity) do nothing
  returning id into copied_entry_id;

  if copied_entry_id is null then
    raise exception '“%” already has “%”. Edit or delete that Vocabulary Entry first.', target_library.name, selected_entry.expression;
  end if;

  for source_bridge in
    select
      vocabulary_entries.id,
      vocabulary_entries.study_pair_id,
      vocabulary_entries.expression,
      now() + row_number() over (order by vocabulary_entries.created_at, vocabulary_entries.id) * interval '1 microsecond' as copied_at
    from public.vocabulary_entries
    where vocabulary_entries.learning_vocabulary_entry_id = selected_entry.id
      and vocabulary_entries.learner_id = current_learner_id
    order by copied_at
  loop
    insert into public.vocabulary_entries (learner_id, study_pair_id, library_id, expression, created_at)
    values (current_learner_id, source_bridge.study_pair_id, target_library.id, source_bridge.expression, source_bridge.copied_at)
    returning id into copied_bridge_id;

    for source_sense in
      select
        senses.id,
        now() + row_number() over (order by senses.created_at, senses.id) * interval '1 microsecond' as copied_at
      from public.senses
      where senses.vocabulary_entry_id = source_bridge.id
        and senses.learner_id = current_learner_id
      order by copied_at
    loop
      insert into public.senses (learner_id, vocabulary_entry_id, created_at)
      values (current_learner_id, copied_bridge_id, source_sense.copied_at)
      returning id into copied_sense_id;

      insert into public.translations (learner_id, sense_id, text, answer_language_tag, created_at)
      select
        current_learner_id,
        copied_sense_id,
        translations.text,
        translations.answer_language_tag,
        now() + row_number() over (order by translations.created_at, translations.id) * interval '1 microsecond'
      from public.translations
      where translations.sense_id = source_sense.id
        and translations.learner_id = current_learner_id;

      insert into public.sense_examples (learner_id, sense_id, example_id, created_at)
      select current_learner_id, copied_sense_id, sense_examples.example_id, sense_examples.created_at
      from public.sense_examples
      where sense_examples.sense_id = source_sense.id
        and sense_examples.learner_id = current_learner_id;
    end loop;
  end loop;
end;
$$;

revoke all on function public.copy_vocabulary_entry_to_library(uuid, uuid) from public, anon;
grant execute on function public.copy_vocabulary_entry_to_library(uuid, uuid) to authenticated;

create or replace function public.sync_legacy_vocabulary_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_pair public.study_pairs%rowtype;
  resolved_entry_id uuid;
  existing_mapping_count bigint;
begin
  select * into selected_pair
  from public.study_pairs
  where id = new.study_pair_id and learner_id = new.learner_id;

  if not found then
    raise exception 'Study Pair is unavailable.';
  end if;

  new.learning_language_id := selected_pair.learning_language_id;

  if new.library_id is null or not exists (
    select 1
    from public.libraries
    where id = new.library_id
      and learner_id = new.learner_id
      and learning_language_id = selected_pair.learning_language_id
  ) then
    new.library_id := public.capture_library_id(new.learner_id, selected_pair.learning_language_id, selected_pair.reference_language_tag);
  end if;

  select id into resolved_entry_id
  from public.learning_vocabulary_entries
  where library_id = new.library_id
    and expression_identity = public.expression_identity(new.expression)
  order by created_at, id
  limit 1;

  if resolved_entry_id is null then
    if tg_op = 'UPDATE' and old.library_id = new.library_id then
      select count(*) into existing_mapping_count
      from public.vocabulary_entries
      where learning_vocabulary_entry_id = old.learning_vocabulary_entry_id;

      if existing_mapping_count = 1 then
        update public.learning_vocabulary_entries
        set expression = new.expression
        where id = old.learning_vocabulary_entry_id
        returning id into resolved_entry_id;
      end if;
    end if;

    if resolved_entry_id is null and tg_op = 'INSERT' then
      insert into public.learning_vocabulary_entries (
        id,
        learner_id,
        learning_language_id,
        library_id,
        expression,
        created_at
      ) values (
        new.id,
        new.learner_id,
        selected_pair.learning_language_id,
        new.library_id,
        new.expression,
        new.created_at
      )
      returning id into resolved_entry_id;
    elsif resolved_entry_id is null then
      insert into public.learning_vocabulary_entries (
        learner_id,
        learning_language_id,
        library_id,
        expression,
        created_at,
        is_copied_entry
      ) values (
        new.learner_id,
        selected_pair.learning_language_id,
        new.library_id,
        new.expression,
        new.created_at,
        exists (
          select 1
          from public.learning_vocabulary_entries
          where id = old.learning_vocabulary_entry_id
            and is_copied_entry
        )
      )
      returning id into resolved_entry_id;
    end if;
  end if;

  new.learning_vocabulary_entry_id := resolved_entry_id;
  return new;
end;
$$;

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
    and not learning_vocabulary_entries.is_copied_entry
    and exists (
      select 1
      from public.vocabulary_entries
      where vocabulary_entries.learning_vocabulary_entry_id = learning_vocabulary_entries.id
    );
$$;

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
      and not learning_vocabulary_entries.is_copied_entry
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
      and not learning_vocabulary_entries.is_copied_entry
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
