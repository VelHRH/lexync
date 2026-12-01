create or replace function public.library_page(
  p_learning_language_id uuid,
  p_query text default null,
  p_collection_id uuid default null,
  p_unfiled boolean default false,
  p_progress_state text default null,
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
  current_learner_id uuid := auth.uid();
  page_size integer := least(greatest(coalesce(p_limit, 50), 1), 500);
  cursor_created_at timestamptz;
  cursor_id uuid;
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

  if p_collection_id is not null then
    perform 1
    from public.collections
    where id = p_collection_id
      and learner_id = current_learner_id
      and learning_language_id = p_learning_language_id;

    if not found then
      raise exception 'Collection is unavailable.';
    end if;
  end if;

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

revoke all on function public.library_page(uuid, text, uuid, boolean, text, text, integer) from public, anon;
grant execute on function public.library_page(uuid, text, uuid, boolean, text, text, integer) to authenticated;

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
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  select learning_language_id
  into collection_language_id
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
