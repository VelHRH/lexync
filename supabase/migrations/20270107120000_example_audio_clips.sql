alter table public.examples
  add column audio_clip_path text,
  add column audio_clip_duration_ms integer;

alter table public.examples
  add constraint examples_audio_clip_check check (
    (audio_clip_path is null and audio_clip_duration_ms is null)
    or (
      audio_clip_path is not null
      and audio_clip_duration_ms is not null
      and audio_clip_duration_ms > 0
      and audio_clip_path like learner_id::text || '/examples/' || id::text || '/%'
    )
  );

create unique index examples_audio_clip_path
on public.examples (audio_clip_path)
where audio_clip_path is not null;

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
  );
$$;

revoke all on function public.audio_clip_object_in_use(text) from public, anon, authenticated;

create trigger queue_replaced_audio_clip_objects
after update on public.examples
for each row
when (old.audio_clip_path is distinct from new.audio_clip_path)
execute function public.queue_replaced_audio_clip_objects();

create trigger queue_deleted_audio_clip_objects
after delete on public.examples
referencing old table as old_entries
for each statement execute function public.queue_deleted_audio_clip_objects();

create or replace function public.clear_edited_example_audio_clip()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.audio_clip_path := null;
  new.audio_clip_duration_ms := null;
  return new;
end;
$$;

revoke all on function public.clear_edited_example_audio_clip() from public, anon, authenticated;

create trigger clear_edited_example_audio_clip
before update of text on public.examples
for each row
when (old.text is distinct from new.text and old.audio_clip_path is not null)
execute function public.clear_edited_example_audio_clip();

create or replace function public.set_example_audio_clip(
  p_example_id uuid,
  p_audio_clip_path text,
  p_audio_clip_duration_ms integer
)
returns void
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

  if nullif(btrim(coalesce(p_audio_clip_path, '')), '') is null then
    raise exception 'An Audio Clip is required.';
  end if;

  update public.examples
  set audio_clip_path = btrim(p_audio_clip_path),
      audio_clip_duration_ms = p_audio_clip_duration_ms
  where id = p_example_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Example is unavailable.';
  end if;
end;
$$;

revoke all on function public.set_example_audio_clip(uuid, text, integer) from public, anon;
grant execute on function public.set_example_audio_clip(uuid, text, integer) to authenticated;

create or replace function public.remove_example_audio_clip(p_example_id uuid)
returns void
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

  update public.examples
  set audio_clip_path = null,
      audio_clip_duration_ms = null
  where id = p_example_id
    and learner_id = current_learner_id;

  if not found then
    raise exception 'Example is unavailable.';
  end if;
end;
$$;

revoke all on function public.remove_example_audio_clip(uuid) from public, anon;
grant execute on function public.remove_example_audio_clip(uuid) to authenticated;

create policy learner_reads_example_audio_clip_objects on storage.objects
for select to authenticated
using (
  bucket_id = 'vocabulary-audio-clips'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and (storage.foldername(name))[2] = 'examples'
  and exists (
    select 1
    from public.examples
    where id::text = (storage.foldername(name))[3]
      and learner_id = (select auth.uid())
  )
);

create policy learner_inserts_example_audio_clip_objects on storage.objects
for insert to authenticated
with check (
  bucket_id = 'vocabulary-audio-clips'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and (storage.foldername(name))[2] = 'examples'
  and exists (
    select 1
    from public.examples
    where id::text = (storage.foldername(name))[3]
      and learner_id = (select auth.uid())
  )
);

create policy learner_deletes_example_audio_clip_objects on storage.objects
for delete to authenticated
using (
  bucket_id = 'vocabulary-audio-clips'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
  and (storage.foldername(name))[2] = 'examples'
  and exists (
    select 1
    from public.examples
    where id::text = (storage.foldername(name))[3]
      and learner_id = (select auth.uid())
  )
);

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
