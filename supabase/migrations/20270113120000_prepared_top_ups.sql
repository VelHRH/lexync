create table public.theme_prepared_top_ups (
  id uuid primary key default gen_random_uuid(),
  theme_id uuid not null unique references public.themes(id) on delete cascade,
  learner_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'preparing' check (status in ('preparing', 'ready')),
  source_position jsonb,
  started_at timestamptz not null default now(),
  check (status = 'preparing' or jsonb_typeof(source_position) = 'object')
);

create table public.theme_prepared_senses (
  id uuid primary key default gen_random_uuid(),
  prepared_top_up_id uuid not null references public.theme_prepared_top_ups(id) on delete cascade,
  learner_id uuid not null references auth.users(id) on delete cascade,
  ordinal integer not null,
  expression text not null check (length(btrim(expression)) > 0),
  translation text not null check (length(btrim(translation)) > 0),
  song text,
  audio_clip_path text unique,
  audio_clip_duration_ms integer check (audio_clip_duration_ms > 0),
  check ((audio_clip_path is null) = (audio_clip_duration_ms is null)),
  unique (prepared_top_up_id, ordinal)
);

create table public.theme_prepared_examples (
  id uuid primary key default gen_random_uuid(),
  prepared_top_up_id uuid not null references public.theme_prepared_top_ups(id) on delete cascade,
  learner_id uuid not null references auth.users(id) on delete cascade,
  prepared_sense_id uuid unique references public.theme_prepared_senses(id) on delete cascade,
  sense_id uuid references public.senses(id) on delete cascade,
  ordinal integer not null,
  text text not null check (length(btrim(text)) > 0),
  translation text,
  audio_clip_path text unique,
  audio_clip_duration_ms integer check (audio_clip_duration_ms > 0),
  check ((audio_clip_path is null) = (audio_clip_duration_ms is null)),
  check (num_nonnulls(prepared_sense_id, sense_id) = 1)
);

create index theme_prepared_examples_top_up on public.theme_prepared_examples (prepared_top_up_id);
create index theme_prepared_examples_sense on public.theme_prepared_examples (sense_id) where sense_id is not null;

alter table public.theme_prepared_top_ups enable row level security;
alter table public.theme_prepared_senses enable row level security;
alter table public.theme_prepared_examples enable row level security;

create policy learner_reads_prepared_top_ups on public.theme_prepared_top_ups
for select to authenticated
using ((select auth.uid()) = learner_id);

create policy learner_reads_prepared_senses on public.theme_prepared_senses
for select to authenticated
using ((select auth.uid()) = learner_id);

create policy learner_reads_prepared_examples on public.theme_prepared_examples
for select to authenticated
using ((select auth.uid()) = learner_id);

revoke all on public.theme_prepared_top_ups, public.theme_prepared_senses, public.theme_prepared_examples from anon, authenticated;
grant select on public.theme_prepared_top_ups, public.theme_prepared_senses, public.theme_prepared_examples to authenticated;

create trigger queue_deleted_audio_clip_objects
after delete on public.theme_prepared_senses
referencing old table as old_entries
for each statement execute function public.queue_deleted_audio_clip_objects();

create trigger queue_deleted_audio_clip_objects
after delete on public.theme_prepared_examples
referencing old table as old_entries
for each statement execute function public.queue_deleted_audio_clip_objects();

create or replace function public.audio_clip_object_in_use(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.learning_vocabulary_entries
    where audio_clip_path = p_path
  ) or exists (
    select 1
    from public.examples
    where audio_clip_path = p_path
  ) or exists (
    select 1
    from public.theme_prepared_senses
    where audio_clip_path = p_path
  ) or exists (
    select 1
    from public.theme_prepared_examples
    where audio_clip_path = p_path
  );
$$;

create policy learner_reads_prepared_audio_clip_objects on storage.objects
for select to authenticated
using (
  bucket_id = 'vocabulary-audio-clips'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and (
    exists (
      select 1
      from public.theme_prepared_senses
      where id::text = (storage.foldername(name))[3]
        and learner_id = (select auth.uid())
    )
    or exists (
      select 1
      from public.theme_prepared_examples
      where id::text = (storage.foldername(name))[3]
        and learner_id = (select auth.uid())
    )
  )
);

create policy learner_inserts_prepared_audio_clip_objects on storage.objects
for insert to authenticated
with check (
  bucket_id = 'vocabulary-audio-clips'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and (
    exists (
      select 1
      from public.theme_prepared_senses
      where id::text = (storage.foldername(name))[3]
        and learner_id = (select auth.uid())
    )
    or exists (
      select 1
      from public.theme_prepared_examples
      where id::text = (storage.foldername(name))[3]
        and learner_id = (select auth.uid())
    )
  )
);

create function public.discard_prepared_top_up_in_other_answer_language()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.theme_prepared_top_ups
  using public.themes
  where themes.library_id = new.id
    and theme_prepared_top_ups.theme_id = themes.id;
  return null;
end;
$$;

revoke all on function public.discard_prepared_top_up_in_other_answer_language() from public, anon, authenticated;

create trigger discard_prepared_top_up_in_other_answer_language
after update of answer_language_tag on public.libraries
for each row
when (old.answer_language_tag is distinct from new.answer_language_tag)
execute function public.discard_prepared_top_up_in_other_answer_language();

create function public.theme_preparation_stalled(p_started_at timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_started_at < now() - interval '2 minutes';
$$;

revoke all on function public.theme_preparation_stalled(timestamptz) from public, anon, authenticated;

create function public.begin_prepared_top_up(p_theme_id uuid, p_generates boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := (select auth.uid());
  selected_theme public.themes%rowtype;
  created_id uuid;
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

  if not public.has_theme_access() then
    return null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    current_learner_id::text || selected_theme.learning_language_id::text,
    0
  ));

  delete from public.theme_prepared_top_ups
  where theme_id = selected_theme.id
    and status = 'preparing'
    and public.theme_preparation_stalled(started_at);

  if exists (select 1 from public.theme_prepared_top_ups where theme_id = selected_theme.id) then
    return null;
  end if;

  if p_generates and not (public.claim_theme_generation() ->> 'claimed')::boolean then
    return null;
  end if;

  insert into public.theme_prepared_top_ups (theme_id, learner_id)
  values (selected_theme.id, current_learner_id)
  returning id into created_id;

  return created_id;
end;
$$;

revoke all on function public.begin_prepared_top_up(uuid, boolean) from public, anon;
grant execute on function public.begin_prepared_top_up(uuid, boolean) to authenticated;

create function public.discard_prepared_top_up(p_prepared_top_up_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.theme_prepared_top_ups
  where id = p_prepared_top_up_id
    and learner_id = (select auth.uid())
    and status = 'preparing';
$$;

revoke all on function public.discard_prepared_top_up(uuid) from public, anon;
grant execute on function public.discard_prepared_top_up(uuid) to authenticated;

create function public.theme_sense_takes_example(p_library_id uuid, p_sense_id uuid, p_text text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.senses
    join public.vocabulary_entries
      on vocabulary_entries.id = senses.vocabulary_entry_id
      and vocabulary_entries.learner_id = senses.learner_id
    where senses.id = p_sense_id
      and vocabulary_entries.library_id = p_library_id
  ) and not exists (
    select 1
    from public.sense_examples
    join public.examples
      on examples.id = sense_examples.example_id
      and examples.learner_id = sense_examples.learner_id
    where sense_examples.sense_id = p_sense_id
      and public.example_identity(examples.text) = public.example_identity(p_text)
  );
$$;

revoke all on function public.theme_sense_takes_example(uuid, uuid, text) from public, anon, authenticated;

create function public.store_prepared_top_up(p_prepared_top_up_id uuid, p_source_position jsonb, p_entries jsonb, p_examples jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := (select auth.uid());
  theme_library_id uuid;
  entry_count integer;
  distinct_expression_count integer;
  generated_entry record;
  stored_sense_id uuid;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  select themes.library_id into theme_library_id
  from public.theme_prepared_top_ups as prepared
  join public.themes on themes.id = prepared.theme_id
  where prepared.id = p_prepared_top_up_id
    and prepared.learner_id = current_learner_id
    and prepared.status = 'preparing'
  for update of prepared;

  if not found then
    return null;
  end if;

  if p_source_position is null or jsonb_typeof(p_source_position) <> 'object' then
    raise exception 'Source Position is required.';
  end if;

  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'A Prepared Top-up needs between 1 and 50 new Senses.';
  end if;

  select
    count(*),
    count(distinct public.expression_identity(entry ->> 'expression'))
      filter (where length(btrim(coalesce(entry ->> 'expression', ''))) > 0
        and length(btrim(coalesce(entry ->> 'translation', ''))) > 0)
  into entry_count, distinct_expression_count
  from jsonb_array_elements(p_entries) as entry;

  if entry_count <> distinct_expression_count or entry_count < 1 or entry_count > 50 then
    raise exception 'A Prepared Top-up needs between 1 and 50 new Senses.';
  end if;

  if jsonb_typeof(coalesce(p_examples, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_examples, '[]'::jsonb)) > 50 then
    raise exception 'A Prepared Top-up takes at most 50 new Examples.';
  end if;

  for generated_entry in
    select value, ordinality from jsonb_array_elements(p_entries) with ordinality
  loop
    insert into public.theme_prepared_senses (prepared_top_up_id, learner_id, ordinal, expression, translation, song)
    values (
      p_prepared_top_up_id,
      current_learner_id,
      generated_entry.ordinality,
      regexp_replace(normalize(generated_entry.value ->> 'expression', nfc), '(^[[:space:]]+|[[:space:]]+$)', '', 'g'),
      btrim(generated_entry.value ->> 'translation'),
      nullif(btrim(generated_entry.value ->> 'song'), '')
    )
    returning id into stored_sense_id;

    if nullif(btrim(generated_entry.value ->> 'example'), '') is not null then
      insert into public.theme_prepared_examples (prepared_top_up_id, learner_id, prepared_sense_id, ordinal, text, translation)
      values (
        p_prepared_top_up_id,
        current_learner_id,
        stored_sense_id,
        generated_entry.ordinality,
        generated_entry.value ->> 'example',
        nullif(btrim(generated_entry.value ->> 'exampleTranslation'), '')
      );
    end if;
  end loop;

  insert into public.theme_prepared_examples (prepared_top_up_id, learner_id, sense_id, ordinal, text, translation)
  select
    p_prepared_top_up_id,
    current_learner_id,
    senses.id,
    entry_count + example.ordinality,
    example.value ->> 'example',
    nullif(btrim(example.value ->> 'exampleTranslation'), '')
  from jsonb_array_elements(coalesce(p_examples, '[]'::jsonb)) with ordinality as example(value, ordinality)
  join public.senses
    on senses.id::text = example.value ->> 'senseId'
    and senses.learner_id = current_learner_id
  where length(btrim(coalesce(example.value ->> 'example', ''))) > 0
    and public.theme_sense_takes_example(theme_library_id, senses.id, example.value ->> 'example');

  update public.theme_prepared_top_ups
  set status = 'ready',
      source_position = p_source_position
  where id = p_prepared_top_up_id;

  return (
    select jsonb_agg(jsonb_build_object('id', speech.id, 'style', speech.style, 'text', speech.text) order by speech.ordinal, speech.style)
    from (
      select id, 'expression' as style, expression as text, ordinal
      from public.theme_prepared_senses
      where prepared_top_up_id = p_prepared_top_up_id
      union all
      select id, 'sentence', text, ordinal
      from public.theme_prepared_examples
      where prepared_top_up_id = p_prepared_top_up_id
    ) as speech
  );
end;
$$;

revoke all on function public.store_prepared_top_up(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.store_prepared_top_up(uuid, jsonb, jsonb, jsonb) to authenticated;

create function public.attach_prepared_audio_clip(p_id uuid, p_path text, p_duration_ms integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := (select auth.uid());
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  update public.theme_prepared_senses as prepared
  set audio_clip_path = p_path,
      audio_clip_duration_ms = p_duration_ms
  from public.theme_prepared_top_ups as top_ups
  join public.themes on themes.id = top_ups.theme_id
  where prepared.id = p_id
    and prepared.learner_id = current_learner_id
    and prepared.audio_clip_path is null
    and top_ups.id = prepared.prepared_top_up_id
    and p_path like current_learner_id::text || '/' || themes.learning_language_id::text || '/' || p_id::text || '/%';

  if found then
    return true;
  end if;

  update public.theme_prepared_examples
  set audio_clip_path = p_path,
      audio_clip_duration_ms = p_duration_ms
  where id = p_id
    and learner_id = current_learner_id
    and audio_clip_path is null
    and p_path like current_learner_id::text || '/examples/' || p_id::text || '/%';

  if found then
    return true;
  end if;

  if p_path like current_learner_id::text || '/%' then
    perform public.queue_audio_clip_object_deletions(array[p_path]);
  end if;

  return false;
end;
$$;

revoke all on function public.attach_prepared_audio_clip(uuid, text, integer) from public, anon;
grant execute on function public.attach_prepared_audio_clip(uuid, text, integer) to authenticated;

create function public.kept_prepared_senses(p_prepared_top_up_id uuid)
returns setof public.theme_prepared_senses
language sql
stable
security definer
set search_path = ''
as $$
  select prepared.*
  from public.theme_prepared_senses as prepared
  where prepared.prepared_top_up_id = p_prepared_top_up_id
    and public.expression_identity(prepared.expression) collate public.unicode_casefold not in (
      select avoided.expression_identity
      from public.theme_prepared_top_ups as top_ups
      join public.themes on themes.id = top_ups.theme_id
      cross join lateral public.theme_avoided_expressions(themes.learner_id, themes.learning_language_id, themes.library_id) as avoided
      where top_ups.id = p_prepared_top_up_id
    );
$$;

revoke all on function public.kept_prepared_senses(uuid) from public, anon, authenticated;

create function public.theme_prepared_top_up_plan(
  p_theme_id uuid,
  p_available_count bigint,
  p_lesson_minimum integer,
  p_new_minimum integer,
  p_new_maximum integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  prepared_top_up public.theme_prepared_top_ups%rowtype;
  kept_expressions text[];
  kept_count integer;
  prepared_count integer;
  missing_count integer;
  shortfall integer;
begin
  select * into prepared_top_up
  from public.theme_prepared_top_ups
  where theme_id = p_theme_id;

  if not found then
    return null;
  end if;

  select coalesce(array_agg(kept.expression order by kept.ordinal), '{}') into kept_expressions
  from public.kept_prepared_senses(prepared_top_up.id) as kept;

  select count(*) into prepared_count
  from public.theme_prepared_senses
  where prepared_top_up_id = prepared_top_up.id;

  kept_count := cardinality(kept_expressions);
  missing_count := p_lesson_minimum - p_available_count::integer - kept_count;
  shortfall := greatest(missing_count, case when kept_count < prepared_count then p_new_minimum - kept_count end, 0);

  return jsonb_build_object(
    'id', prepared_top_up.id,
    'status', prepared_top_up.status,
    'stalled', prepared_top_up.status = 'preparing' and public.theme_preparation_stalled(prepared_top_up.started_at),
    'sourcePosition', prepared_top_up.source_position,
    'expressions', to_jsonb(kept_expressions),
    'shortfallMinimum', shortfall,
    'shortfallMaximum', greatest(p_new_maximum - kept_count, shortfall),
    'fillsLesson', kept_count > 0 and missing_count <= 0
  );
end;
$$;

revoke all on function public.theme_prepared_top_up_plan(uuid, bigint, integer, integer, integer) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.resolve_example(p_learner_id uuid, p_learning_language_id uuid, p_text text, OUT resolved_example_id uuid, OUT example_reused boolean)
 RETURNS record
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  prepared_example_id uuid := nullif(current_setting('lexync.prepared_example_id', true), '')::uuid;
  synthesising_theme_id uuid := nullif(current_setting('lexync.synthesising_theme_id', true), '')::uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(
    'example:' || p_learner_id::text || p_learning_language_id::text || public.example_identity(p_text),
    0
  ));

  select examples.id into resolved_example_id
  from public.examples
  where examples.learner_id = p_learner_id
    and public.example_identity(examples.text) = public.example_identity(p_text)
    and exists (
      select 1
      from public.sense_examples
      join public.senses
        on senses.id = sense_examples.sense_id
        and senses.learner_id = sense_examples.learner_id
      join public.vocabulary_entries
        on vocabulary_entries.id = senses.vocabulary_entry_id
        and vocabulary_entries.learner_id = senses.learner_id
      where sense_examples.example_id = examples.id
        and sense_examples.learner_id = p_learner_id
        and vocabulary_entries.learning_language_id = p_learning_language_id
    )
  order by examples.created_at, examples.id
  limit 1;

  example_reused := resolved_example_id is not null;

  if not example_reused then
    insert into public.examples (id, learner_id, text)
    values (coalesce(prepared_example_id, gen_random_uuid()), p_learner_id, p_text)
    returning id into resolved_example_id;

    if synthesising_theme_id is not null then
      insert into public.theme_example_audio_clip_syntheses (example_id, theme_id, learner_id)
      select resolved_example_id, themes.id, themes.learner_id
      from public.themes
      where themes.id = synthesising_theme_id
        and themes.learner_id = p_learner_id
      on conflict do nothing;
    end if;
  end if;
end;
$function$;

create function public.add_theme_example(p_learning_language_id uuid, p_sense_id uuid, p_text text, p_translation text, p_answer_language_tag text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := (select auth.uid());
  new_example_id uuid;
begin
  select resolved.resolved_example_id into new_example_id
  from public.resolve_example(current_learner_id, p_learning_language_id, p_text) as resolved;

  insert into public.sense_examples (learner_id, sense_id, example_id)
  values (current_learner_id, p_sense_id, new_example_id)
  on conflict do nothing;

  if nullif(btrim(p_translation), '') is not null then
    insert into public.example_translations (learner_id, example_id, text, answer_language_tag)
    values (current_learner_id, new_example_id, btrim(p_translation), p_answer_language_tag)
    on conflict (learner_id, example_id, answer_language_tag) do nothing;
  end if;

  return new_example_id;
end;
$$;

revoke all on function public.add_theme_example(uuid, uuid, text, text, text) from public, anon, authenticated;

create function public.add_prepared_theme_example(p_theme_id uuid, p_sense_id uuid, p_example public.theme_prepared_examples, p_answer_language_tag text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  added_example_id uuid;
begin
  perform set_config('lexync.prepared_example_id', p_example.id::text, true);
  perform set_config('lexync.synthesising_theme_id', case when p_example.audio_clip_path is null then p_theme_id::text else '' end, true);

  select public.add_theme_example(themes.learning_language_id, p_sense_id, p_example.text, p_example.translation, p_answer_language_tag)
  into added_example_id
  from public.themes
  where themes.id = p_theme_id;

  perform set_config('lexync.prepared_example_id', '', true);
  perform set_config('lexync.synthesising_theme_id', '', true);

  if added_example_id = p_example.id and p_example.audio_clip_path is not null then
    update public.examples
    set audio_clip_path = p_example.audio_clip_path,
        audio_clip_duration_ms = p_example.audio_clip_duration_ms
    where id = added_example_id;
  end if;
end;
$$;

revoke all on function public.add_prepared_theme_example(uuid, uuid, public.theme_prepared_examples, text) from public, anon, authenticated;

drop function public.continue_theme(uuid, jsonb, jsonb, jsonb);

create function public.continue_theme(p_theme_id uuid, p_source_position jsonb, p_entries jsonb, p_examples jsonb DEFAULT NULL::jsonb, p_prepared_top_up_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  current_learner_id uuid := auth.uid();
  selected_theme public.themes%rowtype;
  active_library_id uuid;
  active_lesson_found boolean := false;
  answer_tag text;
  entry_count integer;
  distinct_expression_count integer;
  minimum_target integer;
  generated_entry jsonb;
  generated_example jsonb;
  prepared_top_up public.theme_prepared_top_ups%rowtype;
  prepared_sense public.theme_prepared_senses%rowtype;
  prepared_example public.theme_prepared_examples%rowtype;
  captured jsonb;
  prepared_count integer := 0;
  new_entries jsonb := case when p_prepared_top_up_id is null then p_entries else coalesce(p_entries, '[]'::jsonb) end;
  new_source_position jsonb := p_source_position;
  lesson jsonb;
  review_only boolean := p_entries is null and p_prepared_top_up_id is null;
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

  perform pg_advisory_xact_lock(hashtextextended(
    current_learner_id::text || selected_theme.learning_language_id::text,
    0
  ));

  select true, lessons.library_id into active_lesson_found, active_library_id
  from public.lessons
  where lessons.learner_id = current_learner_id
    and lessons.learning_language_id = selected_theme.learning_language_id
    and lessons.status = 'active'
  order by lessons.created_at desc, lessons.id desc
  limit 1;

  if coalesce(active_lesson_found, false) then
    if active_library_id is distinct from selected_theme.library_id then
      raise exception 'Finish the Lesson in progress before starting a Theme.';
    end if;

    lesson := public.start_vocabulary_lesson(selected_theme.learning_language_id, null, selected_theme.library_id, false);
    review_only := false;
  elsif review_only then
    select bounds.minimum into minimum_target from public.lesson_question_bounds() as bounds;

    if public.lesson_eligible_sense_count(
      current_learner_id,
      selected_theme.learning_language_id,
      null,
      selected_theme.library_id,
      public.include_learned_senses(),
      null
    ) < minimum_target then
      raise exception 'Lexync could not prepare your next Theme Lesson just now. Please try again.';
    end if;

    lesson := public.start_vocabulary_lesson(selected_theme.learning_language_id, null, selected_theme.library_id, false);
  else
    if not public.has_theme_access() then
      raise exception 'Themes are a paid feature. Theme Access is required.';
    end if;

    if p_prepared_top_up_id is not null then
      select * into prepared_top_up
      from public.theme_prepared_top_ups
      where id = p_prepared_top_up_id
        and theme_id = selected_theme.id
        and status = 'ready'
      for update;

      if not found then
        raise exception 'Prepared Top-up is unavailable.';
      end if;

      new_source_position := coalesce(p_source_position, prepared_top_up.source_position);
    end if;

    if new_source_position is null or jsonb_typeof(new_source_position) <> 'object' then
      raise exception 'Source Position is required.';
    end if;

    if selected_theme.source_kind = 'learning_material' then
      if not public.learning_material_source_position_is_valid(selected_theme.source, new_source_position) then
        raise exception 'The Source Position is not in the Learning Material Theme Source.';
      end if;

      if not public.learning_material_source_position_advances(selected_theme.source_position, new_source_position) then
        raise exception 'A Learning Material Theme never walks a sentence again.';
      end if;
    end if;

    select answer_language_tag into answer_tag
    from public.libraries
    where id = selected_theme.library_id
      and learner_id = current_learner_id;

    for prepared_sense in
      select * from public.kept_prepared_senses(prepared_top_up.id) order by ordinal
    loop
      select * into prepared_example
      from public.theme_prepared_examples
      where prepared_sense_id = prepared_sense.id;

      insert into public.learning_vocabulary_entries (id, learner_id, learning_language_id, library_id, expression, audio_clip_path, audio_clip_duration_ms)
      values (
        prepared_sense.id,
        current_learner_id,
        selected_theme.learning_language_id,
        selected_theme.library_id,
        prepared_sense.expression,
        prepared_sense.audio_clip_path,
        prepared_sense.audio_clip_duration_ms
      );

      captured := public.capture_learning_language_entry(
        selected_theme.learning_language_id,
        answer_tag,
        prepared_sense.expression,
        prepared_sense.translation,
        null,
        null,
        false,
        null,
        selected_theme.library_id
      );
      perform public.collect_theme_song_entry(
        selected_theme.library_id,
        case when selected_theme.source_kind = 'music_artist' then prepared_sense.song end,
        captured
      );

      if prepared_example.id is not null then
        perform public.add_prepared_theme_example(selected_theme.id, (captured ->> 'senseId')::uuid, prepared_example, answer_tag);
      end if;

      prepared_count := prepared_count + 1;
    end loop;

    for prepared_example in
      select prepared.*
      from public.theme_prepared_examples as prepared
      where prepared.prepared_top_up_id = prepared_top_up.id
        and prepared.sense_id is not null
        and public.theme_sense_takes_example(selected_theme.library_id, prepared.sense_id, prepared.text)
      order by prepared.ordinal
    loop
      perform public.add_prepared_theme_example(selected_theme.id, prepared_example.sense_id, prepared_example, answer_tag);
    end loop;

    if jsonb_typeof(new_entries) <> 'array' then
      raise exception 'A Theme Lesson needs between 1 and 50 new Senses.';
    end if;

    select
      count(*),
      count(distinct public.expression_identity(entry ->> 'expression'))
        filter (where length(btrim(coalesce(entry ->> 'expression', ''))) > 0
          and length(btrim(coalesce(entry ->> 'translation', ''))) > 0)
    into entry_count, distinct_expression_count
    from jsonb_array_elements(new_entries) as entry;

    if entry_count <> distinct_expression_count or entry_count + prepared_count < 1 or entry_count + prepared_count > 50 then
      raise exception 'A Theme Lesson needs between 1 and 50 new Senses.';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(new_entries) as entry
      join public.theme_avoided_expressions(current_learner_id, selected_theme.learning_language_id, selected_theme.library_id) as avoided
        on avoided.expression_identity = public.expression_identity(entry ->> 'expression') collate public.unicode_casefold
    ) then
      raise exception 'Generated content repeats an Expression the Learner already has.';
    end if;

    if p_examples is not null and (jsonb_typeof(p_examples) <> 'array' or jsonb_array_length(p_examples) > 50) then
      raise exception 'A Theme Lesson takes at most 50 new Examples.';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(coalesce(p_examples, '[]'::jsonb)) as example
      where length(btrim(coalesce(example ->> 'example', ''))) = 0
        or not exists (
          select 1
          from public.senses
          join public.vocabulary_entries as bridge
            on bridge.id = senses.vocabulary_entry_id
            and bridge.learner_id = senses.learner_id
          join public.learning_vocabulary_entries as entries
            on entries.id = bridge.learning_vocabulary_entry_id
            and entries.learner_id = bridge.learner_id
          where senses.id::text = example ->> 'senseId'
            and senses.learner_id = current_learner_id
            and entries.library_id = selected_theme.library_id
        )
    ) then
      raise exception 'A new Example must belong to a Sense in the Theme Library.';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(coalesce(p_examples, '[]'::jsonb)) as example
      join public.sense_examples
        on sense_examples.sense_id::text = example ->> 'senseId'
        and sense_examples.learner_id = current_learner_id
      join public.examples
        on examples.id = sense_examples.example_id
        and examples.learner_id = sense_examples.learner_id
      where public.example_identity(examples.text) = public.example_identity(example ->> 'example')
    ) then
      raise exception 'A new Example repeats an Example its Sense already has.';
    end if;

    perform set_config('lexync.synthesising_theme_id', selected_theme.id::text, true);

    for generated_entry in select value from jsonb_array_elements(new_entries)
    loop
      perform public.collect_theme_song_entry(
        selected_theme.library_id,
        case when selected_theme.source_kind = 'music_artist' then generated_entry ->> 'song' end,
        public.capture_learning_language_entry(
          selected_theme.learning_language_id,
          answer_tag,
          generated_entry ->> 'expression',
          generated_entry ->> 'translation',
          generated_entry ->> 'example',
          null,
          false,
          generated_entry ->> 'exampleTranslation',
          selected_theme.library_id
        )
      );
    end loop;

    for generated_example in select value from jsonb_array_elements(coalesce(p_examples, '[]'::jsonb))
    loop
      perform public.add_theme_example(
        selected_theme.learning_language_id,
        (generated_example ->> 'senseId')::uuid,
        generated_example ->> 'example',
        generated_example ->> 'exampleTranslation',
        answer_tag
      );
    end loop;

    perform set_config('lexync.synthesising_theme_id', '', true);

    delete from public.theme_prepared_top_ups
    where theme_id = selected_theme.id;

    update public.themes
    set source_position = new_source_position,
      updated_at = now()
    where id = selected_theme.id
    returning * into selected_theme;

    lesson := public.start_vocabulary_lesson(selected_theme.learning_language_id, null, selected_theme.library_id, true);
  end if;

  return jsonb_build_object(
    'theme', jsonb_build_object(
      'id', selected_theme.id,
      'name', selected_theme.name,
      'libraryId', selected_theme.library_id,
      'sourceKind', selected_theme.source_kind,
      'sourcePosition', selected_theme.source_position
    ),
    'lesson', jsonb_build_object(
      'id', lesson ->> 'id',
      'source', lesson ->> 'source',
      'status', lesson ->> 'status'
    ),
    'reviewOnly', review_only
  );
end;
$function$;

revoke all on function public.continue_theme(uuid, jsonb, jsonb, jsonb, uuid) from public, anon;
grant execute on function public.continue_theme(uuid, jsonb, jsonb, jsonb, uuid) to authenticated;

do $$
declare
  definition text;
  patched text;
begin
  definition := pg_get_functiondef('public.theme_top_up_plan(uuid)'::regprocedure);
  patched := replace(definition,
    $old$    'minimumSenseCount', minimum_target,
$old$,
    $new$    'minimumSenseCount', minimum_target,
    'answerLanguageTag', (select libraries.answer_language_tag from public.libraries where libraries.id = selected_theme.library_id),
    'preparedTopUp', public.theme_prepared_top_up_plan(selected_theme.id, available_count, minimum_target, new_minimum, new_maximum),
$new$);
  if patched = definition then
    raise exception 'theme_top_up_plan could not be patched for Prepared Top-ups.';
  end if;
  execute patched;

  definition := pg_get_functiondef('public.update_theme_source(uuid, jsonb, jsonb)'::regprocedure);
  patched := replace(definition,
    $old$  update public.themes
  set source = p_source,$old$,
    $new$  if p_source_position is not null then
    delete from public.theme_prepared_top_ups
    where theme_id = selected_theme.id;
  end if;

  update public.themes
  set source = p_source,$new$);
  if patched = definition then
    raise exception 'update_theme_source could not be patched for Prepared Top-ups.';
  end if;
  execute patched;
end;
$$;
