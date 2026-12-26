create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

create index if not exists learning_vocabulary_entries_audio_clip_path
on public.learning_vocabulary_entries (audio_clip_path)
where audio_clip_path is not null;

create table public.audio_clip_object_deletions (
  path text primary key,
  queued_at timestamptz not null default now(),
  request_id bigint,
  requested_at timestamptz
);

alter table public.audio_clip_object_deletions enable row level security;
revoke all on public.audio_clip_object_deletions from public, anon, authenticated;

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
  );
$$;

revoke all on function public.audio_clip_object_in_use(text) from public, anon, authenticated;

create or replace function public.queue_audio_clip_object_deletions(p_paths text[])
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audio_clip_object_deletions (path)
  select distinct path
  from unnest(p_paths) as path
  where path is not null
    and not public.audio_clip_object_in_use(path)
  on conflict (path) do nothing;
$$;

revoke all on function public.queue_audio_clip_object_deletions(text[]) from public, anon, authenticated;

create or replace function public.request_audio_clip_object_deletions(p_paths text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  storage_url text := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url' limit 1);
  secret_key text := (select decrypted_secret from vault.decrypted_secrets where name = 'secret_key' limit 1);
  batch text[];
  sent_request_id bigint;
begin
  delete from public.audio_clip_object_deletions
  where path = any(p_paths)
    and public.audio_clip_object_in_use(path);

  if storage_url is null or secret_key is null then
    return;
  end if;

  for batch in
    select array_agg(path)
    from (
      select path, (row_number() over (order by path) - 1) / 100 as chunk
      from public.audio_clip_object_deletions
      where path = any(p_paths)
        and request_id is null
    ) as pending
    group by chunk
  loop
    sent_request_id := net.http_delete(
      url := rtrim(storage_url, '/') || '/storage/v1/object/vocabulary-audio-clips',
      headers := jsonb_build_object('apikey', secret_key, 'Content-Type', 'application/json')
        || case when secret_key like 'sb\_secret\_%' then '{}'::jsonb else jsonb_build_object('Authorization', 'Bearer ' || secret_key) end,
      body := jsonb_build_object('prefixes', to_jsonb(batch))
    );

    update public.audio_clip_object_deletions as deletions
    set request_id = sent_request_id,
        requested_at = now()
    where deletions.path = any(batch);
  end loop;
end;
$$;

revoke all on function public.request_audio_clip_object_deletions(text[]) from public, anon, authenticated;

create or replace function public.request_queued_audio_clip_object_deletions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.request_audio_clip_object_deletions(array(
    select path
    from public.audio_clip_object_deletions
    where request_id is null
      and queued_at = now()
  ));
  return null;
end;
$$;

revoke all on function public.request_queued_audio_clip_object_deletions() from public, anon, authenticated;

create constraint trigger request_queued_audio_clip_object_deletions
after insert on public.audio_clip_object_deletions
deferrable initially deferred
for each row execute function public.request_queued_audio_clip_object_deletions();

create or replace function public.queue_replaced_audio_clip_objects()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.audio_clip_object_deletions
  where request_id is null
    and path in (select audio_clip_path from new_entries where audio_clip_path is not null);

  perform public.queue_audio_clip_object_deletions(array(
    select old_entries.audio_clip_path
    from old_entries
    join new_entries on new_entries.id = old_entries.id
    where old_entries.audio_clip_path is distinct from new_entries.audio_clip_path
  ));
  return null;
end;
$$;

revoke all on function public.queue_replaced_audio_clip_objects() from public, anon, authenticated;

create trigger queue_replaced_audio_clip_objects
after update on public.learning_vocabulary_entries
referencing old table as old_entries new table as new_entries
for each statement execute function public.queue_replaced_audio_clip_objects();

create or replace function public.queue_deleted_audio_clip_objects()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.queue_audio_clip_object_deletions(array(
    select audio_clip_path from old_entries
  ));
  return null;
end;
$$;

revoke all on function public.queue_deleted_audio_clip_objects() from public, anon, authenticated;

create trigger queue_deleted_audio_clip_objects
after delete on public.learning_vocabulary_entries
referencing old table as old_entries
for each statement execute function public.queue_deleted_audio_clip_objects();

create or replace function public.drain_audio_clip_object_deletions()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.audio_clip_object_deletions as deletions
  using net._http_response as responses
  where responses.id = deletions.request_id
    and responses.status_code between 200 and 299;

  update public.audio_clip_object_deletions as deletions
  set request_id = null,
      requested_at = null
  where deletions.request_id is not null
    and (
      deletions.requested_at < now() - interval '15 minutes'
      or exists (
        select 1
        from net._http_response as responses
        where responses.id = deletions.request_id
          and (responses.status_code is null or responses.status_code not between 200 and 299)
      )
    );

  perform public.request_audio_clip_object_deletions(array(
    select path
    from public.audio_clip_object_deletions
    where request_id is null
    order by queued_at, path
    limit 1000
  ));
end;
$$;

revoke all on function public.drain_audio_clip_object_deletions() from public, anon, authenticated;

select cron.schedule(
  'drain-audio-clip-object-deletions',
  '*/5 * * * *',
  'select public.drain_audio_clip_object_deletions()'
);

create or replace function public.queue_unreferenced_audio_clip_objects()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  queued_count integer;
begin
  insert into public.audio_clip_object_deletions (path)
  select objects.name
  from storage.objects
  where objects.bucket_id = 'vocabulary-audio-clips'
    and objects.created_at < now() - interval '1 hour'
    and not public.audio_clip_object_in_use(objects.name)
  on conflict (path) do nothing;

  get diagnostics queued_count = row_count;
  return queued_count;
end;
$$;

revoke all on function public.queue_unreferenced_audio_clip_objects() from public, anon, authenticated;

select public.queue_unreferenced_audio_clip_objects();
