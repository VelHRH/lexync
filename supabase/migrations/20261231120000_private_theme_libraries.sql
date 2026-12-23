create or replace function public.refuse_publishing_theme_library()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.themes where themes.library_id = new.id) then
    raise exception 'A Theme Library stays private and cannot be published.';
  end if;

  return new;
end;
$$;

revoke all on function public.refuse_publishing_theme_library() from public, anon, authenticated;

create trigger refuse_publishing_theme_library
before insert or update of visibility on public.libraries
for each row
when (new.visibility = 'published')
execute function public.refuse_publishing_theme_library();

create or replace function public.unpublish_theme_libraries()
returns bigint
language sql
volatile
security definer
set search_path = ''
as $$
  with unpublished as (
    update public.libraries
    set visibility = 'private',
        updated_at = now()
    where visibility = 'published'
      and exists (select 1 from public.themes where themes.library_id = libraries.id)
    returning 1
  )
  select count(*) from unpublished;
$$;

revoke all on function public.unpublish_theme_libraries() from public, anon, authenticated;

select public.unpublish_theme_libraries();
