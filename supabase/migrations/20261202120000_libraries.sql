create table public.libraries (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  learning_language_id uuid not null,
  answer_language_tag text not null,
  name text not null check (length(btrim(name)) > 0),
  description text,
  visibility text not null default 'private' check (visibility in ('private', 'published')),
  hidden boolean not null default false,
  is_default boolean not null default false,
  source_library_id uuid references public.libraries(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, learner_id, learning_language_id),
  foreign key (learning_language_id, learner_id) references public.learning_languages(id, learner_id) on delete cascade
);

create unique index library_default_per_language_pair
on public.libraries (learner_id, learning_language_id, answer_language_tag)
where is_default;

create index libraries_learning_language
on public.libraries (learner_id, learning_language_id, created_at);

alter table public.libraries enable row level security;

create policy learner_reads_libraries on public.libraries
for select
to authenticated
using ((select auth.uid()) = learner_id);

revoke all on public.libraries from anon, authenticated;
grant select on public.libraries to authenticated;

alter table public.learning_vocabulary_entries add column library_id uuid;
alter table public.vocabulary_entries add column library_id uuid;
alter table public.collections add column library_id uuid;

create or replace function public.primary_library_id(p_learner_id uuid, p_learning_language_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select libraries.id
  from public.libraries
  left join public.preferred_answer_languages as preferred
    on preferred.learner_id = libraries.learner_id
    and preferred.learning_language_id = libraries.learning_language_id
  where libraries.learner_id = p_learner_id
    and libraries.learning_language_id = p_learning_language_id
  order by
    (libraries.is_default and libraries.answer_language_tag = preferred.answer_language_tag) desc nulls last,
    libraries.is_default desc,
    libraries.created_at,
    libraries.id
  limit 1;
$$;

create or replace function public.fallback_answer_language(p_learner_id uuid, p_learning_language_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select preferred.answer_language_tag
      from public.preferred_answer_languages as preferred
      where preferred.learner_id = p_learner_id
        and preferred.learning_language_id = p_learning_language_id
    ),
    (
      select study_pairs.reference_language_tag
      from public.study_pairs
      where study_pairs.learner_id = p_learner_id
        and study_pairs.learning_language_id = p_learning_language_id
      order by study_pairs.is_primary desc, study_pairs.created_at desc, study_pairs.id
      limit 1
    ),
    'en'
  );
$$;

create or replace function public.capture_library_id(p_learner_id uuid, p_learning_language_id uuid, p_answer_language_tag text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  resolved_library_id uuid;
begin
  select id into resolved_library_id
  from public.libraries
  where learner_id = p_learner_id
    and learning_language_id = p_learning_language_id
    and answer_language_tag = p_answer_language_tag
    and is_default;

  if resolved_library_id is not null then
    return resolved_library_id;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('library:' || p_learner_id::text || p_learning_language_id::text, 0));

  resolved_library_id := public.primary_library_id(p_learner_id, p_learning_language_id);

  if resolved_library_id is not null then
    return resolved_library_id;
  end if;

  insert into public.libraries (learner_id, learning_language_id, answer_language_tag, name, is_default)
  values (
    p_learner_id,
    p_learning_language_id,
    coalesce(p_answer_language_tag, public.fallback_answer_language(p_learner_id, p_learning_language_id)),
    'My Library',
    true
  )
  returning id into resolved_library_id;

  return resolved_library_id;
end;
$$;

create or replace function public.backfill_default_libraries()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  created_count integer;
begin
  with owners as (
    select learner_id, learning_language_id
    from public.learning_vocabulary_entries
    where library_id is null
    union
    select learner_id, learning_language_id
    from public.collections
    where library_id is null
  ), created as (
    insert into public.libraries (learner_id, learning_language_id, answer_language_tag, name, is_default)
    select
      owners.learner_id,
      owners.learning_language_id,
      public.fallback_answer_language(owners.learner_id, owners.learning_language_id),
      'My Library',
      true
    from owners
    where not exists (
      select 1
      from public.libraries
      where libraries.learner_id = owners.learner_id
        and libraries.learning_language_id = owners.learning_language_id
    )
    returning 1
  )
  select count(*) into created_count from created;

  update public.learning_vocabulary_entries
  set library_id = public.primary_library_id(learner_id, learning_language_id)
  where library_id is null;

  update public.vocabulary_entries
  set library_id = learning_vocabulary_entries.library_id
  from public.learning_vocabulary_entries
  where learning_vocabulary_entries.id = vocabulary_entries.learning_vocabulary_entry_id
    and vocabulary_entries.library_id is null;

  update public.collections
  set library_id = public.primary_library_id(learner_id, learning_language_id)
  where library_id is null;

  return created_count;
end;
$$;

select public.backfill_default_libraries();

alter table public.learning_vocabulary_entries alter column library_id set not null;
alter table public.vocabulary_entries alter column library_id set not null;
alter table public.collections alter column library_id set not null;

alter table public.learning_vocabulary_entries
add constraint learning_vocabulary_entries_library_id_fkey
foreign key (library_id, learner_id, learning_language_id)
references public.libraries(id, learner_id, learning_language_id)
on delete cascade;

alter table public.learning_vocabulary_entries
add constraint learning_vocabulary_entries_id_learner_id_library_id_key
unique (id, learner_id, library_id);

drop index public.learning_vocabulary_entry_expression_identity;
create unique index learning_vocabulary_entry_expression_identity
on public.learning_vocabulary_entries (library_id, expression_identity);

alter table public.vocabulary_entries
add constraint vocabulary_entries_library_id_fkey
foreign key (learning_vocabulary_entry_id, learner_id, library_id)
references public.learning_vocabulary_entries(id, learner_id, library_id)
on update cascade
on delete cascade;

drop index public.vocabulary_entry_expression_identity;
create unique index vocabulary_entry_expression_identity
on public.vocabulary_entries (learner_id, study_pair_id, library_id, expression_identity);

alter table public.collections
add constraint collections_library_id_fkey
foreign key (library_id, learner_id, learning_language_id)
references public.libraries(id, learner_id, learning_language_id)
on delete cascade;

create index collections_library on public.collections (library_id, created_at);

create or replace function public.assign_default_library()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.library_id is null then
    new.library_id := public.capture_library_id(new.learner_id, new.learning_language_id, null);
  end if;

  return new;
end;
$$;

create trigger assign_default_library
before insert on public.learning_vocabulary_entries
for each row execute function public.assign_default_library();

create trigger assign_default_library
before insert on public.collections
for each row execute function public.assign_default_library();

create or replace function public.guard_collection_membership_library()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select library_id from public.collections where id = new.collection_id)
    is distinct from (select library_id from public.learning_vocabulary_entries where id = new.learning_vocabulary_entry_id) then
    raise exception 'The Vocabulary Entry belongs to another Library.';
  end if;

  return new;
end;
$$;

create trigger guard_collection_membership_library
before insert or update on public.collection_memberships
for each row execute function public.guard_collection_membership_library();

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
        created_at
      ) values (
        new.learner_id,
        selected_pair.learning_language_id,
        new.library_id,
        new.expression,
        new.created_at
      )
      returning id into resolved_entry_id;
    end if;
  end if;

  new.learning_vocabulary_entry_id := resolved_entry_id;
  return new;
end;
$$;

drop trigger sync_legacy_vocabulary_entry on public.vocabulary_entries;
create trigger sync_legacy_vocabulary_entry
before insert or update of study_pair_id, library_id, expression on public.vocabulary_entries
for each row execute function public.sync_legacy_vocabulary_entry();

revoke all on function public.primary_library_id(uuid, uuid) from public, anon, authenticated;
revoke all on function public.fallback_answer_language(uuid, uuid) from public, anon, authenticated;
revoke all on function public.capture_library_id(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.backfill_default_libraries() from public, anon, authenticated;
revoke all on function public.assign_default_library() from public, anon, authenticated;
revoke all on function public.guard_collection_membership_library() from public, anon, authenticated;

drop function public.capture_learning_language_entry(uuid, text, text, text, text, uuid, boolean, text);

create or replace function public.capture_learning_language_entry(p_learning_language_id uuid, p_answer_language_tag text, p_expression text, p_translation text, p_example text DEFAULT NULL::text, p_sense_id uuid DEFAULT NULL::uuid, p_create_new_sense boolean DEFAULT false, p_example_translation text DEFAULT NULL::text, p_library_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  current_learner_id uuid := auth.uid();
  selected_language public.learning_languages%rowtype;
  canonical_answer_tag text;
  clean_expression text := regexp_replace(
    normalize(p_expression, NFC),
    '(^[[:space:]]+|[[:space:]]+$)',
    '',
    'g'
  );
  clean_translation text := btrim(p_translation);
  captured_example text := case
    when nullif(btrim(p_example), '') is null then null
    else p_example
  end;
  captured_example_translation text := nullif(btrim(p_example_translation), '');
  captured_example_id uuid;
  resolved_entry_id uuid;
  bridge_entry_id uuid;
  resolved_sense_id uuid;
  resolved_translation_id uuid;
  stored_translation text;
  existing_sense_count bigint;
  entry_created boolean := false;
  sense_created boolean := false;
  translation_created boolean := false;
  pair_id uuid;
  selected_library_id uuid;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if clean_expression = '' then
    raise exception 'Expression is required.';
  end if;

  if clean_translation = '' then
    raise exception 'Translation is required.';
  end if;

  canonical_answer_tag := public.canonical_language_tag(p_answer_language_tag);

  select * into selected_language
  from public.learning_languages
  where id = p_learning_language_id and learner_id = current_learner_id;

  if not found then
    raise exception 'Learning Language is unavailable.';
  end if;

  if p_library_id is null then
    selected_library_id := public.capture_library_id(current_learner_id, selected_language.id, canonical_answer_tag);
  else
    select id into selected_library_id
    from public.libraries
    where id = p_library_id
      and learner_id = current_learner_id
      and learning_language_id = selected_language.id;

    if selected_library_id is null then
      raise exception 'Library is unavailable.';
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    current_learner_id::text || p_learning_language_id::text || public.expression_identity(clean_expression),
    0
  ));

  select id into resolved_entry_id
  from public.learning_vocabulary_entries
  where library_id = selected_library_id
    and expression_identity = public.expression_identity(clean_expression)
  for update;

  if resolved_entry_id is null then
    insert into public.learning_vocabulary_entries (learner_id, learning_language_id, library_id, expression)
    values (current_learner_id, selected_language.id, selected_library_id, clean_expression)
    returning id into resolved_entry_id;
    entry_created := true;
  end if;

  select count(distinct senses.id) into existing_sense_count
  from public.senses
  join public.vocabulary_entries
    on vocabulary_entries.id = senses.vocabulary_entry_id
    and vocabulary_entries.learner_id = senses.learner_id
  where senses.learner_id = current_learner_id
    and vocabulary_entries.learning_vocabulary_entry_id = resolved_entry_id;

  if existing_sense_count > 1 and p_sense_id is null and not p_create_new_sense then
    return jsonb_build_object(
      'kind', 'needs_sense',
      'learningLanguageId', selected_language.id,
      'vocabularyEntryId', resolved_entry_id,
      'expression', clean_expression,
      'senses', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', senses.id,
            'translations', coalesce((
              select jsonb_agg(
                jsonb_build_object(
                  'id', translations.id,
                  'text', translations.text,
                  'answerLanguageTag', translations.answer_language_tag
                ) order by translations.created_at, translations.id
              )
              from public.translations
              where translations.learner_id = current_learner_id
                and translations.sense_id = senses.id
            ), '[]'::jsonb)
          ) order by senses.created_at, senses.id
        )
        from public.senses
        join public.vocabulary_entries
          on vocabulary_entries.id = senses.vocabulary_entry_id
          and vocabulary_entries.learner_id = senses.learner_id
        where senses.learner_id = current_learner_id
          and vocabulary_entries.learning_vocabulary_entry_id = resolved_entry_id
      ), '[]'::jsonb)
    );
  end if;

  if p_sense_id is not null and p_create_new_sense then
    raise exception 'Choose an existing Sense or create a new Sense.';
  end if;

  if p_sense_id is not null then
    perform 1
    from public.senses
    join public.vocabulary_entries
      on vocabulary_entries.id = senses.vocabulary_entry_id
      and vocabulary_entries.learner_id = senses.learner_id
    where senses.id = p_sense_id
      and senses.learner_id = current_learner_id
      and vocabulary_entries.learning_vocabulary_entry_id = resolved_entry_id;

    if not found then
      raise exception 'Sense is unavailable.';
    end if;

    resolved_sense_id := p_sense_id;
  elsif existing_sense_count = 1 and not p_create_new_sense then
    select senses.id into resolved_sense_id
    from public.senses
    join public.vocabulary_entries
      on vocabulary_entries.id = senses.vocabulary_entry_id
      and vocabulary_entries.learner_id = senses.learner_id
    where senses.learner_id = current_learner_id
      and vocabulary_entries.learning_vocabulary_entry_id = resolved_entry_id
    order by senses.created_at, senses.id
    limit 1;
  end if;

  insert into public.study_pairs (
    learner_id,
    target_language_tag,
    reference_language_tag,
    is_primary
  ) values (
    current_learner_id,
    selected_language.language_tag,
    canonical_answer_tag,
    not exists (
      select 1
      from public.study_pairs
      where learner_id = current_learner_id
        and target_language_tag = selected_language.language_tag
    )
  )
  on conflict (learner_id, target_language_tag, reference_language_tag) do nothing
  returning id into pair_id;

  if pair_id is null then
    select id into pair_id
    from public.study_pairs
    where learner_id = current_learner_id
      and target_language_tag = selected_language.language_tag
      and reference_language_tag = canonical_answer_tag;
  end if;

  insert into public.vocabulary_entries (learner_id, study_pair_id, library_id, expression)
  values (current_learner_id, pair_id, selected_library_id, clean_expression)
  on conflict (learner_id, study_pair_id, library_id, expression_identity) do nothing;

  select id into bridge_entry_id
  from public.vocabulary_entries
  where learner_id = current_learner_id
    and study_pair_id = pair_id
    and library_id = selected_library_id
    and expression_identity = public.expression_identity(clean_expression);

  if resolved_sense_id is null then
    insert into public.senses (learner_id, vocabulary_entry_id)
    values (current_learner_id, bridge_entry_id)
    returning id into resolved_sense_id;
    sense_created := true;
  end if;

  insert into public.translations (learner_id, sense_id, text, answer_language_tag)
  values (current_learner_id, resolved_sense_id, clean_translation, canonical_answer_tag)
  on conflict (learner_id, sense_id, answer_language_tag, translation_identity) do nothing
  returning id, text into resolved_translation_id, stored_translation;

  if resolved_translation_id is null then
    select id, text into resolved_translation_id, stored_translation
    from public.translations
    where learner_id = current_learner_id
      and sense_id = resolved_sense_id
      and answer_language_tag = canonical_answer_tag
      and translation_identity = public.translation_identity(clean_translation)
    order by created_at, id
    limit 1;
  else
    translation_created := true;
  end if;

  if captured_example is not null then
    select resolved.resolved_example_id into captured_example_id
    from public.resolve_example(current_learner_id, selected_language.id, captured_example) as resolved;

    insert into public.sense_examples (learner_id, sense_id, example_id)
    values (current_learner_id, resolved_sense_id, captured_example_id)
    on conflict do nothing;

    if captured_example_translation is not null then
      insert into public.example_translations (learner_id, example_id, text, answer_language_tag)
      values (current_learner_id, captured_example_id, captured_example_translation, canonical_answer_tag)
      on conflict (learner_id, example_id, answer_language_tag) do nothing;
    end if;
  end if;

  return jsonb_build_object(
    'kind', 'saved',
    'learningLanguageId', selected_language.id,
    'libraryId', selected_library_id,
    'vocabularyEntryId', resolved_entry_id,
    'vocabularyEntryCreated', entry_created,
    'senseId', resolved_sense_id,
    'senseCreated', sense_created,
    'translationId', resolved_translation_id,
    'translationCreated', translation_created,
    'expression', clean_expression,
    'translation', stored_translation,
    'example', captured_example,
    'exampleTranslation', case when captured_example is null then null else captured_example_translation end,
    'answerLanguageTag', canonical_answer_tag
  );
end;
$function$;

create or replace function public.capture_manual_entry(p_study_pair_id uuid, p_expression text, p_translation text, p_example text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  current_learner_id uuid := auth.uid();
  selected_pair public.study_pairs%rowtype;
  selected_library_id uuid;
  resolved_vocabulary_entry_id uuid;
  vocabulary_entry_created boolean := false;
  resolved_sense_id uuid;
  sense_created boolean := false;
  stored_translation text;
  clean_expression text := regexp_replace(
    normalize(p_expression, NFC),
    '(^[[:space:]]+|[[:space:]]+$)',
    '',
    'g'
  );
  clean_translation text := btrim(p_translation);
  captured_example text := case
    when nullif(btrim(p_example), '') is null then null
    else p_example
  end;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if clean_expression = '' then
    raise exception 'Expression is required.';
  end if;

  if clean_translation = '' then
    raise exception 'Translation is required.';
  end if;

  select * into selected_pair
  from public.study_pairs
  where id = p_study_pair_id and learner_id = current_learner_id;

  if not found then
    raise exception 'Study Pair is unavailable.';
  end if;

  selected_library_id := public.capture_library_id(current_learner_id, selected_pair.learning_language_id, selected_pair.reference_language_tag);

  insert into public.vocabulary_entries (learner_id, study_pair_id, library_id, expression)
  values (current_learner_id, selected_pair.id, selected_library_id, clean_expression)
  on conflict (learner_id, study_pair_id, library_id, expression_identity) do nothing
  returning id into resolved_vocabulary_entry_id;

  if resolved_vocabulary_entry_id is null then
    select id into resolved_vocabulary_entry_id
    from public.vocabulary_entries
    where learner_id = current_learner_id
      and study_pair_id = selected_pair.id
      and library_id = selected_library_id
      and expression_identity = public.expression_identity(clean_expression);
  else
    vocabulary_entry_created := true;
  end if;

  perform 1
  from public.vocabulary_entries
  where id = resolved_vocabulary_entry_id
  for update;

  select translations.sense_id, translations.text
  into resolved_sense_id, stored_translation
  from public.translations as translations
  join public.senses as senses on senses.id = translations.sense_id
  where senses.learner_id = current_learner_id
    and senses.vocabulary_entry_id = resolved_vocabulary_entry_id
    and translations.translation_identity = public.translation_identity(clean_translation)
  order by translations.created_at, translations.id
  limit 1;

  if resolved_sense_id is null then
    insert into public.senses (learner_id, vocabulary_entry_id)
    values (current_learner_id, resolved_vocabulary_entry_id)
    returning id into resolved_sense_id;

    insert into public.translations (learner_id, sense_id, text)
    values (current_learner_id, resolved_sense_id, clean_translation);

    stored_translation := clean_translation;
    sense_created := true;
  end if;

  if captured_example is not null then
    insert into public.sense_examples (learner_id, sense_id, example_id)
    select current_learner_id, resolved_sense_id, resolved.resolved_example_id
    from public.resolve_example(
      current_learner_id,
      (select learning_language_id from public.vocabulary_entries where id = resolved_vocabulary_entry_id),
      captured_example
    ) as resolved
    on conflict do nothing;
  end if;

  return jsonb_build_object(
    'vocabularyEntryId', resolved_vocabulary_entry_id,
    'vocabularyEntryCreated', vocabulary_entry_created,
    'senseCreated', sense_created,
    'expression', clean_expression,
    'translation', stored_translation,
    'example', captured_example,
    'targetLanguageTag', selected_pair.target_language_tag,
    'referenceLanguageTag', selected_pair.reference_language_tag
  );
end;
$function$;

create or replace function public.move_vocabulary_entries(p_vocabulary_entry_ids uuid[], p_destination_study_pair_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  current_learner_id uuid := auth.uid();
  destination_pair public.study_pairs%rowtype;
  source_pair public.study_pairs%rowtype;
  selected_entry public.vocabulary_entries%rowtype;
  destination_entry public.vocabulary_entries%rowtype;
  source_sense public.senses%rowtype;
  matching_sense_ids uuid[];
  matching_sense_id uuid;
  source_pair_id uuid;
  requested_count integer;
  destination_library_id uuid;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  requested_count := coalesce(cardinality(p_vocabulary_entry_ids), 0);
  if requested_count = 0 then
    raise exception 'Select at least one Vocabulary Entry.';
  end if;

  if (select count(distinct entry_id) from unnest(p_vocabulary_entry_ids) as entry(entry_id)) <> requested_count then
    raise exception 'Vocabulary Entry selection must be distinct.';
  end if;

  select * into destination_pair
  from public.study_pairs
  where id = p_destination_study_pair_id and learner_id = current_learner_id
  for update;

  if not found then
    raise exception 'Destination Study Pair is unavailable.';
  end if;

  if (
    select count(*)
    from public.vocabulary_entries
    where learner_id = current_learner_id and id = any(p_vocabulary_entry_ids)
  ) <> requested_count then
    raise exception 'Vocabulary Entry selection is unavailable.';
  end if;

  select (array_agg(distinct study_pair_id))[1], count(distinct study_pair_id)
  into source_pair_id, requested_count
  from public.vocabulary_entries
  where learner_id = current_learner_id and id = any(p_vocabulary_entry_ids);

  if requested_count <> 1 then
    raise exception 'Selected Vocabulary Entries must share one source Study Pair.';
  end if;

  if source_pair_id = destination_pair.id then
    raise exception 'Choose a different destination Study Pair.';
  end if;

  select * into source_pair
  from public.study_pairs
  where id = source_pair_id and learner_id = current_learner_id
  for update;

  if source_pair.reference_language_tag <> destination_pair.reference_language_tag then
    raise exception 'The destination must use the same Reference Language.';
  end if;

  if exists (
    select 1
    from public.senses
    where learner_id = current_learner_id
      and vocabulary_entry_id = any(p_vocabulary_entry_ids)
      and not exists (
        select 1
        from public.translations
        where learner_id = current_learner_id and sense_id = senses.id
      )
  ) then
    raise exception 'Every moved Sense needs at least one translation.';
  end if;

  for selected_entry in
    select *
    from public.vocabulary_entries
    where learner_id = current_learner_id and id = any(p_vocabulary_entry_ids)
    order by id
    for update
  loop
    destination_library_id := case
      when selected_entry.learning_language_id = destination_pair.learning_language_id then selected_entry.library_id
      else public.capture_library_id(current_learner_id, destination_pair.learning_language_id, destination_pair.reference_language_tag)
    end;

    select * into destination_entry
    from public.vocabulary_entries
    where learner_id = current_learner_id
      and study_pair_id = destination_pair.id
      and library_id = destination_library_id
      and expression_identity = selected_entry.expression_identity
    for update;

    if not found then
      update public.vocabulary_entries
      set study_pair_id = destination_pair.id,
          library_id = destination_library_id
      where id = selected_entry.id;
      continue;
    end if;

    for source_sense in
      select *
      from public.senses
      where learner_id = current_learner_id
        and vocabulary_entry_id = selected_entry.id
      order by created_at, id
      for update
    loop
      select array_agg(distinct destination_translations.sense_id)
      into matching_sense_ids
      from public.translations as source_translations
      join public.translations as destination_translations
        on destination_translations.learner_id = current_learner_id
        and destination_translations.translation_identity = source_translations.translation_identity
      join public.senses as destination_senses
        on destination_senses.id = destination_translations.sense_id
        and destination_senses.learner_id = current_learner_id
        and destination_senses.vocabulary_entry_id = destination_entry.id
      where source_translations.learner_id = current_learner_id
        and source_translations.sense_id = source_sense.id;

      if coalesce(cardinality(matching_sense_ids), 0) > 1 then
        raise exception 'Moved translations match multiple destination Senses.';
      end if;

      matching_sense_id := matching_sense_ids[1];

      if matching_sense_id is null then
        update public.senses
        set vocabulary_entry_id = destination_entry.id
        where id = source_sense.id;
      else
        insert into public.translations (learner_id, sense_id, text)
        select current_learner_id, matching_sense_id, source_translations.text
        from public.translations as source_translations
        where source_translations.learner_id = current_learner_id
          and source_translations.sense_id = source_sense.id
          and not exists (
            select 1
            from public.translations as existing_translations
            where existing_translations.learner_id = current_learner_id
              and existing_translations.sense_id = matching_sense_id
              and existing_translations.translation_identity = source_translations.translation_identity
          );

        insert into public.sense_examples (learner_id, sense_id, example_id)
        select current_learner_id, matching_sense_id, source_links.example_id
        from public.sense_examples as source_links
        where source_links.learner_id = current_learner_id
          and source_links.sense_id = source_sense.id
        on conflict do nothing;

        delete from public.senses where id = source_sense.id;
      end if;
    end loop;

    delete from public.vocabulary_entries where id = selected_entry.id;
  end loop;

  return cardinality(p_vocabulary_entry_ids);
end;
$function$;

revoke all on function public.capture_learning_language_entry(uuid, text, text, text, text, uuid, boolean, text, uuid) from public;
grant execute on function public.capture_learning_language_entry(uuid, text, text, text, text, uuid, boolean, text, uuid) to authenticated;

create or replace function public.library_json(p_library public.libraries)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_library.id,
    'learning_language_id', p_library.learning_language_id,
    'name', p_library.name,
    'description', p_library.description,
    'answer_language_tag', p_library.answer_language_tag,
    'is_default', p_library.is_default,
    'visibility', p_library.visibility,
    'entry_count', (
      select count(*)
      from public.learning_vocabulary_entries
      where learning_vocabulary_entries.library_id = p_library.id
        and exists (
          select 1
          from public.vocabulary_entries
          where vocabulary_entries.learning_vocabulary_entry_id = learning_vocabulary_entries.id
        )
    ),
    'collection_count', (
      select count(*)
      from public.collections
      where collections.library_id = p_library.id
    )
  );
$$;

revoke all on function public.library_json(public.libraries) from public, anon, authenticated;

create or replace function public.library_overview(p_learning_language_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  primary_id uuid;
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

  primary_id := public.primary_library_id(current_learner_id, p_learning_language_id);

  return (
    select coalesce(jsonb_agg(
      public.library_json(libraries) || jsonb_build_object('is_primary', libraries.id = primary_id)
      order by libraries.created_at, libraries.id
    ), '[]'::jsonb)
    from public.libraries
    where libraries.learner_id = current_learner_id
      and libraries.learning_language_id = p_learning_language_id
  );
end;
$$;

revoke all on function public.library_overview(uuid) from public, anon;
grant execute on function public.library_overview(uuid) to authenticated;

create or replace function public.create_library(
  p_learning_language_id uuid,
  p_name text,
  p_answer_language_tag text,
  p_description text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  clean_name text := btrim(p_name);
  answer_tag text;
  created_library public.libraries%rowtype;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if coalesce(clean_name, '') = '' then
    raise exception 'Library name is required.';
  end if;

  if coalesce(btrim(p_answer_language_tag), '') = '' then
    raise exception 'Answer Language is required.';
  end if;

  answer_tag := public.canonical_language_tag(btrim(p_answer_language_tag));

  perform 1
  from public.learning_languages
  where id = p_learning_language_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Learning Language is unavailable.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('library:' || current_learner_id::text || p_learning_language_id::text, 0));

  insert into public.libraries (learner_id, learning_language_id, answer_language_tag, name, description, is_default)
  values (
    current_learner_id,
    p_learning_language_id,
    answer_tag,
    clean_name,
    nullif(btrim(p_description), ''),
    not exists (
      select 1
      from public.libraries
      where learner_id = current_learner_id
        and learning_language_id = p_learning_language_id
        and answer_language_tag = answer_tag
        and is_default
    )
  )
  returning * into created_library;

  return public.library_json(created_library);
end;
$$;

revoke all on function public.create_library(uuid, text, text, text) from public, anon;
grant execute on function public.create_library(uuid, text, text, text) to authenticated;

create or replace function public.update_library(p_library_id uuid, p_name text, p_description text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  clean_name text := btrim(p_name);
  updated_library public.libraries%rowtype;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if coalesce(clean_name, '') = '' then
    raise exception 'Library name is required.';
  end if;

  update public.libraries
  set name = clean_name,
      description = nullif(btrim(p_description), ''),
      updated_at = now()
  where id = p_library_id
    and learner_id = current_learner_id
  returning * into updated_library;

  if not found then
    raise exception 'Library is unavailable.';
  end if;

  return public.library_json(updated_library);
end;
$$;

revoke all on function public.update_library(uuid, text, text) from public, anon;
grant execute on function public.update_library(uuid, text, text) to authenticated;

drop function public.create_collection(uuid, text);

create or replace function public.create_collection(p_learning_language_id uuid, p_name text, p_library_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  clean_name text := btrim(p_name);
  selected_library_id uuid;
  created_collection public.collections%rowtype;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  if coalesce(clean_name, '') = '' then
    raise exception 'Collection name is required.';
  end if;

  perform 1
  from public.learning_languages
  where id = p_learning_language_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Learning Language is unavailable.';
  end if;

  if p_library_id is null then
    selected_library_id := public.capture_library_id(current_learner_id, p_learning_language_id, null);
  else
    select id into selected_library_id
    from public.libraries
    where id = p_library_id
      and learner_id = current_learner_id
      and learning_language_id = p_learning_language_id;

    if selected_library_id is null then
      raise exception 'Library is unavailable.';
    end if;
  end if;

  insert into public.collections (learner_id, learning_language_id, library_id, name)
  values (current_learner_id, p_learning_language_id, selected_library_id, clean_name)
  returning * into created_collection;

  return jsonb_build_object(
    'id', created_collection.id,
    'learningLanguageId', created_collection.learning_language_id,
    'libraryId', created_collection.library_id,
    'name', created_collection.name
  );
end;
$$;

revoke all on function public.create_collection(uuid, text, uuid) from public, anon;
grant execute on function public.create_collection(uuid, text, uuid) to authenticated;

drop function public.library_page(uuid, text, uuid, boolean, text, text, integer);

create or replace function public.library_page(
  p_learning_language_id uuid,
  p_query text default null,
  p_collection_id uuid default null,
  p_unfiled boolean default false,
  p_progress_state text default null,
  p_cursor text default null,
  p_limit integer default 50,
  p_library_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  page_size integer := least(greatest(coalesce(p_limit, 50), 1), 500);
  cursor_created_at timestamptz;
  cursor_id uuid;
  shown_library_id uuid;
  search_text text := nullif(lower(btrim(regexp_replace(normalize(coalesce(p_query, ''), nfc), '\s+', ' ', 'g'))), '');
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
      select language_entries.*
      from language_entries
      where (not coalesce(p_unfiled, false) or not exists (
          select 1 from filed_entries where filed_entries.learning_vocabulary_entry_id = language_entries.id
        ))
        and (p_collection_id is null or exists (
          select 1
          from public.collection_memberships
          where collection_memberships.collection_id = p_collection_id
            and collection_memberships.learning_vocabulary_entry_id = language_entries.id
            and collection_memberships.learner_id = current_learner_id
        ))
        and (p_progress_state is null or exists (
          select 1
          from entry_states
          where entry_states.learning_vocabulary_entry_id = language_entries.id
            and entry_states.state = p_progress_state
        ))
        and (search_text is null or exists (
          select 1
          from public.vocabulary_entries
          left join public.senses
            on senses.vocabulary_entry_id = vocabulary_entries.id
            and senses.learner_id = current_learner_id
          left join public.translations
            on translations.sense_id = senses.id
            and translations.learner_id = current_learner_id
          where vocabulary_entries.learning_vocabulary_entry_id = language_entries.id
            and vocabulary_entries.learner_id = current_learner_id
            and (
              strpos(lower(btrim(regexp_replace(normalize(vocabulary_entries.expression, nfc), '\s+', ' ', 'g'))), search_text) > 0
              or strpos(lower(btrim(regexp_replace(normalize(coalesce(translations.text, ''), nfc), '\s+', ' ', 'g'))), search_text) > 0
            )
        ))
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
$$;

revoke all on function public.library_page(uuid, text, uuid, boolean, text, text, integer, uuid) from public, anon;
grant execute on function public.library_page(uuid, text, uuid, boolean, text, text, integer, uuid) to authenticated;

create or replace function public.collection_entry_candidates(p_collection_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  collection_language_id uuid;
  collection_library_id uuid;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  select learning_language_id, library_id
  into collection_language_id, collection_library_id
  from public.collections
  where id = p_collection_id
    and learner_id = current_learner_id;

  if collection_language_id is null then
    raise exception 'Collection is unavailable.';
  end if;

  return (
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'learning_vocabulary_entry_id', learning_vocabulary_entries.id,
        'expression', btrim(first_entry.expression),
        'translations', (
          select coalesce(jsonb_agg(translations.text order by vocabulary_entries.created_at, vocabulary_entries.id, senses.created_at, senses.id, translations.created_at, translations.id), '[]'::jsonb)
          from public.vocabulary_entries
          join public.senses
            on senses.vocabulary_entry_id = vocabulary_entries.id
            and senses.learner_id = current_learner_id
          join public.translations
            on translations.sense_id = senses.id
            and translations.learner_id = current_learner_id
          where vocabulary_entries.learning_vocabulary_entry_id = learning_vocabulary_entries.id
            and vocabulary_entries.learner_id = current_learner_id
        )
      )
      order by learning_vocabulary_entries.created_at desc, learning_vocabulary_entries.id desc
    ), '[]'::jsonb)
    from public.learning_vocabulary_entries
    cross join lateral (
      select vocabulary_entries.expression
      from public.vocabulary_entries
      where vocabulary_entries.learning_vocabulary_entry_id = learning_vocabulary_entries.id
        and vocabulary_entries.learner_id = current_learner_id
      order by vocabulary_entries.created_at, vocabulary_entries.id
      limit 1
    ) as first_entry
    where learning_vocabulary_entries.learner_id = current_learner_id
      and learning_vocabulary_entries.learning_language_id = collection_language_id
      and learning_vocabulary_entries.library_id = collection_library_id
      and not exists (
        select 1
        from public.collection_memberships
        where collection_memberships.collection_id = p_collection_id
          and collection_memberships.learning_vocabulary_entry_id = learning_vocabulary_entries.id
      )
  );
end;
$$;

revoke all on function public.collection_entry_candidates(uuid) from public, anon;
grant execute on function public.collection_entry_candidates(uuid) to authenticated;
