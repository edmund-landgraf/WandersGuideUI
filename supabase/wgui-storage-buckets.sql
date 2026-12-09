-- Public art buckets used by upload-public-file (portraits, backgrounds).
-- Storage returns HTTP 400 NoSuchBucket when these rows are missing, and the
-- character sheet then cannot render the public object URL.
insert into storage.buckets (id, name, public)
values ('portraits', 'portraits', true),
       ('backgrounds', 'backgrounds', true)
on conflict (id) do update
  set name = excluded.name,
      public = true;

-- storage.objects has row level security and no policies, so an authenticated
-- upload is rejected with 42501 and the following public GET is HTTP 400.
do $$
begin
  if not exists (
    select 1 from pg_policy
    where polrelid = 'storage.objects'::regclass and polname = 'wgui_public_read_art'
  ) then
    create policy wgui_public_read_art on storage.objects
      for select using (bucket_id in ('portraits', 'backgrounds'));
  end if;
  if not exists (
    select 1 from pg_policy
    where polrelid = 'storage.objects'::regclass and polname = 'wgui_insert_own_art'
  ) then
    create policy wgui_insert_own_art on storage.objects
      for insert to authenticated
      with check (
        bucket_id in ('portraits', 'backgrounds')
        and (storage.foldername(name))[1] = (select auth.uid()::text)
      );
  end if;
  if not exists (
    select 1 from pg_policy
    where polrelid = 'storage.objects'::regclass and polname = 'wgui_update_own_art'
  ) then
    create policy wgui_update_own_art on storage.objects
      for update to authenticated
      using (
        bucket_id in ('portraits', 'backgrounds')
        and (storage.foldername(name))[1] = (select auth.uid()::text)
      )
      with check (
        bucket_id in ('portraits', 'backgrounds')
        and (storage.foldername(name))[1] = (select auth.uid()::text)
      );
  end if;
  if not exists (
    select 1 from pg_policy
    where polrelid = 'storage.objects'::regclass and polname = 'wgui_insert_shared_portrait'
  ) then
    create policy wgui_insert_shared_portrait on storage.objects
      for insert to authenticated
      with check (
        bucket_id = 'portraits'
        and (storage.foldername(name))[1] = 'shared'
        and (storage.foldername(name))[2] = (select auth.uid()::text)
      );
  end if;
  if not exists (
    select 1 from pg_policy
    where polrelid = 'storage.objects'::regclass and polname = 'wgui_update_shared_portrait'
  ) then
    create policy wgui_update_shared_portrait on storage.objects
      for update to authenticated
      using (
        bucket_id = 'portraits'
        and (storage.foldername(name))[1] = 'shared'
        and (storage.foldername(name))[2] = (select auth.uid()::text)
      )
      with check (
        bucket_id = 'portraits'
        and (storage.foldername(name))[1] = 'shared'
        and (storage.foldername(name))[2] = (select auth.uid()::text)
      );
  end if;
  if not exists (
    select 1 from pg_policy
    where polrelid = 'storage.objects'::regclass and polname = 'wgui_delete_shared_portrait'
  ) then
    create policy wgui_delete_shared_portrait on storage.objects
      for delete to authenticated
      using (
        bucket_id = 'portraits'
        and (storage.foldername(name))[1] = 'shared'
        and (storage.foldername(name))[2] = (select auth.uid()::text)
      );
  end if;
  if not exists (
    select 1 from pg_policy
    where polrelid = 'storage.objects'::regclass and polname = 'wgui_delete_own_art'
  ) then
    create policy wgui_delete_own_art on storage.objects
      for delete to authenticated
      using (
        bucket_id in ('portraits', 'backgrounds')
        and (storage.foldername(name))[1] = (select auth.uid()::text)
      );
  end if;
end $$;

-- Portrait name and description live in storage.objects.metadata, which the
-- list API already returns. 240 characters is about three lines in a hover tip.
create or replace function public.set_portrait_note(object_name text, portrait_name text, description text)
returns void
language plpgsql
security invoker
as $$
declare
  note jsonb;
begin
  if object_name is null
     or object_name !~ '^[0-9a-f-]{36}/[^/]+$'
     or portrait_name is null
     or btrim(portrait_name) = '' then
    raise exception 'invalid portrait';
  end if;
  note := jsonb_strip_nulls(jsonb_build_object(
    'name', left(btrim(portrait_name), 80),
    'description', nullif(left(btrim(coalesce(description, '')), 240), '')
  ));
  update storage.objects
  set metadata = (coalesce(metadata, '{}'::jsonb) - 'name' - 'description') || note
  where bucket_id = 'portraits'
    and name in (object_name, 'shared/' || object_name);
end;
$$;

revoke all on function public.set_portrait_note(text, text, text) from public;
grant execute on function public.set_portrait_note(text, text, text) to authenticated;
