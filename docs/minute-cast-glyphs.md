# Minute cast glyphs

Spell rows draw the cast cost through `ActionSymbol` in `src/common/Actions.tsx`. Action costs become the existing diamond, reaction, and free SVGs. Anything else, including `1 minute` and `10 minutes`, falls through to a text label, which is why Read Aura, Alarm, and Disguise Magic start further right than the glyph rows.

## Glyphs

Add four SVGs next to the existing action glyphs in `src/common/Actions.tsx`, same height and stroke weight as the one-action diamond. Pathfinder only publishes clocks for 1 minute and 10 minutes. 1 hour and 1 day are the other two cast times that actually show up on spells and rituals, so they get the same clock with a short mark inside. That is the whole set. A glyph for every dropdown value (5 minutes, 30 minutes, 2 hours, 8 days, and so on) would be a pile of near-identical clocks for times that are homebrew-form leftovers, not list rows we need to align.

- **1 minute** — a small clock face. Accessible name and tooltip: `1 minute`.
- **10 minutes** — the same clock with `10`. Accessible name and tooltip: `10 minutes`.
- **1 hour** — the same clock with `1h`. Accessible name and tooltip: `1 hour`.
- **1 day** — the same clock with `1d`. Accessible name and tooltip: `1 day`.

In `ActionSymbol`, match those cast strings (trim, case-insensitive, including `1 min` / `10 min` / `1 hr`) and render the glyph instead of the text label.

Leave `proseCastTime` in `src/utils/actions.ts` unchanged so the spell dialog still prints the words (Cast: 1 minute, 1 hour, 1 day) under the title. The title itself will show the new glyph via the existing `ActionSymbol` call.

## Alignment

A glyph alone only lines the minute rows up with a single-action spell. Two- and three-action glyphs are wider, and a range such as Force Barrage (`ONE-TO-THREE-ACTIONS`, drawn today as diamond + "to" + three diamonds) is wider still, so those names sit furthest right.

On the list rows that show a cast cost — `SpellRow` in `src/pages/phase1/phase1-entity-panels.tsx` and the spellbook rows in `src/pages/phase1/phase1-spellbook.tsx` — wrap `ActionSymbol` in one fixed-width, left-aligned box. Size the box to the 1-to-3 range (the widest cast), with the range's gap tightened so the 1-to-3, 1-to-2, and 2-to-3 glyphs fit inside it. One-action, two-action, three-action, reaction, free, and the four time glyphs stay left-aligned in that same box and do not grow the column. Spell names then share one left edge. The dialog title keeps the glyph inline with the name; it is not a column.

## What stays words

The fixed column covers one, two, and three actions, reaction, free action, the variable ranges (1 to 2, 1 to 3, 2 to 3), and the four time glyphs (1 minute, 10 minutes, 1 hour, 1 day).

These cast values stay full prose and may widen that row. 5 minutes and 30 minutes are options on the homebrew cast dropdown; they are not part of Pathfinder's activity icons and are not worth their own glyphs. Same for the rest of the long tail:

- Action-to-rounds: `2 to 2 rounds`, `2 to 3 rounds`, `3 to 2 rounds`, `3 to 3 rounds` (glyph plus the words "rounds")
- Plain rounds: `2 rounds`, `3 rounds`
- Other times: `5 minutes`, `30 minutes`, `2 hours` through `24 hours`, `2 days` through `9 days`

The spell dialog Cast line keeps the full words either way.

## Check

Open the Spells tab and confirm 1-action, 2-action, 3-action, 1-to-3, reaction, 1-minute, 10-minute, 1-hour, and 1-day rows share one name column, and that a timed spell's dialog still shows the words on the Cast line.
