# Sync from Foundry

**Sync from Foundry** sits under **Update from Foundry** on the campaign party-row right-click. It is GM-only. The existing Update checklist is unchanged.

The modal compares one Wanderer's Guide character with one Foundry actor. Wanderer's Guide is the left column. Foundry is the right column. Tabs follow the Wanderer's Guide sheet: Details, Skills, Inventory, Spells, and Feats. Class archetypes sit on Feats with feats and class features. Skills show training ranks. Calculated totals, AC, saves, and other derived numbers stay off the modal because they cannot be copied. A left arrow queues a Foundry value onto the sheet. A right arrow queues a sheet value onto Foundry. There is no sync-all. Apply writes the queued rows. Unmapped Foundry values stay visible with no arrow and this message: `No Wanderer's Guide conversion for this Foundry value yet.`

## Mapping lookup

The live catalog is Postgres `wgi_rules` on `vps-unwh`. The browser does not connect to Postgres and does not receive database credentials.

Start the lookup beside the Foundry relay:

```bash
npm run wgi-rules-lookup
```

That process listens on `127.0.0.1:8788` and answers `GET /api/wgi-rules/reverse`. The Vite dev server proxies that path. The lookup reads unique reverse rows over SSH from `vps-unwh` and returns the PF2e pack stamp, match-catalog stamp, and Wanderer's Guide snapshot `captured_at`. Production steps are in `docs/wgi-rules-lookup-production.md`.

If the lookup is down, the modal falls back to `public/data/foundry-wg-reverse.json` and labels that file stale.

A key is `sourceTable` plus PF2e `slug`. The value is the Wanderer's Guide id. Colliding keys stay unresolved.

## Writes

Apply writes only the queued fields. It does not call `applyFoundryPlans`. A playable sheet can still take an ancestry or class arrow. One gear arrow merges that item and leaves the rest of the inventory alone.

A right arrow writes that queued row onto the linked Foundry actor through the GM relay. Skill ranks stay comparison-only because PF2e derives them from the build.
