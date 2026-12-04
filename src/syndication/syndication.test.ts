import { describe, expect, it } from 'vitest';
import { assertParent, FOLDER_PUBLISH_SNAPSHOT, publicSnapshot, publishNode, unpublishNode, updateSnapshot, type SyndicatedNode } from './nodes';

type Draft = { label: string };

function node(partial: Partial<SyndicatedNode<Draft>> & Pick<SyndicatedNode<Draft>, 'id' | 'kind'>): SyndicatedNode<Draft> {
  return {
    user_id: 'user',
    content_kind: 'shop',
    name: 'Counter',
    parent_id: null,
    draft: partial.kind === 'folder' ? null : { label: 'draft' },
    published: false,
    public_token: null,
    snapshot: null,
    published_at: null,
    ...partial,
  };
}

describe('syndication folders', () => {
  const folder = node({ id: 'folder', kind: 'folder', name: 'Town' });

  it('allows a shop at the root or in one root folder', () => {
    expect(() => assertParent([folder], { kind: 'entry', parent_id: null, content_kind: 'shop' })).not.toThrow();
    expect(() => assertParent([folder], { kind: 'entry', parent_id: 'folder', content_kind: 'shop' })).not.toThrow();
  });

  it('rejects a nested folder and a shop under a shop', () => {
    const shop = node({ id: 'shop', kind: 'entry' });
    expect(() => assertParent([folder], { kind: 'folder', parent_id: 'folder', content_kind: 'shop' })).toThrow(/root/);
    expect(() => assertParent([shop], { kind: 'entry', parent_id: 'shop', content_kind: 'shop' })).toThrow(/root folder/);
  });
});

describe('syndication snapshot', () => {
  it('publishes the draft and keeps the token across unpublish and update', () => {
    const saved = node({ id: 'shop', kind: 'entry', draft: { label: 'first' } });
    const published = publishNode(saved, '2026-10-09T00:00:00.000Z');
    expect(published.snapshot).toEqual({ label: 'first' });
    expect(published.public_token).toBeTruthy();
    expect(publicSnapshot(published)?.snapshot).toEqual({ label: 'first' });

    const hidden = unpublishNode({ ...published, draft: { label: 'second' } });
    expect(publicSnapshot(hidden)).toBeNull();
    expect(hidden.public_token).toBe(published.public_token);

    const updated = updateSnapshot({ ...hidden, published: true }, '2026-10-09T01:00:00.000Z');
    expect(updated.public_token).toBe(published.public_token);
    expect(updated.snapshot).toEqual({ label: 'second' });
    const withUnsavedDraft: SyndicatedNode<Draft> = { ...updated, draft: { label: 'unsaved' } };
    expect(publicSnapshot(withUnsavedDraft)?.snapshot).toEqual({ label: 'second' });
  });
});

describe('folder publish', () => {
  it('publishes only the folder row and leaves a child shop object unchanged', () => {
    const folder = node({ id: 'kerse', kind: 'folder', name: 'Kerse' });
    const child = node({
      id: 'shop',
      kind: 'entry',
      name: 'A Shop',
      parent_id: 'kerse',
      draft: { label: 'draft' },
      published: true,
      public_token: 'tok',
      snapshot: { label: 'snap' },
      published_at: '2026-10-09T00:00:00.000Z',
    });
    const childBefore = structuredClone(child);

    const published = publishNode(folder, '2026-12-03T17:00:00.000Z');
    expect(published).toMatchObject({
      id: 'kerse',
      kind: 'folder',
      name: 'Kerse',
      parent_id: null,
      draft: null,
      published: true,
      published_at: '2026-12-03T17:00:00.000Z',
    });
    expect(published.public_token).toBeTruthy();
    expect(published.snapshot).toEqual(FOLDER_PUBLISH_SNAPSHOT);
    expect(child).toEqual(childBefore);

    const again = publishNode({ ...published, name: 'Kerse' }, '2026-12-03T18:00:00.000Z');
    expect(again.public_token).toBe(published.public_token);
    expect(again.snapshot).toEqual(FOLDER_PUBLISH_SNAPSHOT);

    const hidden = unpublishNode(published);
    expect(hidden.published).toBe(false);
    expect(hidden.public_token).toBe(published.public_token);
    expect(hidden.snapshot).toEqual(FOLDER_PUBLISH_SNAPSHOT);
    expect(hidden.name).toBe('Kerse');
    expect(hidden.parent_id).toBeNull();
    expect(hidden.draft).toBeNull();
    expect(child).toEqual(childBefore);
    expect(publicSnapshot(hidden)).toBeNull();
  });
});
