import { useAuthSession } from '@auth/useAuthSession';
import { uploadImageStrict } from '@upload/image-upload';
import { getAllPortraitImages } from '@utils/portrait-images';
import { supabase } from '../../supabase-client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Phase1PickerModal } from './phase1-picker-modal';
import {
  bucketPortraitTile,
  portraitNote,
  PORTRAIT_DESCRIPTION_MAX,
  forgetAddedPortraitName,
  isOwnPortraitUrl,
  ownPortraitPath,
  readAddedPortraitNames,
  writeAddedPortraitName,
  sortPortraitTiles,
  type DateSort,
  type NameSort,
  type PortraitTile,
} from './phase1-portrait-library';

const PASTE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const PORTRAIT_SIZE = 512;
const SHARED_PREVIEW_SIZE = 96;

async function squarePortrait(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = PORTRAIT_SIZE;
  canvas.height = PORTRAIT_SIZE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not prepare that image.');
  const scale = Math.max(PORTRAIT_SIZE / bitmap.width, PORTRAIT_SIZE / bitmap.height);
  const width = bitmap.width * scale;
  const height = bitmap.height * scale;
  context.drawImage(bitmap, (PORTRAIT_SIZE - width) / 2, (PORTRAIT_SIZE - height) / 2, width, height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  if (!blob) throw new Error('Could not prepare that image.');
  return new File([blob], 'portrait.jpg', { type: 'image/jpeg' });
}

async function sharedPreview(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Could not read that portrait.');
  const bitmap = await createImageBitmap(await response.blob());
  const canvas = document.createElement('canvas');
  canvas.width = SHARED_PREVIEW_SIZE;
  canvas.height = SHARED_PREVIEW_SIZE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not prepare that preview.');
  const scale = Math.max(SHARED_PREVIEW_SIZE / bitmap.width, SHARED_PREVIEW_SIZE / bitmap.height);
  const width = bitmap.width * scale;
  const height = bitmap.height * scale;
  context.drawImage(bitmap, (SHARED_PREVIEW_SIZE - width) / 2, (SHARED_PREVIEW_SIZE - height) / 2, width, height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.8));
  if (!blob) throw new Error('Could not prepare that preview.');
  return blob;
}

function portraitFile(blob: Blob, type: string): File | null {
  if (!PASTE_TYPES.includes(type)) return null;
  const extension = type === 'image/jpeg' ? 'jpg' : type.split('/')[1];
  return new File([blob], `portrait.${extension}`, { type });
}

function fileFromPaste(data: DataTransfer | null): File | null {
  if (!data) return null;
  for (const entry of data.items) {
    if (!entry.type.startsWith('image/')) continue;
    const file = entry.getAsFile();
    const accepted = file ? portraitFile(file, file.type || entry.type) : null;
    if (accepted) return accepted;
  }
  const named = Array.from(data.files).find((entry) => PASTE_TYPES.includes(entry.type));
  return named ? portraitFile(named, named.type) : null;
}

async function fileFromClipboard(): Promise<File | null> {
  if (!navigator.clipboard?.read) return null;
  const items = await navigator.clipboard.read();
  for (const item of items) {
    const type = PASTE_TYPES.find((candidate) => item.types.includes(candidate));
    if (!type) continue;
    return portraitFile(await item.getType(type), type);
  }
  return null;
}

export function Phase1PortraitModal({
  currentUrl,
  onSelect,
  onClose,
  overlayClass,
}: {
  currentUrl?: string;
  onSelect: (url: string | undefined) => void;
  onClose: () => void;
  overlayClass?: string;
}) {
  const session = useAuthSession();
  const userId = session?.user.id;
  const shipped = useMemo<PortraitTile[]>(
    () => getAllPortraitImages().map((portrait) => ({ ...portrait, origin: 'shipped' })),
    [],
  );
  const [bucket, setBucket] = useState<PortraitTile[]>([]);
  const [sharedTiles, setSharedTiles] = useState<PortraitTile[]>([]);
  const [sharedPaths, setSharedPaths] = useState<Set<string>>(new Set());
  const [bucketToken, setBucketToken] = useState(0);
  const [dateSort, setDateSort] = useState<DateSort>('default');
  const [nameSort, setNameSort] = useState<NameSort>('default');
  const [galleryTab, setGalleryTab] = useState<'original' | 'added' | 'shared'>('original');
  const [customUrl, setCustomUrl] = useState(currentUrl && !shipped.some((item) => item.url === currentUrl) ? currentUrl : '');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [tileMenu, setTileMenu] = useState<{ x: number; y: number; url: string; name: string; description: string } | null>(null);
  const [viewing, setViewing] = useState<{ url: string; name: string; description: string } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [pastePreview, setPastePreview] = useState<string | null>(null);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [pasteBusy, setPasteBusy] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const pasteBox = useRef<HTMLDivElement>(null);
  const galleryBox = useRef<HTMLDivElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!userId) {
      setBucket([]);
      return;
    }
    let cancel = false;
    void (async () => {
      const listed = await supabase.storage.from('portraits').list(userId, { limit: 1000 });
      if (cancel) return;
      if (listed.error) {
        setActionError(listed.error.message);
        setBucket([]);
        return;
      }
      const names = readAddedPortraitNames();
      const tiles = (listed.data ?? []).flatMap((file) => {
        const objectPath = `${userId}/${file.name}`;
        const publicUrl = supabase.storage.from('portraits').getPublicUrl(objectPath).data.publicUrl;
        const tile = bucketPortraitTile(file, publicUrl);
        if (!tile) return [];
        const note = portraitNote((file as { metadata?: unknown }).metadata);
        if (note.name) tile.name = note.name;
        if (note.description) tile.description = note.description;
        const saved = names[objectPath];
        if (saved) tile.name = saved;
        return [tile];
      });
      setBucket(tiles);
    })();
    return () => {
      cancel = true;
    };
  }, [userId, bucketToken]);

  useEffect(() => {
    let cancel = false;
    void (async () => {
      const top = await supabase.storage.from('portraits').list('shared', { limit: 1000 });
      if (cancel) return;
      if (top.error) {
        setSharedTiles([]);
        setSharedPaths(new Set());
        return;
      }
      const names = readAddedPortraitNames();
      const folders = (top.data ?? []).filter((entry) => entry.id == null && entry.name && !entry.name.startsWith('.'));
      const collected: PortraitTile[] = [];
      const paths = new Set<string>();
      for (const folder of folders) {
        const listed = await supabase.storage.from('portraits').list(`shared/${folder.name}`, { limit: 1000 });
        if (cancel || listed.error) continue;
        const ownFolder = Boolean(userId && folder.name === userId);
        for (const file of listed.data ?? []) {
          if (!file.id || file.name.startsWith('.')) continue;
          const original = `${folder.name}/${file.name}`;
          paths.add(original);
          if (ownFolder) continue;
          const fullUrl = supabase.storage.from('portraits').getPublicUrl(original).data.publicUrl;
          const previewUrl = supabase.storage.from('portraits').getPublicUrl(`shared/${original}`).data.publicUrl;
          const tile = bucketPortraitTile(file, fullUrl);
          if (!tile) continue;
          tile.previewUrl = previewUrl;
          const note = portraitNote((file as { metadata?: unknown }).metadata);
          if (note.name) tile.name = note.name;
          if (note.description) tile.description = note.description;
          const saved = names[original];
          if (saved) tile.name = saved;
          collected.push(tile);
        }
      }
      if (cancel) return;
      setSharedTiles(collected);
      setSharedPaths(paths);
    })();
    return () => {
      cancel = true;
    };
  }, [bucketToken, userId]);

  const portraits = useMemo(
    () => sortPortraitTiles(galleryTab === 'added' ? bucket : galleryTab === 'shared' ? sharedTiles : shipped, dateSort, nameSort),
    [shipped, bucket, sharedTiles, dateSort, nameSort, galleryTab],
  );
  const canDelete = isOwnPortraitUrl(currentUrl ?? '', userId);

  useEffect(() => {
    if (!pasteOpen) return;
    pasteBox.current?.focus();
  }, [pasteOpen]);

  useEffect(() => {
    if (!galleryOpen) return;
    galleryBox.current?.focus();
  }, [galleryOpen]);

  useEffect(() => {
    if (!viewing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setViewing(null);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [viewing]);

  useEffect(() => {
    if (!tileMenu) return;
    const close = () => setTileMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [tileMenu]);

  useEffect(() => {
    return () => {
      if (pastePreview) URL.revokeObjectURL(pastePreview);
    };
  }, [pastePreview]);

  async function storePastedPortrait(file: File) {
    if (file.size > 2_000_000) {
      setPasteError('Image must be about 2 MB or smaller.');
      return;
    }
    setPasteError(null);
    setPasteBusy(true);
    setPastePreview((current) => {
      if (current) URL.revokeObjectURL(current);
      return URL.createObjectURL(file);
    });
    try {
      const url = await uploadImageStrict(file, 'portraits');
      onSelect(url);
      onClose();
    } catch (cause) {
      setPasteError(cause instanceof Error ? cause.message : 'Could not store that image.');
    } finally {
      setPasteBusy(false);
    }
  }

  async function uploadToGallery(file: File) {
    if (!userId) {
      setActionError('Sign in to add a portrait to your gallery.');
      return;
    }
    if (!PASTE_TYPES.includes(file.type)) {
      setActionError('Use a PNG, JPEG, or WebP image.');
      return;
    }
    setActionError(null);
    setUploadBusy(true);
    try {
      const square = await squarePortrait(file);
      await uploadImageStrict(square, 'portraits');
      setGalleryOpen(false);
      setGalleryTab('added');
      setBucketToken((current) => current + 1);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not store that image.');
    } finally {
      setUploadBusy(false);
    }
  }

  async function deleteOwnPortrait(url = currentUrl) {
    if (!userId || !url) return;
    const objectPath = ownPortraitPath(url, userId);
    if (!objectPath) return;
    const label = bucket.find((tile) => tile.url === url)?.name || 'this portrait';
    if (!window.confirm(`Delete ${label} from your gallery?`)) return;
    setActionError(null);
    setUploadBusy(true);
    try {
      const removed = await supabase.storage.from('portraits').remove([objectPath]);
      if (removed.error) throw new Error(removed.error.message);
      setBucket((current) => current.filter((tile) => tile.url !== url));
      forgetAddedPortraitName(objectPath);
      await supabase.storage.from('portraits').remove([`shared/${objectPath}`]);
      setBucketToken((current) => current + 1);
      if (url === currentUrl) onSelect(undefined);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not delete that portrait.');
    } finally {
      setUploadBusy(false);
    }
  }

  async function setShared(url: string, share: boolean) {
    if (!userId) return;
    const objectPath = ownPortraitPath(url, userId);
    if (!objectPath) return;
    setActionError(null);
    setUploadBusy(true);
    try {
      if (share) {
        const preview = await sharedPreview(url);
        const stored = await supabase.storage.from('portraits').upload(`shared/${objectPath}`, preview, {
          contentType: 'image/webp',
          upsert: true,
        });
        if (stored.error) throw new Error(stored.error.message);
      } else {
        const removed = await supabase.storage.from('portraits').remove([`shared/${objectPath}`]);
        if (removed.error) throw new Error(removed.error.message);
      }
      setBucketToken((current) => current + 1);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Could not update sharing.');
    } finally {
      setUploadBusy(false);
    }
  }

  async function openPasteBox() {
    setPasteOpen(true);
    setPasteError(null);
    try {
      const file = await fileFromClipboard();
      if (file) {
        await storePastedPortrait(file);
        return;
      }
    } catch {
      // The browser withheld clipboard images. The square box still accepts a paste.
    }
    pasteBox.current?.focus();
  }

  return (
    <>
    <Phase1PickerModal
      title='Select Portrait'
      titleId='select-portrait-title'
      searchPlaceholder='Search portraits'
      items={portraits}
      getName={(item) => item.name ?? 'Portrait'}
      getKey={(item) => item.url}
      matchesSearch={(item, needle) =>
        item.name?.toLowerCase().includes(needle) || (item.source ?? '').toLowerCase().includes(needle)
      }
      empty={galleryTab === 'added' ? 'No portraits in your gallery yet.' : galleryTab === 'shared' ? 'No shared portraits yet.' : 'No matching portraits.'}
      tabs={
        <div className='flex gap-1 border-b border-p1-border px-3 py-2' role='tablist' aria-label='Portrait source'>
          {(
            [
              ['original', 'Original'],
              ['added', 'Added'],
              ['shared', 'Shared'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type='button'
              role='tab'
              aria-selected={galleryTab === id}
              className={`px-2 py-1 text-[11px] font-semibold ${galleryTab === id ? 'bg-p1-accent text-p1-accent-ink' : 'text-p1-muted hover:bg-p1-hover hover:text-p1-text'}`}
              onClick={() => setGalleryTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      }
      onClose={onClose}
      maxWidthClass='max-w-3xl'
      {...(overlayClass ? { overlayClass } : {})}
      batchSize={24}
      listClassName='grid grid-cols-3 gap-2 p-3 sm:grid-cols-4 md:grid-cols-5'
      headerAction={
        <div className='flex shrink-0 gap-2'>
          <input
            ref={uploadInput}
            type='file'
            accept='image/png,image/jpeg,image/webp'
            className='hidden'
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void uploadToGallery(file);
            }}
          />
          <button
            type='button'
            className='toolbar-button shrink-0'
            disabled={uploadBusy || !userId}
            onClick={() => {
              setActionError(null);
              setGalleryOpen(true);
            }}
          >
            Upload to portrait gallery
          </button>
          <button
            type='button'
            className='toolbar-button shrink-0'
            disabled={uploadBusy || !canDelete}
            title={canDelete ? 'Delete this portrait from your gallery' : 'Only a portrait in your gallery can be deleted'}
            onClick={() => void deleteOwnPortrait()}
          >
            Delete
          </button>
        </div>
      }
      toolbar={
        <div className='mt-2 flex flex-wrap justify-center gap-2'>
          <label className='flex items-center gap-1 text-[11px] text-p1-muted'>
            Date
            <select
              aria-label='Sort by date'
              value={dateSort}
              onChange={(event) => setDateSort(event.target.value as DateSort)}
              className='h-7 border border-p1-border bg-p1-inset px-1 text-xs'
            >
              <option value='newest'>Newest to oldest</option>
              <option value='oldest'>Oldest to newest</option>
              <option value='default'>Default</option>
            </select>
          </label>
          <label className='flex items-center gap-1 text-[11px] text-p1-muted'>
            Alphabetical
            <select
              aria-label='Sort alphabetically'
              value={nameSort}
              onChange={(event) => setNameSort(event.target.value as NameSort)}
              className='h-7 border border-p1-border bg-p1-inset px-1 text-xs'
            >
              <option value='az'>A through Z</option>
              <option value='neither'>Neither</option>
              <option value='default'>Default</option>
            </select>
          </label>
        </div>
      }
      footer={
        <div className='border-t border-p1-border'>
          {actionError && <p className='px-3 pt-3 text-xs text-red-400'>{actionError}</p>}
          {galleryOpen && (
            <div className='flex flex-col items-center gap-2 px-3 pt-3'>
              <div
                ref={galleryBox}
                tabIndex={0}
                role='textbox'
                aria-label='Paste a portrait for the gallery'
                className='flex aspect-square w-40 items-center justify-center overflow-hidden border border-dashed border-p1-border bg-p1-inset text-center text-[11px] text-p1-faint outline-none focus:border-p1-accent/60'
                onPaste={(event) => {
                  const file = fileFromPaste(event.clipboardData);
                  if (!file) {
                    setActionError('Paste a PNG, JPEG, or WebP image.');
                    return;
                  }
                  event.preventDefault();
                  void uploadToGallery(file);
                }}
              >
                {uploadBusy ? 'Saving…' : 'Paste an image here'}
              </div>
              <button
                type='button'
                className='toolbar-button'
                disabled={uploadBusy}
                onClick={() => uploadInput.current?.click()}
              >
                Choose file
              </button>
            </div>
          )}
          {pasteOpen && (
            <div className='flex flex-col items-center gap-2 px-3 pt-3'>
              <div
                ref={pasteBox}
                tabIndex={0}
                role='textbox'
                aria-label='Paste portrait'
                className='flex aspect-square w-40 items-center justify-center overflow-hidden border border-dashed border-p1-border bg-p1-inset text-center text-[11px] text-p1-faint outline-none focus:border-p1-accent/60'
                onPaste={(event) => {
                  const file = fileFromPaste(event.clipboardData);
                  if (!file) {
                    setPasteError('Paste a PNG, JPEG, or WebP image.');
                    return;
                  }
                  event.preventDefault();
                  void storePastedPortrait(file);
                }}
              >
                {pastePreview ? (
                  <img src={pastePreview} alt='' className='h-full w-full object-cover' />
                ) : pasteBusy ? (
                  'Saving…'
                ) : (
                  'Paste an image here'
                )}
              </div>
              {pasteError && <p className='text-xs text-red-400'>{pasteError}</p>}
            </div>
          )}
          <form
            className='flex flex-wrap gap-2 p-3'
            onSubmit={(event) => {
              event.preventDefault();
              const url = customUrl.trim();
              onSelect(url || undefined);
              onClose();
            }}
          >
            <input
              value={customUrl}
              onChange={(event) => setCustomUrl(event.target.value)}
              placeholder='Or paste a portrait image URL'
              className='h-9 min-w-0 flex-1 border border-p1-border bg-p1-inset px-3 text-sm outline-none placeholder:text-p1-faint focus:border-p1-accent/60'
            />
            <button
              type='button'
              className='toolbar-button shrink-0'
              disabled={pasteBusy}
              onClick={() => void openPasteBox()}
            >
              Paste from clipboard
            </button>
            <button type='submit' className='toolbar-button shrink-0' disabled={pasteBusy}>
              Use URL
            </button>
          </form>
        </div>
      }
      renderItem={(option) => {
        const selected = option.url === currentUrl;
        const shared =
          galleryTab === 'added' && Boolean(userId && sharedPaths.has(ownPortraitPath(option.url, userId) ?? ''));
        return (
          <button
            type='button'
            title={option.description ?? ''}
            className={`flex w-full flex-col overflow-hidden border text-left hover:border-p1-accent/60 ${
              selected ? 'border-p1-accent bg-p1-hover' : 'border-p1-border bg-p1-inset'
            }`}
            onClick={() => {
              onSelect(selected ? undefined : option.url);
              onClose();
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setRenaming(false);
              setTileMenu({
                x: event.clientX,
                y: event.clientY,
                url: option.url,
                name: option.name ?? '',
                description: option.description ?? '',
              });
            }}
          >
            <span className='relative block'>
              <img
                src={option.previewUrl ?? option.url}
                alt=''
                loading='lazy'
                decoding='async'
                className={`aspect-square w-full object-cover ${shared ? 'ring-2 ring-inset ring-amber-100/90' : ''}`}
              />
              {shared && (
                <span className='pointer-events-none absolute right-1 top-0.5 text-sm leading-none text-amber-100 drop-shadow' aria-hidden>
                  ★
                </span>
              )}
            </span>
            <span className='truncate px-1.5 py-1 text-[11px] text-p1-muted'>{option.name}</span>
        </button>
      );
      }}
    />
      {tileMenu && (
        <div
          className='fixed z-[120] min-w-28 border border-p1-border bg-p1-surface py-1 shadow-lg'
          style={{ left: tileMenu.x, top: tileMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type='button'
            className='block w-full px-3 py-1.5 text-left text-xs text-p1-text hover:bg-p1-hover'
            onClick={() => {
              setViewing({ url: tileMenu.url, name: tileMenu.name, description: tileMenu.description });
              setTileMenu(null);
              setRenaming(false);
            }}
          >
            View
          </button>
          {galleryTab === 'added' && renaming ? (
            <form
              className='px-2 py-1'
              onSubmit={async (event) => {
                event.preventDefault();
                if (!userId) return;
                const path = ownPortraitPath(tileMenu.url, userId);
                const field = event.currentTarget.elements.namedItem('portrait-name');
                const about = event.currentTarget.elements.namedItem('portrait-description');
                const next = field instanceof HTMLInputElement ? field.value : tileMenu.name;
                const description = about instanceof HTMLTextAreaElement ? about.value.trim().slice(0, PORTRAIT_DESCRIPTION_MAX) : tileMenu.description;
                const trimmed = next.trim();
                if (!trimmed || !path) {
                  setTileMenu(null);
                  setRenaming(false);
                  return;
                }
                writeAddedPortraitName(path, trimmed);
                const noted = await supabase.rpc('set_portrait_note', {
                  object_name: path,
                  portrait_name: trimmed,
                  description,
                });
                if (noted.error) {
                  setActionError(noted.error.message);
                  return;
                }
                const apply = (tile: PortraitTile) =>
                  tile.url === tileMenu.url || tile.url.endsWith(`/${path}`)
                    ? { ...tile, name: trimmed, description: description || undefined }
                    : tile;
                setBucket((current) => current.map(apply));
                setSharedTiles((current) => current.map(apply));
                setTileMenu(null);
                setRenaming(false);
              }}
            >
              <input
                name='portrait-name'
                defaultValue={tileMenu.name}
                autoFocus
                aria-label='Portrait name'
                className='h-7 w-56 border border-p1-border bg-p1-inset px-2 text-xs outline-none'
              />
              <textarea
                name='portrait-description'
                defaultValue={tileMenu.description}
                maxLength={PORTRAIT_DESCRIPTION_MAX}
                rows={3}
                aria-label='Portrait description'
                placeholder='Description'
                className='mt-1 w-56 resize-none border border-p1-border bg-p1-inset px-2 py-1 text-xs outline-none'
              />
            </form>
          ) : galleryTab === 'added' ? (
            <button
              type='button'
              className='block w-full px-3 py-1.5 text-left text-xs text-p1-text hover:bg-p1-hover'
              onClick={() => setRenaming(true)}
            >
              Rename
            </button>
          ) : null}
          {galleryTab === 'added' && !renaming && userId && ownPortraitPath(tileMenu.url, userId) && (
            <button
              type='button'
              className='block w-full px-3 py-1.5 text-left text-xs text-p1-text hover:bg-p1-hover'
              onClick={() => {
                const url = tileMenu.url;
                const path = ownPortraitPath(url, userId);
                const shared = path ? sharedPaths.has(path) : false;
                setTileMenu(null);
                void setShared(url, !shared);
              }}
            >
              {ownPortraitPath(tileMenu.url, userId) && sharedPaths.has(ownPortraitPath(tileMenu.url, userId) ?? '') ? 'Unshare' : 'Share'}
            </button>
          )}
          {galleryTab === 'added' && !renaming && userId && ownPortraitPath(tileMenu.url, userId) && (
            <button
              type='button'
              className='block w-full px-3 py-1.5 text-left text-xs text-p1-text hover:bg-p1-hover'
              onClick={() => {
                const url = tileMenu.url;
                setTileMenu(null);
                setRenaming(false);
                void deleteOwnPortrait(url);
              }}
            >
              Delete
            </button>
          )}
        </div>
      )}
      {viewing && (
        <div
          className='fixed inset-0 z-[200] flex items-center justify-center bg-black/70 p-6'
          onPointerDown={() => setViewing(null)}
        >
          <figure
            className='max-h-full max-w-3xl border border-p1-border bg-p1-surface p-3 shadow-lg'
            onPointerDown={(event) => event.stopPropagation()}
          >
            <img src={viewing.url} alt={viewing.name} className='max-h-[70vh] w-auto max-w-full object-contain' />
            <figcaption className='mt-2 text-sm text-p1-text'>
              <div className='font-medium'>{viewing.name}</div>
              {viewing.description && <p className='mt-1 text-xs text-p1-muted'>{viewing.description}</p>}
            </figcaption>
          </figure>
        </div>
      )}
    </>
  );
}
