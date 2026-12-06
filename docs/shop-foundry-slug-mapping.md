# Shop lines use the exported Foundry lookup

**Status: implemented.** The browser loads `public/data/shop-foundry-lookup.json`. It does not connect to Postgres, and it does not invent a compendium slug from the display name.

## Why a name-derived slug failed

A shop send to Foundry (`amba:wgui-shop:koll`, 2026-11-23) created Vine of Roses and rejected two lines when every slug came from `foundryItemSlug(item.name)` and every pack was `pf2e.equipment-srd`:

- `Plate of Yled (Graveknight Plate)` became `plate-of-yled-graveknight-plate`. The compendium item is `plate-of-yled`.
- `Energized Shield` became `energized-shield`. Foundry has `energized-shield-lesser`, `energized-shield-moderate`, `energized-shield-greater`, and `energized-shield-major`.

`foundryItemSlug` remains in `src/pages/launcher/shops-export.ts` for the shop folder id (`encounterId`). Stock lines do not use it.

## Where the lookup comes from

`scripts/export-shop-foundry-lookup.mjs` reads local `wgi_rules` (`docker exec -i my-postgres psql -U appuser -d wgi_rules`) and writes `{ version: 1, rows, formulas, foundryItems }`:

- `rows` — Wanderer's Guide items from `wg_keyword_snapshot` (`source_table = 'item'`), `wg_pf2e_catalog_matches`, and `pf2e_catalog_entries`. Status is `active`, `ambiguous`, or `unresolved`, with pack and slug when the match has a catalog entry.
- `formulas` — active rows from `pf2e_formula_entries`.
- `foundryItems` — equipment in `pf2e.equipment-srd` with a document id and slug. A `wgId` is included only when exactly one active item match points at that entry.

`vps-ahhh` does not have `wgi_rules`. Copying the database does not change a running app. Ship a newly exported `shop-foundry-lookup.json`. The tactics MCP server reads the same file (`WGUI_SHOP_LOOKUP_PATH`, or `public/data/shop-foundry-lookup.json`) and can serve it at `GET /api/shops/foundry-lookup`.

The same database lives on this machine, on `vps-unwh`, and on DAEDALUS (`my-postgres` / `wgi_rules`). DAEDALUS was the source of the 2026-11-23 copy. Character import still uses its own `data/match-catalog.json`. Regenerating that file does not update the shop lookup.

## How a stock line is resolved

`loadShopFoundryLookup` fetches `/data/shop-foundry-lookup.json`. `shopCatalogMatch` then `shopStockFoundryManifest` decide the payload:

1. A line whose name starts with `Formula:` uses the formula rows only. A Wanderer's Guide id match with status `active` and a pack and slug is sent. Anything else is skipped as `formula-not-cataloged`.
2. Any other line with a Wanderer's Guide id uses `rows` for that `wgId`, including `ambiguous` and `unresolved`. Only `active` plus a pack and slug goes on the payload. The display name is not a fallback.
3. A line with no Wanderer's Guide id can match `foundryItems` by a unique equipment name. `Greater X` and `X (Greater)` share a key. Two different pack/slug hits for that name are not a match.
4. The sent item uses the catalog pack and slug, the Foundry equipment name when that row has one, and a quantity from 1 to 50.

Unmatched lines are listed on the manifest as `skipped`, with status `catalog-not-loaded` (no file), `missing-id`, `unresolved`, `ambiguous`, or `formula-not-cataloged`. `lookupStatus` is `catalog-loaded` or `match-catalog-not-loaded`.

`customOnUnmatched` is a separate choice on the shop send. For `unresolved`, `ambiguous`, `missing-id`, and `catalog-not-loaded`, the line is sent as a custom item (name, quantity, and any description, level, price, rarity, bulk) instead of being skipped. That is not a catalog match. Formulas still stay off the payload unless they have an active formula row.

A family name with no grade, such as Energized Shield, stays unresolved until the line names one grade. The export does not invent `energized-shield-lesser` from `energized-shield`.

## Leave alone

- Do not point the Foundry module at `vps-unwh` or at local Postgres.
- Do not put `wgi_rules` on `vps-ahhh`.
- Do not change character-import matching. After a rules change, regenerate `data/match-catalog.json` and ship that file. Regenerate `public/data/shop-foundry-lookup.json` separately for shops.
