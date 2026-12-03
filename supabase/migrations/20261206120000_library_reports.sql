create table public.library_reports (
  id uuid primary key default gen_random_uuid(),
  library_id uuid not null references public.libraries(id) on delete cascade,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (char_length(reason) between 1 and 1000),
  created_at timestamptz not null default now(),
  unique (library_id, reporter_id)
);

create index library_reports_reporter on public.library_reports (reporter_id);

alter table public.library_reports enable row level security;
revoke all on public.library_reports from anon, authenticated;

create or replace function public.report_library(p_library_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_learner_id uuid := auth.uid();
  reported_library public.libraries%rowtype;
  clean_reason text := btrim(coalesce(p_reason, ''));
begin
  if current_learner_id is null then
    raise exception 'Authentication is required.';
  end if;

  reported_library := public.catalogue_library(p_library_id);

  if reported_library.id is null then
    raise exception 'Library is unavailable.';
  end if;

  if reported_library.learner_id = current_learner_id then
    raise exception 'You cannot report your own Library.';
  end if;

  if clean_reason = '' then
    raise exception 'Give a reason for the report.';
  end if;

  if char_length(clean_reason) > 1000 then
    raise exception 'A report reason uses at most 1000 characters.';
  end if;

  insert into public.library_reports (library_id, reporter_id, reason)
  values (reported_library.id, current_learner_id, clean_reason)
  on conflict (library_id, reporter_id) do nothing;

  if not found then
    raise exception 'You already reported this Library.';
  end if;
end;
$$;

revoke all on function public.report_library(uuid, text) from public, anon;
grant execute on function public.report_library(uuid, text) to authenticated;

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
    'author_username', (
      select username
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
    'audio_clip_count', (
      select count(*)
      from public.learning_vocabulary_entries
      where learning_vocabulary_entries.audio_clip_path is not null
        and learning_vocabulary_entries.id in (
          select learning_vocabulary_entry_id from public.shareable_library_senses(p_library.id)
        )
    ),
    'add_count', public.library_add_count(p_library.id),
    'published_at', p_library.published_at,
    'added', exists (
      select 1
      from public.library_adds
      where library_adds.learner_id = auth.uid()
        and library_adds.source_library_id = p_library.id
    ),
    'reported', exists (
      select 1
      from public.library_reports
      where library_reports.reporter_id = auth.uid()
        and library_reports.library_id = p_library.id
    ),
    'own', p_library.learner_id = auth.uid()
  );
$$;

revoke all on function public.catalogue_card_json(public.libraries) from public, anon, authenticated;
