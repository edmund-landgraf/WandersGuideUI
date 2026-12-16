import type { Character } from '@schemas/content';
import {
  FAMILIAR_ABILITY_CHOICES,
  characterHasFamiliar,
  readFamiliarAbilities,
  toggleFamiliarAbility,
} from './phase1-familiar-abilities';

export function FamiliarAbilitiesPanel({
  character,
  canEdit,
  onChange,
}: {
  character: Character;
  canEdit: boolean;
  onChange: (abilities: string[]) => void;
}) {
  if (!characterHasFamiliar(character)) return null;
  const selected = readFamiliarAbilities(character);
  const groups = [
    ['Familiar', FAMILIAR_ABILITY_CHOICES.filter((row) => row.kind === 'familiar')],
    ['Master', FAMILIAR_ABILITY_CHOICES.filter((row) => row.kind === 'master')],
  ] as const;

  return (
    <section className='mb-4 border border-p1-border bg-p1-surface p-3'>
      <h3 className='text-sm font-semibold'>Familiar abilities</h3>
      <p className='mt-1 text-xs text-p1-muted'>
        Select the abilities prepared today, including the one your patron or familiar grants. A witch prepares two at 1st level. Nothing is chosen for you.
      </p>
      {groups.map(([label, rows]) => (
        <div key={label} className='mt-3'>
          <p className='text-xs font-semibold text-p1-faint'>{label}</p>
          <div className='mt-1 grid grid-cols-2 gap-1 md:grid-cols-3'>
            {rows.map((row) => {
              const on = selected.includes(row.name);
              return (
                <label key={row.name} className='flex items-center gap-2 text-sm text-p1-muted'>
                  <input
                    type='checkbox'
                    checked={on}
                    disabled={!canEdit}
                    onChange={() => onChange(toggleFamiliarAbility(selected, row.name))}
                  />
                  {row.name}
                </label>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}
