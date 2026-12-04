import { supabase } from '../supabase-client';
import { assertParent, publishNode, unpublishNode, updateSnapshot, type SyndicatedKind, type SyndicatedNode } from './nodes';

const TABLE = 'syndicated_nodes';
const PUBLIC_VIEW = 'syndicated_public';
const PUBLIC_FOLDER_VIEW = 'syndicated_public_folder_entries';

type Row = SyndicatedNode<unknown>;

function fail(error: { message: string } | null): asserts error is null {
  if (error) throw new Error(error.message);
}

/** The catalog treats a stored session as signed-in. GoTrue may still reject that access token. */
async function currentUserId() {
  const stored = await supabase.auth.getSession();
  let session = stored.data.session;
  const expiresAt = (session?.expires_at ?? 0) * 1000;
  if (!session || expiresAt < Date.now() + 60_000) {
    const refreshed = await supabase.auth.refreshSession();
    session = refreshed.data.session ?? null;
  }
  let user = await supabase.auth.getUser();
  if (user.error || !user.data.user) {
    const refreshed = await supabase.auth.refreshSession();
    if (!refreshed.data.session) {
      await supabase.auth.signOut({ scope: 'local' });
      throw new Error('Sign in again to save.');
    }
    user = await supabase.auth.getUser();
  }
  if (user.error || !user.data.user) {
    await supabase.auth.signOut({ scope: 'local' });
    throw new Error('Sign in again to save.');
  }
  return user.data.user.id;
}

export async function listOwned(contentKind: string) {
  const { data, error } = await supabase
    .from(TABLE)
    .select('*')
    .eq('content_kind', contentKind)
    .order('name');
  fail(error);
  return (data ?? []) as Row[];
}

export async function insertNode<T>(input: {
  content_kind: string;
  kind: SyndicatedKind;
  name: string;
  parent_id: string | null;
  draft: T | null;
}) {
  const userId = await currentUserId();
  const existing = await listOwned(input.content_kind);
  assertParent(existing, input);
  const { data, error } = await supabase
    .from(TABLE)
    .insert({
      user_id: userId,
      content_kind: input.content_kind,
      kind: input.kind,
      name: input.name,
      parent_id: input.parent_id,
      draft: input.draft,
      published: false,
    })
    .select('*')
    .single();
  fail(error);
  return data as SyndicatedNode<T>;
}

export async function moveNode<T>(node: SyndicatedNode<T>, parentId: string | null) {
  const existing = await listOwned(node.content_kind);
  assertParent(existing, { kind: node.kind, parent_id: parentId, content_kind: node.content_kind });
  const { data, error } = await supabase
    .from(TABLE)
    .update({ parent_id: parentId })
    .eq('id', node.id)
    .select('*')
    .single();
  fail(error);
  return data as SyndicatedNode<T>;
}

async function writePublishState<T>(next: SyndicatedNode<T>) {
  // Updates only this node id. Child shops are not selected or written.
  const { data, error } = await supabase
    .from(TABLE)
    .update({
      published: next.published,
      public_token: next.public_token,
      snapshot: next.snapshot,
      published_at: next.published_at,
    })
    .eq('id', next.id)
    .select('*')
    .single();
  fail(error);
  return data as SyndicatedNode<T>;
}

export function publishOwned<T>(node: SyndicatedNode<T>) {
  return writePublishState(publishNode(node));
}

export function unpublishOwned<T>(node: SyndicatedNode<T>) {
  return writePublishState(unpublishNode(node));
}

export function updateOwnedSnapshot<T>(node: SyndicatedNode<T>) {
  return writePublishState(updateSnapshot(node));
}

export async function updateOwned<T>(node: SyndicatedNode<T>, patch: { name?: string; draft?: T }) {
  const body: Record<string, unknown> = {};
  if (patch.name !== undefined) body.name = patch.name;
  if (patch.draft !== undefined) body.draft = patch.draft;
  const { data, error } = await supabase.from(TABLE).update(body).eq('id', node.id).select('*').single();
  fail(error);
  return data as SyndicatedNode<T>;
}

export async function patchOwnedDraft<T>(node: SyndicatedNode<T>, patch: Partial<T>) {
  if (node.draft == null) throw new Error('Nothing to update.');
  const draft = { ...node.draft, ...patch };
  const snapshot = node.published && node.snapshot ? { ...node.snapshot, ...patch } : node.snapshot;
  const { data, error } = await supabase
    .from(TABLE)
    .update({ draft, snapshot })
    .eq('id', node.id)
    .select('*')
    .single();
  fail(error);
  return data as SyndicatedNode<T>;
}

export async function deleteOwned(id: string) {
  const { error } = await supabase.from(TABLE).delete().eq('id', id);
  fail(error);
}

export async function readPublic<T>(contentKind: string, token: string) {
  const { data, error } = await supabase
    .from(PUBLIC_VIEW)
    .select('name, snapshot, published_at, content_kind')
    .eq('content_kind', contentKind)
    .eq('public_token', token)
    .maybeSingle();
  fail(error);
  if (!data?.snapshot) return null;
  return {
    name: data.name as string,
    snapshot: data.snapshot as T,
    published_at: (data.published_at as string | null) ?? null,
  };
}

export type PublicFolderRow<T> = {
  id: string;
  name: string;
  public_token: string;
  snapshot: T | null;
  published_at: string | null;
  parent_id: string;
  folder_name: string;
};

/** Published entries in one root folder, for anyone. Unpublished entries are never in this view. */
export async function readPublicFolder<T>(contentKind: string, folderId: string) {
  const { data, error } = await supabase
    .from(PUBLIC_FOLDER_VIEW)
    .select('id, name, public_token, snapshot, published_at, parent_id, folder_name')
    .eq('content_kind', contentKind)
    .eq('parent_id', folderId);
  fail(error);
  return (data ?? []) as Array<PublicFolderRow<T>>;
}

/** Public token for a published entry id, so an old owner link can land on its public page. */
export async function readPublicTokenById(contentKind: string, id: string) {
  const { data, error } = await supabase
    .from(PUBLIC_VIEW)
    .select('public_token')
    .eq('content_kind', contentKind)
    .eq('id', id)
    .maybeSingle();
  fail(error);
  return (data?.public_token as string | null | undefined) ?? null;
}
