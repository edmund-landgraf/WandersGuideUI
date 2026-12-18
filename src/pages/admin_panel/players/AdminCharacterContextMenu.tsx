import { AlignLeft, Download, FileText, KeyRound, Pencil, Trash2, UserMinus, UserPlus } from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { getCachedPublicUser } from '@auth/user-manager';
import type { Campaign, Character } from '@schemas/content';
import exportToJSON, { downloadObjectAsJson } from '@export/export-to-json';
import exportToPDF from '@export/export-to-pdf';
import { characterExportFileStem } from '@export/json/json-v4';
import { ConfirmDialog } from '@pages/phase1/phase1-campaign-settings';
import { joinPhase1CharacterByKey, phase1Request } from '@pages/phase1/phase1-api';
import { AdminCharacterListRow, fetchAdminCharacter } from './admin-api';

export type AdminCharacterMenuState = { row: AdminCharacterListRow; x: number; y: number };

export function AdminCharacterContextMenu({
  menu,
  onClose,
  onOpenStatBlock,
}: {
  menu: AdminCharacterMenuState;
  onClose: () => void;
  onOpenStatBlock: (row: AdminCharacterListRow) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<'rename' | 'join-mine' | 'join-other' | 'delete' | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const row = menu.row;

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin-list-characters'] });

  async function run(label: string, work: () => Promise<void>) {
    setBusy(true);
    setStatus(label);
    try {
      await work();
      await refresh();
      setStatus(null);
      onClose();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  }

  async function loadCharacter(): Promise<Character> {
    const detail = await fetchAdminCharacter(row.id);
    return detail.character as Character;
  }

  const left = Math.min(menu.x, window.innerWidth - 220);
  const top = Math.min(menu.y, window.innerHeight - 360);

  return createPortal(
    <>
      {!dialog && (
        <>
          <div className='fixed inset-0 z-[109]' onPointerDown={onClose} />
          <div
            role='menu'
            className='fixed z-[110] min-w-52 border border-p1-border bg-p1-surface py-1 shadow-2xl'
            style={{ left, top }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <MenuItem icon={<AlignLeft size={14} />} label='Open Stat Block' onPick={() => { onOpenStatBlock(row); onClose(); }} />
            <MenuItem icon={<FileText size={14} />} label='Open character sheet' onPick={() => { onClose(); navigate(`/sheet/${row.id}`); }} />
            <MenuItem icon={<Pencil size={14} />} label='Rename' onPick={() => setDialog('rename')} />
            <MenuItem icon={<UserPlus size={14} />} label='Join my campaign' onPick={() => {
              setDialog('join-mine');
              const userId = getCachedPublicUser()?.user_id;
              if (!userId) return;
              void phase1Request<Campaign | Campaign[]>('find-campaign', { user_id: userId }).then((result) => {
                setCampaigns(Array.isArray(result) ? result : result ? [result] : []);
              }).catch((error) => setStatus(error instanceof Error ? error.message : 'Could not load campaigns.'));
            }} />
            <MenuItem icon={<KeyRound size={14} />} label="Join other's campaign" onPick={() => setDialog('join-other')} />
            {(row.campaign_id != null || row.campaign_name) && (
              <MenuItem icon={<UserMinus size={14} />} label='Unassign' onPick={() => {
                void run('Unassigning…', async () => {
                  await phase1Request('update-character', { id: row.id, campaign_id: null });
                });
              }} />
            )}
            <MenuItem icon={<Download size={14} />} label='Export to JSON' onPick={() => {
              void run(`Exporting “${row.name}” to JSON…`, async () => {
                const character = await loadCharacter();
                try {
                  await exportToJSON(character);
                } catch {
                  downloadObjectAsJson({ version: 4, character }, characterExportFileStem(character.name));
                }
              });
            }} />
            <MenuItem icon={<Download size={14} />} label='Export to PDF' onPick={() => {
              void run(`Exporting “${row.name}” to PDF…`, async () => {
                await exportToPDF(await loadCharacter());
              });
            }} />
            <MenuItem danger icon={<Trash2 size={14} />} label='Delete' onPick={() => setDialog('delete')} />
          </div>
        </>
      )}
      {dialog === 'rename' && (
        <NameDialog
          title='Rename character'
          initial={row.name}
          confirmLabel='Rename'
          onCancel={onClose}
          onConfirm={(name) => {
            void run('Renaming…', async () => {
              await phase1Request('update-character', { id: row.id, name });
            });
          }}
        />
      )}
      {dialog === 'join-other' && (
        <NameDialog
          title="Join other's campaign"
          initial=''
          confirmLabel='OK'
          placeholder='Join key'
          onCancel={onClose}
          onConfirm={(key) => {
            void run('Joining campaign…', async () => {
              await joinPhase1CharacterByKey(row.id, key);
            });
          }}
        />
      )}
      {dialog === 'join-mine' && (
        <div className='fixed inset-0 z-[120] grid place-items-center bg-black/75 p-5' role='presentation' onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
          <section role='dialog' aria-modal='true' className='w-full max-w-sm border border-p1-border bg-p1-surface p-5 shadow-2xl'>
            <h2 className='text-lg font-semibold'>Join my campaign</h2>
            <p className='mt-2 text-sm text-p1-muted'>Add {row.name} to one of your campaigns.</p>
            <div className='mt-3 max-h-64 divide-y divide-p1-border overflow-auto border border-p1-border'>
              {campaigns.length === 0 ? (
                <p className='px-3 py-2 text-sm text-p1-muted'>No campaigns found.</p>
              ) : campaigns.map((campaign) => (
                <button
                  key={campaign.id}
                  type='button'
                  className='block w-full px-3 py-2 text-left text-sm hover:bg-p1-hover'
                  disabled={busy}
                  onClick={() => {
                    void run('Assigning…', async () => {
                      await phase1Request('update-character', { id: row.id, campaign_id: campaign.id });
                    });
                  }}
                >
                  {campaign.name}
                </button>
              ))}
            </div>
            <div className='mt-5 flex justify-end'>
              <button type='button' className='toolbar-button' onClick={onClose}>Cancel</button>
            </div>
          </section>
        </div>
      )}
      {dialog === 'delete' && (
        <ConfirmDialog
          title='Delete character'
          message={`Are you sure you want to delete "${row.name}"? They'll be gone for a very, very long time.`}
          confirmLabel={busy ? 'Deleting…' : 'Delete'}
          onCancel={onClose}
          onConfirm={() => {
            void run('Deleting…', async () => {
              await phase1Request('delete-content', { id: row.id, type: 'character' });
            });
          }}
        />
      )}
      {status && (
        <p className='fixed bottom-4 right-4 z-[130] border border-p1-border bg-p1-surface px-3 py-2 text-sm text-p1-text shadow-2xl'>{status}</p>
      )}
    </>,
    document.body,
  );
}

function MenuItem({ icon, label, onPick, danger }: { icon: React.ReactNode; label: string; onPick: () => void; danger?: boolean }) {
  return (
    <button
      type='button'
      role='menuitem'
      className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-p1-hover${danger ? ' text-p1-danger-soft' : ' text-p1-text'}`}
      onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); onPick(); }}
    >
      {icon} {label}
    </button>
  );
}

function NameDialog({
  title,
  initial,
  confirmLabel,
  placeholder,
  onCancel,
  onConfirm,
}: {
  title: string;
  initial: string;
  confirmLabel: string;
  placeholder?: string;
  onCancel: () => void;
  onConfirm: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const trimmed = value.trim();
  function submit(event: FormEvent) {
    event.preventDefault();
    if (trimmed) onConfirm(trimmed);
  }
  return createPortal(
    <div className='fixed inset-0 z-[120] grid place-items-center bg-black/75 p-5' role='presentation' onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <form role='dialog' aria-modal='true' className='w-full max-w-sm border border-p1-border bg-p1-surface p-5 shadow-2xl' onSubmit={submit}>
        <h2 className='text-lg font-semibold'>{title}</h2>
        <input
          className='settings-input mt-3 w-full'
          value={value}
          placeholder={placeholder}
          autoFocus
          onChange={(event) => setValue(event.target.value)}
        />
        <div className='mt-5 flex justify-end gap-2'>
          <button type='button' className='toolbar-button' onClick={onCancel}>Cancel</button>
          <button type='submit' className='toolbar-button' disabled={!trimmed}>{confirmLabel}</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}