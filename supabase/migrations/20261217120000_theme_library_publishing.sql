create or replace function public.guard_theme_library_not_copy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.libraries
    where id = new.library_id
      and is_copy
  ) then
    raise exception 'A Library Copy cannot become a Theme.';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_theme_library_not_copy() from public, anon, authenticated;

create trigger guard_theme_library_not_copy
before insert or update of library_id on public.themes
for each row
execute function public.guard_theme_library_not_copy();
