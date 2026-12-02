alter table public.libraries add column published_at timestamptz;

update public.libraries
set published_at = updated_at
where visibility = 'published';

create or replace function public.stamp_library_published_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.visibility = 'published' and old.visibility is distinct from 'published' then
    new.published_at := clock_timestamp();
  end if;

  return new;
end;
$$;

revoke all on function public.stamp_library_published_at() from public, anon, authenticated;

create trigger stamp_library_published_at
before update of visibility on public.libraries
for each row execute function public.stamp_library_published_at();

create index libraries_catalogue
on public.libraries (published_at desc, id desc)
where visibility = 'published' and not hidden;

create table public.library_adds (
  id uuid primary key default gen_random_uuid(),
  learner_id uuid not null references auth.users(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  source_library_id uuid references public.libraries(id) on delete set null,
  copy_library_id uuid references public.libraries(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (learner_id, source_library_id),
  check (learner_id <> author_id)
);

create index library_adds_source on public.library_adds (source_library_id);
create index library_adds_author on public.library_adds (author_id);

alter table public.library_adds enable row level security;
revoke all on public.library_adds from anon, authenticated;

create or replace function public.library_add_count(p_library_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select count(distinct learner_id)
  from public.library_adds
  where source_library_id = p_library_id;
$$;

revoke all on function public.library_add_count(uuid) from public, anon, authenticated;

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
    'is_copy', p_library.is_copy,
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
    ),
    'add_count', public.library_add_count(p_library.id),
    'source_author_handle', (
      select learner_profiles.public_handle
      from public.library_adds
      join public.learner_profiles
        on learner_profiles.learner_id = library_adds.author_id
      where library_adds.copy_library_id = p_library.id
    )
  );
$$;

revoke all on function public.library_json(public.libraries) from public, anon, authenticated;

create or replace function public.shareable_library_senses(p_library_id uuid)
returns table (learning_vocabulary_entry_id uuid, sense_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct learning_vocabulary_entries.id, senses.id
  from public.libraries
  join public.learning_vocabulary_entries
    on learning_vocabulary_entries.library_id = libraries.id
  join public.vocabulary_entries
    on vocabulary_entries.learning_vocabulary_entry_id = learning_vocabulary_entries.id
    and vocabulary_entries.learner_id = libraries.learner_id
  join public.senses
    on senses.vocabulary_entry_id = vocabulary_entries.id
    and senses.learner_id = libraries.learner_id
  where libraries.id = p_library_id
    and exists (
      select 1
      from public.translations
      where translations.sense_id = senses.id
        and translations.learner_id = libraries.learner_id
        and translations.answer_language_tag = libraries.answer_language_tag
    );
$$;

revoke all on function public.shareable_library_senses(uuid) from public, anon, authenticated;

create or replace function public.catalogue_card_json(p_library public.libraries)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_library.id,
    'name', p_library.name,
    'description', p_library.description,
    'learning_language_tag', (
      select language_tag
      from public.learning_languages
      where id = p_library.learning_language_id
    ),
    'answer_language_tag', p_library.answer_language_tag,
    'author_handle', (
      select public_handle
      from public.learner_profiles
      where learner_id = p_library.learner_id
    ),
    'entry_count', (
      select count(distinct learning_vocabulary_entry_id)
      from public.shareable_library_senses(p_library.id)
    ),
    'collection_count', (
      select count(*)
      from public.collections
      where collections.library_id = p_library.id
    ),
    'add_count', public.library_add_count(p_library.id),
    'published_at', p_library.published_at,
    'added', exists (
      select 1
      from public.library_adds
      where library_adds.learner_id = auth.uid()
        and library_adds.source_library_id = p_library.id
    ),
    'own', p_library.learner_id = auth.uid()
  );
$$;

revoke all on function public.catalogue_card_json(public.libraries) from public, anon, authenticated;

create or replace function public.catalogue_libraries(
  p_learning_language_tag text,
  p_answer_language_tag text default null,
  p_query text default null,
  p_sort text default 'popular',
  p_cursor text default null,
  p_limit integer default 24
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  page_size integer := least(greatest(coalesce(p_limit, 24), 1), 100);
  learning_tag text := public.canonical_language_tag(btrim(p_learning_language_tag));
  answer_tag text := case
    when nullif(btrim(p_answer_language_tag), '') is null then null
    else public.canonical_language_tag(btrim(p_answer_language_tag))
  end;
  search_text text := nullif(lower(btrim(regexp_replace(normalize(coalesce(p_query, ''), nfc), '\s+', ' ', 'g'))), '');
  sort_order text := coalesce(p_sort, 'popular');
  cursor_add_count bigint;
  cursor_published_at timestamptz;
  cursor_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.';
  end if;

  if sort_order not in ('popular', 'newest') then
    raise exception 'The Catalogue sort is unavailable.';
  end if;

  if p_cursor is not null then
    begin
      cursor_add_count := split_part(p_cursor, '|', 1)::bigint;
      cursor_published_at := split_part(p_cursor, '|', 2)::timestamptz;
      cursor_id := split_part(p_cursor, '|', 3)::uuid;
    exception when others then
      raise exception 'The Catalogue cursor is invalid.';
    end;
  end if;

  return (
    with listed as (
      select
        libraries,
        public.library_add_count(libraries.id) as add_count,
        libraries.published_at,
        libraries.id
      from public.libraries
      join public.learning_languages
        on learning_languages.id = libraries.learning_language_id
      where libraries.visibility = 'published'
        and not libraries.hidden
        and learning_languages.language_tag = learning_tag
        and (answer_tag is null or libraries.answer_language_tag = answer_tag)
        and (search_text is null or strpos(lower(btrim(regexp_replace(normalize(libraries.name, nfc), '\s+', ' ', 'g'))), search_text) > 0)
        and exists (
          select 1
          from public.learner_profiles
          where learner_profiles.learner_id = libraries.learner_id
        )
    ), ranked as (
      select
        listed.*,
        case when sort_order = 'popular' then listed.add_count else 0 end as sort_count
      from listed
    ), page_rows as (
      select ranked.*
      from ranked
      where cursor_id is null
        or (ranked.sort_count, ranked.published_at, ranked.id) < (cursor_add_count, cursor_published_at, cursor_id)
      order by ranked.sort_count desc, ranked.published_at desc, ranked.id desc
      limit page_size + 1
    ), numbered as (
      select page_rows.*, row_number() over (order by page_rows.sort_count desc, page_rows.published_at desc, page_rows.id desc) as position
      from page_rows
    )
    select jsonb_build_object(
      'libraries', coalesce((
        select jsonb_agg(public.catalogue_card_json(numbered.libraries) order by numbered.position)
        from numbered
        where numbered.position <= page_size
      ), '[]'::jsonb),
      'next_cursor', (
        select numbered.sort_count::text || '|' || numbered.published_at::text || '|' || numbered.id::text
        from numbered
        where numbered.position = page_size
          and exists (select 1 from numbered as extra where extra.position = page_size + 1)
      )
    )
  );
end;
$$;

revoke all on function public.catalogue_libraries(text, text, text, text, text, integer) from public, anon;
grant execute on function public.catalogue_libraries(text, text, text, text, text, integer) to authenticated;

create or replace function public.catalogue_library(p_library_id uuid)
returns public.libraries
language sql
stable
security definer
set search_path = ''
as $$
  select libraries.*
  from public.libraries
  where libraries.id = p_library_id
    and libraries.visibility = 'published'
    and not libraries.hidden
    and exists (
      select 1
      from public.learner_profiles
      where learner_profiles.learner_id = libraries.learner_id
    );
$$;

revoke all on function public.catalogue_library(uuid) from public, anon, authenticated;

create or replace function public.shared_sense_json(p_sense_id uuid, p_answer_language_tag text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'translations', coalesce((
      select jsonb_agg(translations.text order by translations.created_at, translations.id)
      from public.translations
      where translations.sense_id = p_sense_id
        and translations.answer_language_tag = p_answer_language_tag
    ), '[]'::jsonb),
    'examples', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'text', examples.text,
          'translations', coalesce((
            select jsonb_agg(example_translations.text order by example_translations.created_at, example_translations.id)
            from public.example_translations
            where example_translations.example_id = examples.id
              and example_translations.answer_language_tag = p_answer_language_tag
          ), '[]'::jsonb)
        ) order by sense_examples.created_at, examples.id
      )
      from public.sense_examples
      join public.examples
        on examples.id = sense_examples.example_id
        and examples.learner_id = sense_examples.learner_id
      where sense_examples.sense_id = p_sense_id
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.shared_sense_json(uuid, text) from public, anon, authenticated;

create or replace function public.preview_published_library(
  p_library_id uuid,
  p_cursor text default null,
  p_limit integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  selected_library public.libraries%rowtype;
  page_size integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  cursor_created_at timestamptz;
  cursor_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.';
  end if;

  selected_library := public.catalogue_library(p_library_id);

  if selected_library.id is null then
    raise exception 'Library is unavailable.';
  end if;

  if p_cursor is not null then
    begin
      cursor_created_at := split_part(p_cursor, '|', 1)::timestamptz;
      cursor_id := split_part(p_cursor, '|', 2)::uuid;
    exception when others then
      raise exception 'The preview cursor is invalid.';
    end;
  end if;

  return (
    with shared as (
      select * from public.shareable_library_senses(selected_library.id)
    ), page_rows as (
      select learning_vocabulary_entries.id, learning_vocabulary_entries.expression, learning_vocabulary_entries.created_at
      from public.learning_vocabulary_entries
      where learning_vocabulary_entries.id in (select learning_vocabulary_entry_id from shared)
        and (cursor_id is null or (learning_vocabulary_entries.created_at, learning_vocabulary_entries.id) > (cursor_created_at, cursor_id))
      order by learning_vocabulary_entries.created_at, learning_vocabulary_entries.id
      limit page_size + 1
    ), numbered as (
      select page_rows.*, row_number() over (order by page_rows.created_at, page_rows.id) as position
      from page_rows
    )
    select jsonb_build_object(
      'library', public.catalogue_card_json(selected_library),
      'collections', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'name', collections.name,
            'entry_count', (
              select count(*)
              from public.collection_memberships
              where collection_memberships.collection_id = collections.id
                and collection_memberships.learning_vocabulary_entry_id in (select learning_vocabulary_entry_id from shared)
            )
          ) order by collections.created_at, collections.id
        )
        from public.collections
        where collections.library_id = selected_library.id
      ), '[]'::jsonb),
      'entries', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'expression', numbered.expression,
            'senses', (
              select jsonb_agg(public.shared_sense_json(senses.id, selected_library.answer_language_tag) order by senses.created_at, senses.id)
              from shared
              join public.senses on senses.id = shared.sense_id
              where shared.learning_vocabulary_entry_id = numbered.id
            )
          ) order by numbered.position
        )
        from numbered
        where numbered.position <= page_size
      ), '[]'::jsonb),
      'next_cursor', (
        select numbered.created_at::text || '|' || numbered.id::text
        from numbered
        where numbered.position = page_size
          and exists (select 1 from numbered as extra where extra.position = page_size + 1)
      )
    )
  );
end;
$$;

revoke all on function public.preview_published_library(uuid, text, integer) from public, anon;
grant execute on function public.preview_published_library(uuid, text, integer) to authenticated;

create or replace function public.add_published_library(p_library_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  source_library public.libraries%rowtype;
  source_language_tag text;
  target_language_id uuid;
  pair_id uuid;
  copy_library public.libraries%rowtype;
  source_entry record;
  source_sense record;
  source_example record;
  source_collection record;
  copied_entry_id uuid;
  bridge_entry_id uuid;
  copied_sense_id uuid;
  copied_example_id uuid;
  copied_collection_id uuid;
  copied_entries jsonb := '{}'::jsonb;
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  source_library := public.catalogue_library(p_library_id);

  if source_library.id is null then
    raise exception 'Library is unavailable.';
  end if;

  if source_library.learner_id = current_learner_id then
    raise exception 'You cannot add your own Library.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('library-add:' || current_learner_id::text || source_library.id::text, 0));

  if exists (
    select 1
    from public.library_adds
    where learner_id = current_learner_id
      and source_library_id = source_library.id
  ) then
    raise exception 'You already added this Library.';
  end if;

  select language_tag into source_language_tag
  from public.learning_languages
  where id = source_library.learning_language_id;

  perform pg_advisory_xact_lock(hashtextextended(current_learner_id::text || source_language_tag, 0));

  select id into target_language_id
  from public.learning_languages
  where learner_id = current_learner_id
    and language_tag = source_language_tag;

  if target_language_id is null then
    insert into public.learning_languages (learner_id, language_tag)
    values (current_learner_id, source_language_tag)
    returning id into target_language_id;
  end if;

  insert into public.learner_language_state (learner_id, active_learning_language_id)
  values (current_learner_id, target_language_id)
  on conflict (learner_id) do nothing;

  perform pg_advisory_xact_lock(hashtextextended('library:' || current_learner_id::text || target_language_id::text, 0));

  insert into public.libraries (learner_id, learning_language_id, answer_language_tag, name, description, is_default, is_copy, source_library_id)
  values (
    current_learner_id,
    target_language_id,
    source_library.answer_language_tag,
    source_library.name,
    source_library.description,
    not exists (
      select 1
      from public.libraries
      where learner_id = current_learner_id
        and learning_language_id = target_language_id
        and answer_language_tag = source_library.answer_language_tag
        and is_default
    ),
    true,
    source_library.id
  )
  returning * into copy_library;

  insert into public.study_pairs (learner_id, target_language_tag, reference_language_tag, is_primary)
  values (
    current_learner_id,
    source_language_tag,
    source_library.answer_language_tag,
    not exists (
      select 1
      from public.study_pairs
      where learner_id = current_learner_id
        and target_language_tag = source_language_tag
    )
  )
  on conflict (learner_id, target_language_tag, reference_language_tag) do nothing
  returning id into pair_id;

  if pair_id is null then
    select id into pair_id
    from public.study_pairs
    where learner_id = current_learner_id
      and target_language_tag = source_language_tag
      and reference_language_tag = source_library.answer_language_tag;
  end if;

  for source_entry in
    select learning_vocabulary_entries.id, learning_vocabulary_entries.expression
    from public.learning_vocabulary_entries
    where learning_vocabulary_entries.id in (
      select learning_vocabulary_entry_id from public.shareable_library_senses(source_library.id)
    )
    order by learning_vocabulary_entries.created_at, learning_vocabulary_entries.id
  loop
    insert into public.learning_vocabulary_entries (learner_id, learning_language_id, library_id, expression)
    values (current_learner_id, target_language_id, copy_library.id, source_entry.expression)
    returning id into copied_entry_id;

    copied_entries := copied_entries || jsonb_build_object(source_entry.id::text, copied_entry_id);

    insert into public.vocabulary_entries (learner_id, study_pair_id, library_id, expression)
    values (current_learner_id, pair_id, copy_library.id, source_entry.expression)
    returning id into bridge_entry_id;

    for source_sense in
      select senses.id
      from public.shareable_library_senses(source_library.id) as shared
      join public.senses on senses.id = shared.sense_id
      where shared.learning_vocabulary_entry_id = source_entry.id
      order by senses.created_at, senses.id
    loop
      insert into public.senses (learner_id, vocabulary_entry_id)
      values (current_learner_id, bridge_entry_id)
      returning id into copied_sense_id;

      insert into public.translations (learner_id, sense_id, text, answer_language_tag)
      select current_learner_id, copied_sense_id, translations.text, translations.answer_language_tag
      from public.translations
      where translations.sense_id = source_sense.id
        and translations.answer_language_tag = source_library.answer_language_tag
      order by translations.created_at, translations.id
      on conflict (learner_id, sense_id, answer_language_tag, translation_identity) do nothing;

      for source_example in
        select examples.id, examples.text
        from public.sense_examples
        join public.examples
          on examples.id = sense_examples.example_id
          and examples.learner_id = sense_examples.learner_id
        where sense_examples.sense_id = source_sense.id
        order by sense_examples.created_at, examples.id
      loop
        select resolved.resolved_example_id into copied_example_id
        from public.resolve_example(current_learner_id, target_language_id, source_example.text) as resolved;

        insert into public.sense_examples (learner_id, sense_id, example_id)
        values (current_learner_id, copied_sense_id, copied_example_id)
        on conflict do nothing;

        insert into public.example_translations (learner_id, example_id, text, answer_language_tag)
        select current_learner_id, copied_example_id, example_translations.text, example_translations.answer_language_tag
        from public.example_translations
        where example_translations.example_id = source_example.id
          and example_translations.answer_language_tag = source_library.answer_language_tag
        on conflict (learner_id, example_id, answer_language_tag) do nothing;
      end loop;
    end loop;
  end loop;

  for source_collection in
    select collections.id, collections.name, collections.created_at
    from public.collections
    where collections.library_id = source_library.id
    order by collections.created_at, collections.id
  loop
    insert into public.collections (learner_id, learning_language_id, library_id, name)
    values (current_learner_id, target_language_id, copy_library.id, source_collection.name)
    returning id into copied_collection_id;

    insert into public.collection_memberships (learner_id, collection_id, learning_language_id, learning_vocabulary_entry_id)
    select current_learner_id, copied_collection_id, target_language_id, (copied_entries->>collection_memberships.learning_vocabulary_entry_id::text)::uuid
    from public.collection_memberships
    where copied_entries ? collection_memberships.learning_vocabulary_entry_id::text
      and collection_memberships.collection_id = source_collection.id;
  end loop;

  insert into public.library_adds (learner_id, author_id, source_library_id, copy_library_id)
  values (current_learner_id, source_library.learner_id, source_library.id, copy_library.id);

  return public.library_json(copy_library) || jsonb_build_object('learning_language_tag', source_language_tag);
end;
$$;

revoke all on function public.add_published_library(uuid) from public, anon;
grant execute on function public.add_published_library(uuid) to authenticated;

create or replace function public.catalogue_language_pairs()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.';
  end if;

  return (
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'learning_language_tag', pairs.learning_language_tag,
        'answer_language_tag', pairs.answer_language_tag,
        'library_count', pairs.library_count
      ) order by pairs.learning_language_tag, pairs.answer_language_tag
    ), '[]'::jsonb)
    from (
      select learning_languages.language_tag as learning_language_tag, libraries.answer_language_tag, count(*) as library_count
      from public.libraries
      join public.learning_languages
        on learning_languages.id = libraries.learning_language_id
      where libraries.visibility = 'published'
        and not libraries.hidden
        and exists (
          select 1
          from public.learner_profiles
          where learner_profiles.learner_id = libraries.learner_id
        )
      group by learning_languages.language_tag, libraries.answer_language_tag
    ) as pairs
  );
end;
$$;

revoke all on function public.catalogue_language_pairs() from public, anon;
grant execute on function public.catalogue_language_pairs() to authenticated;
