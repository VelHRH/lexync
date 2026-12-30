create table public.theme_moved_out_expressions (
  theme_id uuid not null references public.themes(id) on delete cascade,
  expression text not null,
  expression_identity text collate public.unicode_casefold not null generated always as (public.expression_identity(expression)) stored,
  moved_at timestamptz not null default now(),
  primary key (theme_id, expression_identity)
);

alter table public.theme_moved_out_expressions enable row level security;

revoke all on public.theme_moved_out_expressions from anon, authenticated;

create or replace function public.move_vocabulary_entry_to_library(p_learning_vocabulary_entry_id uuid, p_library_id uuid)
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
end;
$$;

create or replace function public.theme_avoided_expressions(p_learner_id uuid, p_learning_language_id uuid, p_library_id uuid)
returns table (expression text, expression_identity text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct on (avoided.expression_identity) avoided.expression, avoided.expression_identity::text
  from (
    select entries.expression, entries.expression_identity, entries.created_at, entries.id
    from public.learning_vocabulary_entries as entries
    where entries.learner_id = p_learner_id
      and entries.learning_language_id = p_learning_language_id
      and (
        entries.library_id = p_library_id
        or (
          exists (
            select 1
            from public.vocabulary_entries as bridge
            join public.senses
              on senses.vocabulary_entry_id = bridge.id
              and senses.learner_id = bridge.learner_id
            where bridge.learning_vocabulary_entry_id = entries.id
              and bridge.learner_id = p_learner_id
          )
          and not exists (
            select 1
            from public.vocabulary_entries as bridge
            join public.senses
              on senses.vocabulary_entry_id = bridge.id
              and senses.learner_id = bridge.learner_id
            where bridge.learning_vocabulary_entry_id = entries.id
              and bridge.learner_id = p_learner_id
              and not public.sense_is_learned(senses.id, p_learner_id)
          )
        )
      )
    union all
    select moved_out.expression, moved_out.expression_identity, moved_out.moved_at, null
    from public.theme_moved_out_expressions as moved_out
    join public.themes on themes.id = moved_out.theme_id
    where themes.library_id = p_library_id
      and themes.learner_id = p_learner_id
  ) as avoided
  order by avoided.expression_identity, avoided.created_at, avoided.id;
$$;
