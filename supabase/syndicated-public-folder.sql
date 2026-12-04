-- Public folder directory for syndicated content (shops). Apply once in the Supabase SQL editor,
-- after syndicated-nodes.sql. This is purely additive:
--   * creates one new read-only view, public.syndicated_public_folder_entries
--   * grants select on that view to anon, authenticated
-- It does NOT alter public.syndicated_nodes, its RLS policy, public.syndicated_public, or any row.
--
-- The view lists published entries only (published = true, public_token and snapshot present),
-- with their parent folder id and folder name, so /shops/folder/{id} can show a folder's published
-- shops to anyone. Folder rows are never returned on their own, and unpublished entries never appear.
-- The columns are a subset of what syndicated_public already exposes for the same rows, plus
-- parent_id and the parent folder's name.

create or replace view public.syndicated_public_folder_entries as
  select
    e.id,
    e.content_kind,
    e.name,
    e.public_token,
    e.snapshot,
    e.published_at,
    e.parent_id,
    f.name as folder_name
  from public.syndicated_nodes e
  join public.syndicated_nodes f
    on f.id = e.parent_id
   and f.kind = 'folder'
   and f.content_kind = e.content_kind
  where e.kind = 'entry'
    and e.published = true
    and e.public_token is not null
    and e.snapshot is not null;

grant select on public.syndicated_public_folder_entries to anon, authenticated;
