import { User } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AdminCharacterSummary } from './admin-api';

/** Visual copy of the Phase 1 character roster row (compact), linking to the admin read-only view. */
export function AdminCharacterRow({ character, nested = false, showArt = false }: { character: AdminCharacterSummary; nested?: boolean; showArt?: boolean }) {
  const identity = [character.ancestry, character.background, [character.class, character.class_2].filter(Boolean).join(' / ')]
    .filter(Boolean)
    .join(' · ');
  const sheetArt = showArt ? character.background_image_url?.trim() : '';
  const portrait = showArt ? character.image_url?.trim() : '';
  return (
    <Link
      to={`/phase1/admin/view/${character.id}`}
      data-testid='admin-character-card'
      className={`p1-char-row grid w-full items-center gap-4 px-2 py-1 text-left hover:bg-p1-hover ${showArt ? 'grid-cols-[auto_1fr_auto]' : 'grid-cols-[1fr_auto]'} ${nested ? 'pl-16' : 'pl-8'}${sheetArt ? ' p1-char-row-has-art' : ''}`}
    >
      {sheetArt && (
        <div className='p1-char-row-art' aria-hidden>
          <img src={sheetArt} alt='' loading='lazy' decoding='async' />
          <div className='p1-char-row-art-veil' />
        </div>
      )}
      {showArt && (portrait ? (
        <span className='h-14 w-14 shrink-0 overflow-hidden border border-p1-border bg-p1-inset'>
          <img src={portrait} alt='' className='h-full w-full object-cover' />
        </span>
      ) : (
        <span className='grid h-14 w-14 shrink-0 place-items-center border border-p1-border bg-p1-inset text-p1-faint'>
          <User size={22} />
        </span>
      ))}
      <span className='min-w-0'>
        <span className='block truncate text-base font-semibold'>{character.name}</span>
        <span className='block truncate text-sm text-p1-muted'>
          Level {character.level}
          {identity ? ` · ${identity}` : ''}
        </span>
      </span>
      <span className='text-xs text-p1-faint'>#{character.id}</span>
    </Link>
  );
}
