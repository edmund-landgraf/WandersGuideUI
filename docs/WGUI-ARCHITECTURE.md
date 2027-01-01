# Wanderer's Guide UI (WGUI) — comprehensive architecture and functional reference

**Baseline:** repository `edmund-landgraf/WandersGuideUI`, source snapshot `cbfcfafac9d642c8dc60d3c485db7ddcd6b77e6c`; reviewed 2026-11-28. Browser package version 2.1.0; tactics MCP server declares 1.5.0 (its own package manifest declares 0.1.0). These are separate version identifiers, not evidence of a deployed version.

**Scope:** application architecture, functional domains, routes, persistence, authentication, rules execution, API contracts, integration flows, operational procedures, failure behavior, testing, and the complete 118-tool connected MCP catalog. This is a maintainer reference, not a replacement for source code or a deployment attestation. Source-level indexes are discovery-based rather than a complete AST traversal: the connector does not expose a recursive tree or a checkout. Internal/private declarations in uninspected files, upstream Supabase function implementations, live database schema/policies, and deployed service versions are not exhaustively verified. Existing design documents are distinguished from implemented code. No live game data or credentials are included.

## Contents

1. Product boundaries and architecture
2. Technology stack and runtime
3. Browser routes, workspaces, and navigation
4. Storage model and ownership
5. Authentication, authorization, and threat boundaries
6. Character builder and rules engine
7. Character sheet, inventory, spells, companions, notes and artwork
8. Campaign workspace, player membership, copying
9. Encounters, initiative, tactics, dice, synchronization
10. Shops, catalog sources, publishing and exports
11. Homebrew, compendium and content lifecycle
12. Foundry, AMBA and external interoperability
13. Supabase APIs, exports and deployment overlays
14. MCP service, transport and error behavior
15. Operations, tests, deployment and diagnostics
16. Implementation status, invariants and verification checklist
17. Source inventory and callable declarations
18. Complete MCP tool contracts

## 1. Product boundaries and architecture

WGUI is a parallel frontend for Wanderer's Guide's Pathfinder and Starfinder Second Edition character and campaign data. It retains the existing character builder and sheet's underlying model and rules engine, adds Phase 1 campaign and encounter workflows, and exposes integrations for external clients. Phase 0 is the parity/read-oriented interface. Phase 1 is the replacement workspace; it is not an independent character database or a separate rules implementation. A character saved via a builder, sheet, or authorized MCP tool should be readable through the same underlying records. Encounter-local runtime state is intentionally distinct from the enduring character sheet.

WGUI is not a full virtual tabletop or an adventure authoring system. Foundry owns scene/token/tabletop execution, AMBA owns authored adventure structure, and WGUI owns WGUI character builds, campaign membership and its own encounter records. The external PF2 catalog/mapping pipeline has separate ownership. An integration must not silently substitute one system's IDs or copy a transient value back into a durable record.

```mermaid
flowchart TD
    B[Browser] --> R[React router and Phase 0 / Phase 1 / legacy UI]
    R --> E[Shared character operations and variable engine]
    R --> Q[Query/cache and request adapters]
    E --> C[Content packages and selections]
    Q --> A[Supabase Auth]
    Q --> F[Stock Supabase functions]
    Q --> X[WGUI extension functions]
    F --> D[(WG PostgreSQL)]
    X --> D
    F --> S[(Public image storage)]
    Q --> Y[Syndication store]
    Y --> D
    M[External MCP client] --> T[Tactics MCP service]
    T --> F
    T --> X
    T --> P[Character export worker]
    P --> D
    R --> L[Foundry read relay]
    L --> V[Foundry GM browser module]
    V --> X
    R --> K[Shop export / mapping artifacts]
    K --> V
```

This is a logical topology, not a diagram of specific production machines. Some calls depend on environment configuration and external projects. Supabase is the persistence/authentication boundary; the browser and MCP client are not trusted to grant themselves rights.

### 1.1 Architectural principles

- Preserve native WG character/catalog schemas and computation semantics across UI and integration paths.
- Distinguish record ID, inventory-instance UUID, encounter combatant ID, public token, content-source ID, Foundry document ID, Foundry world ID, and operation/request UUID.
- Keep authorized narrow writes narrow; avoid read-modify-write of unrelated metadata where a dedicated endpoint exists.
- Use explicit version checks for competing writes. Retry reads freely; do not blindly replay ambiguous writes.
- Treat published shop snapshots as distinct from private drafts; publishing is an explicit state transition.
- Separate catalog facts, calculated sheet stats, and encounter-local state. An imported document is a representation, not automatically a new source of truth.
- Validate authorization server-side. UI visibility, a matching numeric ID, or a guessed revision is not permission.
- Keep official content ingestion in the existing WG workflow and separate PF2 database maintenance in PathfinderUtilities.

## 2. Technology stack and runtime

| Layer | Repository evidence | Role |
| --- | --- | --- |
| Language | TypeScript 5, ES modules | Shared schemas, domain functions, React UI |
| Build | Vite 6, tsc, Vite PWA plugin | Development, optimized production bundles, browser caching |
| UI | React 19, React Router 6, Tailwind 4, Mantine 9 | Phase 1, shared/legacy interface, responsive components |
| State | TanStack Query 5, Jotai 2, React local state | Remote query cache, shared UI state, local interactions |
| Validation | Zod 4 | Request types and content schemas |
| Text | TipTap 3, Plate 53, Markdown, DOMPurify | Legacy and current notes/rich text, safe rendered content |
| Dice/graphics | open-dice-dnd, dddice-js, Three, cannon-es | Dice and graphical rendering dependencies; individual uses need source verification |
| Export | pdf-lib, JSON and HTML generation | Character and shop outputs |
| Backend | Supabase JS 2, PostgreSQL, edge functions | Auth, records, authorization, storage |
| MCP | @modelcontextprotocol/sdk 1.29, Zod, Node/tsx | HTTP and trusted local stdio integration |
| Tests | Vitest, Playwright, Cypress, Node test, SQL rehearsals | Unit, browser, relay, integration and concurrency validation |

See [package.json](../package.json), [tactics-mcp/package.json](../tactics-mcp/package.json), [main.tsx](../src/main.tsx). Node.js 20+ is the README prerequisite. Dependency versions are manifest ranges, not lockfile-resolved versions. The browser and export workers share rules code; the exact worker/runtime bundles must be compatible with their targets.

### 2.1 Repository map

| Area | Responsibility |
| --- | --- |
| `src/main.tsx`, `src/App.tsx` | Bootstrap, routing, shared application providers and UI |
| `src/pages/phase0/` | Existing-data parity/read-oriented campaign interface |
| `src/pages/phase1/` | Campaign, encounter, sheet, builder, stat block, tactics and homebrew adaptations |
| `src/pages/character_builder/`, `src/pages/character_sheet/` | Original builder/sheet implementation and reusable behavior |
| `src/pages/launcher/` | Shop generation, export, syndication and launcher-related features |
| `src/process/operations/` | Rules operations, selection tree, controller, runner and worker execution |
| `src/schemas/`, `src/common/`, `src/auth/`, `src/atoms/` | Domain types, reusable UI, authentication and client state |
| `src/process/import/`, `src/process/upload/` | Content conversion and imports/uploads |
| `src/syndication/` | Private library and public snapshot persistence |
| `supabase/wgui-ext/` | WGUI-specific narrow, authorized edge endpoints and shared helpers |
| `supabase/wgui-export/` | Character export and auth/runtime adapters |
| `supabase/*.sql`, `supabase/tests/` | Additive migrations and DB contract/concurrency checks |
| `tactics-mcp/` | MCP service, tool registration, readers, tests and docs |
| `server/` | Foundry relay, actor sanitization and tests |
| `scripts/`, `docker/`, `.github/workflows/` | Build, deployment, overlays, tooling and CI |

## 3. Browser routes, workspaces and navigation

The routes below come from `src/main.tsx` and the README. Lazy routing separates larger workspaces. Shop URLs are additionally confirmed by the connected tool contracts; they are not asserted to be ordinary React routes in the main router without checking their host routing.

| Route | Purpose / entry |
| --- | --- |
| `/` | Home/launcher and root router |
| `/phase0`, `/phase0/campaign/:campaignId`, `/phase0/campaign/:campaignId/encounters/:encounterId` | Parity campaign and encounter views |
| `/phase1` | Replacement campaign index |
| `/phase1/characters` | Character list |
| `/phase1/encounters`, `/phase1/encounters/:encounterId` | Standalone encounter list and detail |
| `/phase1/campaign/:campaignId` | Campaign workspace |
| `/phase1/campaign/:campaignId/encounters/:encounterId` | Campaign encounter |
| `/phase1/campaign/:campaignId/notes/:noteIndex` | Note page |
| `/phase1/campaign/:campaignId/settings` | Campaign configuration |
| `/tactics/:campaignId/:encounterId` | Tactics workspace |
| `/sheet/:characterId` | Phase 1 character sheet |
| `/stat-block/:type/:id` | Phase 1 stat block |
| `/characters`, `/campaigns`, `/encounters`, `/campaign/:campaignId` | Existing/legacy library and campaign pages |
| `/builder/:characterId` | Character builder |
| `/account`, `/admin` | Account and admin pages |
| `/gm-share/:gmUserId`, `/oauth/access`, `/owlbear/auth/*` | Sharing and integration authorization routes |
| `/auth/patreon/redirect` | Patreon redirect |
| `/homebrew`, `/updates`, `/content-update/:id`, `/content-update-overview`, `/content-cleaning/:id`, `/content-cleaning-source` | Content authoring, update and maintenance screens |
| `/profile/characters/:id`, `/sheet-unauthorized`, `/login`, `/update-password`, fallback `*` | Legacy redirect, access denial, login, password reset, missing route |
| `/shops?id=<shopId>` | Owner shop URL; not a player distribution link |
| `/shops/s/<publicToken>` | Published public shop snapshot; use for AMBA/player-facing links |

`Phase1Shell` is shared by multiple lazy Phase 1 routes. `Phase1Workspace.tsx` supplies index, characters, standalone encounters and campaign pages. Role-sensitive presentation is necessary but not sufficient for authorization. The user session, API response and persisted revision determine authority.

## 4. Storage model and ownership

The following is the logical model inferred from source files and exposed contracts, not a complete SQL DDL dump. Verify exact nullability, foreign keys, JSON subfields and policies against the target database before writing migrations.

| Record / data | Key | Durable state and boundary |
| --- | --- | --- |
| Supabase auth user | UUID | Identity; session/auth provider |
| public_user | User identity | Application profile; may need idempotent creation after auth |
| character | Numeric id | Owner, campaign affiliation, level, details, operation_data, content_sources, inventory, spells, notes, companions, HP/focus state, updated_at |
| campaign | Numeric id | Owner, description, notes, meta_data, party configuration, artwork and membership via character affiliation |
| encounter | Numeric id | Owner, nullable campaign_id, combatant list, meta_data, round and encounter_revision |
| combatant | Encounter-local string id | Linked PC or creature/hazard, side, initiative, local HP/conditions, derived presentation |
| inventory entry | Instance UUID | Catalog item reference, quantity, container membership, equipped/invested state |
| note page | Array index, optional preexisting id | Name, contents, icon, color, shared flag; not universally assigned a UUID |
| companion | Array index | Creature template, name, choices, abilities_added; index shifts on removal |
| content_source | Numeric id | Source metadata, publication, grouping and homebrew ownership |
| trait/ability_block/ancestry/background/class/archetype/versatile_heritage/class_archetype/item/language/creature/spell | Numeric catalog id | Rules content; operations and source association where applicable |
| content_update | Numeric id | Proposed content update, status and reference; not the content itself |
| syndicated_nodes | UUID | Owner, content_kind, folder/entry kind, parent_id, name, draft, published, public_token, snapshot, published_at |
| syndicated_public | Public token lookup | Published view/snapshot; no private draft |
| syndicated_public_folder_entries | Public folder directory (/shops/folder/{id}) | Published entries in a published folder only, with parent id and folder name; see supabase/syndicated-public-folder.sql |
| Copy permissions / receipts | Campaign, caller and operation identifiers | Opt-in and atomic retry; independent of player-editable metadata |
| Foundry archive canonical records | World/export identity and encounter mapping | Durable receipts, transcript and metadata mirror, service-only writes |
| Public storage | Bucket and object path | Portrait/background bytes; URL referenced by records |

```mermaid
erDiagram
 AUTH_USER ||--o{ CHARACTER : owns
 AUTH_USER ||--o{ CAMPAIGN : owns
 AUTH_USER ||--o{ ENCOUNTER : owns
 CAMPAIGN o|--o{ CHARACTER : membership
 CAMPAIGN o|--o{ ENCOUNTER : contains
 ENCOUNTER ||--o{ COMBATANT : roster
 CHARACTER o|--o{ COMBATANT : linked_PC
 CHARACTER ||--o{ INVENTORY_ENTRY : holds
 CHARACTER ||--o{ NOTE_PAGE : stores
 CHARACTER ||--o{ COMPANION : stores
 CONTENT_SOURCE ||--o{ CONTENT_RECORD : supplies
 CONTENT_RECORD o|--o{ INVENTORY_ENTRY : catalog_ref
 AUTH_USER ||--o{ SYNDICATED_NODE : owns
 SYNDICATED_NODE o|--o{ SYNDICATED_NODE : folder_parent
```

Diagram depicts logical relationships, including nested JSON structures, not physical join tables. Do not create separate inventory, companion or note tables solely from this drawing.

## 5. Authentication, authorization and threat boundaries

### 5.1 Actors and access

| Actor | Typical permitted access | Boundaries |
| --- | --- | --- |
| Anonymous visitor | Public routes, published shops | No owner writes or private campaign/character records |
| Signed-in character owner | Own builder/sheet, notes, art, inventory, spells, campaign join | Cannot modify another player's character through owner-only tools |
| Campaign member | Authorized campaign roster, player-visible encounters, shared campaign notes | Membership does not imply full campaign row access or hidden GM content |
| Campaign GM | Owned campaign configuration, encounter management, campaign-PC exports | No general access to unrelated characters or foreign campaigns |
| API-key client | Granted characters belonging to key owner; documented GM campaign extension | Key does not authorize arbitrary data access |
| MCP OAuth client | Granted read/write scopes plus actual per-resource ownership/membership | Scope alone is not resource authorization |
| Service role / SQL RPC | Narrow server-side transactions and policy bridges | Must not be exposed to browser or untrusted client |

Use verified session JWTs, not unverified claims, for extension authorization. Key-scoped endpoints distinguish a 36-character API key from a session JWT; anon, unknown, malformed and self-signed tokens must not authorize. The documented caller check rejects session JWTs without session_id. GM access to joined PCs is campaign scoped and ceases on departure. Stock owner-only encounter RLS requires explicit authorized extension reads for players rather than opening the whole table.

The MCP OAuth ADR describes Supabase-backed human login, PKCE S256, short-lived authorization codes, SHA-256 token hashing, and read/write scopes. The ADR's early tool counts are historical; use actual server registrations and the connected contracts below. Provider access tokens are not passed through to ChatGPT. Do not log access tokens, join keys, client secrets, image bytes, or private notes. Never widen permissions to solve a UI bug.

### 5.2 Auth workflows

1. Sign in through configured Supabase providers. Session acquisition and application profile creation are different operations.
2. If creation reports the public user missing, call `ensure_public_user` and retry the intended create. Existing profile remains unchanged.
3. GM creates campaign; character owner joins via join key. Server checks ownership and key, does not echo it, and handles same-campaign retry idempotently.
4. Campaign reads determine caller role. Shared-note and visible-encounter filtering follows server policies and UI presentation.
5. OAuth consent grants requested allowed scopes, token exchange verifies code and PKCE, and each tool independently validates resource access.
6. Logout, expiration, revocation and membership removal must invalidate access. Treat cached UI state as nonauthoritative.

Source: [key-scoped access](wgui-ext-key-scoped.md), [OAuth ADR](../tactics-mcp/docs/adr-oauth.md), `src/auth/`, `supabase/wgui-ext/_wgui-ext/`.

## 6. Character builder and rules engine

The central design is data-driven operations. A class, ancestry, feat, item, spell or companion can contribute operations; selection keys represent unresolved or chosen options; the engine calculates variables and derived statistics. The browser and automation should execute the same rule semantics, not duplicate them as hardcoded level tables.

```mermaid
flowchart LR
 C[Character row + source IDs] --> P[Load content package]
 P --> S[Selection tree]
 S --> O[Operation controller]
 O --> R[Operation runner]
 R --> V[Variable store and derived proficiencies]
 V --> D[Calculated stats and open choices]
 D --> U[Builder / sheet / export]
 U --> W[Authorized character save]
 W --> C
```

### 6.1 Build lifecycle

- Create a character at level 1–20. Creation does not mean a playable build: initial HP 1, focus 0, reset_hp true.
- Enable appropriate books, then select ancestry, background and class from legal catalog IDs. Identity changes clear dependent selections consistent with the builder.
- Resolve open selections (heritages, attributes, training, class features, feats, archetype choices and dependencies) using legal returned options. Recompute after each ordered choice.
- Batch independent picks with `choose_many` (max 50), using its returned open choices for the next batch. Default partial success preserves legal picks; atomic mode saves only when every pick succeeds.
- Confirm remaining choices and calculated stats; initialize HP/focus once when reset_hp is true. Rest is explicit; it is not an automatic side effect of a builder change.
- Equip/modify inventory and spells via their specific pathways; recalculate and export for downstream consumers.
- Save with expected_updated_at where the path supports it. On unknown save outcome, reload before retrying.

### 6.2 Engine responsibilities

`operations.main.ts` dispatches character/creature operations through workers and imports/exports the variable store. `operation-controller.ts` builds the selection tree, executes normal and conditional operation groups, adjusts ancestry and class operations, merges results and limits boosts. `operation-runner.ts` applies selects, variable creation/setting/adjustment/binding, bonuses, grants/removals of abilities/languages/spells, items, traits, spell slots, casting sources, injections, notifications and conditionals. Bind resolution and proficiency normalization are important for dependent rules.

`phase1-builder-character.ts` ties the Phase 1 UI to operations, conditions, equipment penalties, bulk, health confirmation, and calculated-stat saving. Builder levels, stat displays, picks and selection UI are separated into `phase1-builder-*.tsx`. A rules correction belongs in the shared engine/content operation, not merely in a display adapter.

### 6.3 Data integrity

Catalog IDs are stable lookup references, not option display strings. Selection key paths are generated by the engine and may change when parent selections are changed. Rule validation must reject illegal options before save. A new feature must be exercised through both UI and MCP where both exist, and through the full export that consumers actually use. Avoid hardcoded legacy versus Remaster substitutions; source filters and actual legal options govern available choices.

## 7. Character sheet and supporting systems

| Feature | Behavior / canonical location |
| --- | --- |
| Character identity and details | `details` plus level, ancestry/background/class and calculated variables |
| Core stats | Phase 1 stats/entity adapters expose HP, AC, saves, perception, speeds, senses, skills and modifiers |
| Abilities and action groups | Attacks, feat actions, basic/skill/specialty actions, exploration and downtime; shared catalog descriptions |
| Conditions | Character conditions feed derived rules; encounter conditions are a different scope |
| Inventory | `inventory.items` instance UUID, catalog record, quantity and metadata; kits/packs get default contents |
| Containers | Nested container_contents; move/delete must address actual instance; no equip while inside |
| Equipment | is_equipped represents wielding; weapons, armor, shields, staves eligible; formula is not equipment |
| Investment | is_invested, invested trait; connected tool caps at 10, while UI can account for INVEST_LIMIT_BONUS |
| Formula book | isFormula; catalog reference distinct from physical item |
| Money | inventory.coins cp/sp/gp/pp; 1 pp = 10 gp = 100 sp = 1000 cp; normalization is optional; payments break higher coins, never negative |
| Spells | `spells.list` per casting source, prepared slot assignments, focus and innate state kept separately |
| Companions | `companions.list`; animal companion/familiar/eidolon creature templates, abilities and choices; level -100 means sheet level |
| Notes | `character.notes.pages`; Markdown or legacy TipTap/Plate content, indexed identity, reserved GM Notes |
| Portrait/background | `details.image_url`, `details.background_image_url`; null/empty clears; public URL or approved upload |
| Export | Slim JSON for Foundry importer, full WG v4 JSON, PDF; owner or campaign GM |

### 7.1 Spells: available versus selected versus prepared

A source has tradition, casting type and maximum rank. Legal catalog options are not automatically a selected repertoire, spellbook or day's prepared list. The automation's `list_spell_options` returns legal candidates, default common rarity, ranks 0–10 within source maximum. `add_spell` inserts a known/list entry and optionally fills an empty prepared slot; `set_spells` replaces one casting source only, validating all IDs, while preserving other sources and focus/innate casts. Removing a spell clears matching prepared slots for the source. Prepared divine access, deity-granted spells, focus spells, innate spells and actual prepared slots should be represented without dumping an entire eligible tradition into active slots. This is an architectural distinction, not a claim that every class-specific presentation defect is already fixed.

### 7.2 Art storage and verification

`upload-public-file` accepts PNG, JPEG and WebP (validated bytes; max 2 MB), buckets portraits/backgrounds, object path user-id/object-id.ext. Signed-in upload is not Patreon-tier gated. For remote MCP, prefer the connector's attachment file parameters; the complete `/mcp` JSON request body is limited to 64 KiB, so raw base64 fields are only suitable for very small images. File paths are accepted only in trusted local stdio. The returned public asset must be verified for valid HTTP response/content type; storageDiagnostics can distinguish original URL, rewritten URL, status and content type. A failed upload is not proof an artwork field was saved. Character and campaign art tools retain unrelated JSON fields; verify the stored URL and rendering. Do not store secrets in asset URLs or copy private storage objects without permission.

## 8. Campaign workspace, membership and duplication

Campaign records and characters share membership via campaign_id. The full party list includes joined PCs, not merely participants placed in a current fight. Campaign workspace includes overview, roster, encounters, notes, settings, art and associated functionality. A GM creates/updates campaign, owns copy permission and controls shared note visibility. A member can edit contents of an already shared campaign page but cannot add pages or make a hidden page visible. Campaign update merges meta_data, whereas sending notes through full update replaces the notes object; prefer targeted note tools. Campaign art uses meta_data.image_url and image_focus_y (0–100; missing is displayed at 30). Campaign ownership remains distinct from membership, including owner-only get_campaign.

### 8.1 Copy contract

The atomic copy design and implementation docs describe a transaction that creates target rows and idempotency receipt together. Caller + operation UUID uniquely identify a retry; a new UUID creates a new copy. The prepare path enumerates encounters, checks authorization and creates an artwork manifest. Campaign copy requires source readability plus owner consent for nonowner copy, including hidden encounters and GM-only notes. Permissions are private by default, separate from editable campaign metadata, not inherited; revocation stops future copies but does not delete existing copies.

Storage is outside PostgreSQL transactions. Staged art is reused on retry; source URLs must not be deleted. Explicit recognized artwork fields are rewritten through a verified manifest; freeform notes/rich text and unknown attachment formats are not migrated. Shared catalog/external links may remain references. Private/signed/unsupported or oversize uploads fail explicitly. Retain pending operation UUID and staged URLs until confirmed; session-storage recovery is limited to its lifetime. Never fall back to old non-atomic writes if SQL/edge support is missing. A read-only dry-run CLI enumerates sources and planned copies without writing. Archive records are excluded from copied encounters. See [atomic campaign copy](atomic-campaign-copy.md) for migration order, tests and copy manifest details.

## 9. Encounters, tactics, initiative, dice and synchronization

An encounter may be standalone or attached to an owned campaign. Its record contains encounter combatants and meta_data; description is meta_data.description, not a notes column. Campaign membership and encounter roster are not interchangeable. A combatant id is encounter-specific; passing a character/catalog id to a combatant tool is invalid.

### 9.1 Functional inventory

| Feature | Intended contract |
| --- | --- |
| Create/edit/move | Stock create for insertion; revision-checked save for updates and attachment/detachment |
| Roster | GM adds joined PC or catalog creature/hazard, removes combatant without deleting source record |
| Initiative | GM sets explicit number or rolls server d20 + modifier; fill-empty versus reroll-all scopes |
| HP/conditions | Encounter-local current HP, temporary HP and conditions; linked-only PC may lack editable encounter HP |
| Encounter detail | Name, difficulty, XP, round, revision, roster and status |
| Roster edges | Bench/down characters and current HP |
| Stat/ability views | Creature and PC defenses, skills, feats, features, action groups, spells and detail |
| Round log | Encounter history; not initiative roll batch counter |
| Dice tray | Current shared check, title, DC, stat, side/challenge and results |
| Dice log | Shared persisted rolls, ownership restrictions and narrow patch |
| Player view | Visibility and combatant masking depend on campaign settings/roster participation |
| Tactics view | Dedicated browser route and integration read tools |
| Foundry link/archive | Identity mapping and bounded archived public rolls; separate from live encounter roster |

### 9.2 Concurrency

```mermaid
sequenceDiagram
 participant A as Browser/GM
 participant B as MCP/other client
 participant X as Edge function
 participant D as Postgres
 A->>X: Read encounter (revision r)
 B->>X: Read encounter (revision r)
 A->>X: Save narrow patch with r
 X->>D: Authorized revision-checked transaction
 D-->>A: Committed row, revision r+1
 B->>X: Save with stale r
 X-->>B: Revision conflict
 B->>X: Reload authoritative row
 Note over B: Reapply intent, not stale snapshot
```

The documented revision guard increments encounter_revision for every update and rejects stale full-row writes. Narrow CAS and service-only locked RPCs protect unrelated state; a revision is not an authorization credential. `wgui-ext-save-encounter` takes encounter_id, encounter_revision, patch. The stock create route remains for inserts. The staging doc explicitly requires real browser/AMBA/upstream/Foundry verification before production rollout. No automatic rebase of stale full snapshots.

For dice, read existing log first; GM replacement overwrites provided fields. Players may change only their own rows and allowed tray fields. Server initiative uses explicit bonus; shorthand combatant IDs roll at +0. Use clientRequestId for idempotent retry, and do not interpret rollBatch as round number. The existing realtime refetch document is labeled design-only: proposed broadcasts carry invalidation hints, not encounter payloads, debounce refetches and retain a safety poll. Current implementation must be checked before claiming migration from polling.

See [encounter revision guard](encounter-revision-guard.md), [player combat view](player-combat-view.md), [campaign realtime design](campaign-realtime-refetch.md).

## 10. Shops, catalog sources, publication and export

Shops are one domain model with selected sources: wanderers-guide, pf2e and foundry. Foundry is a source filter, not a separate shop type. Sources are authoritative. Use a saved entry, folder, stock generator and public snapshot; do not invent a parallel Foundry shop endpoint/data model.

### 10.1 Stock generation

`shops-generate.ts` contains presets, settlement ceilings, rarity weights, level ranges/profiles (bell/equal), category matching, sellability, consumable quantity, formula cost, weighted choice, stock shelves, grouping and price formatting. Presets include general, magic, alchemical, ammo, gadget, armorer, blacksmith, gunsmith, jeweler, lost, tailor, potion, materials, tattoo and runes. Settlement categories span village, town, city and metro10/13/16/20. Supported saved size 1–500; UI source constants may have different defaults (STOCK_COUNT = 15). The source, rarity, enabled books, price markup, style and campaign association constrain generation.

### 10.2 Mutation semantics

| Operation | Effect |
| --- | --- |
| create_shop | Create saved private shop; default generation uses only selected sources |
| create_foundry_shop | Exact active mapped stock from WG IDs, rejects level mismatch |
| resize_shop | Regenerate target size with previous lines down-weighted |
| add_shop_item | Append catalog refs while preserving other stock |
| update_shop_item | Change quantity/price by stable stock line key |
| remove_shop_item | Delete a line |
| set_shop_stock | Replace complete inventory or regenerate; not append |
| move_shop | Move into root folder or to root |
| publish_shop | Publish/re-publish snapshot, keep stable token |
| unpublish_shop | Clear published flag, retain token on row |
| get_published_shop | Read published snapshot only |
| delete_shop | Delete owned entry/folder; check hierarchy before destructive action |

The connected tool documentation describes stock keys as source:id with optional :formula. Foundry mappings use returned wgId with source=foundry; do not substitute Foundry compendium ID. Verify exact Foundry line-key representation from returned stock rather than deriving it from an old description. Owner link `/shops?id=` must never be used as the public AMBA link. Public link `/shops/s/` uses the published token; edits to draft require explicit re-publish to refresh a share. Folder tree lives in syndicated_nodes, with owner-only row policy and public snapshot read surface.

### 10.3 Foundry mappings and export

[Shop Foundry lookup](shop-foundry-slug-mapping.md) documents the current export: `loadShopFoundryLookup`, `shopCatalogMatch`, and `shopStockFoundryManifest` in `shops-export.ts`, with `active`, `ambiguous`, and `unresolved` rows. The connected tools expose active Foundry lookup, exact creation and source=foundry. Do not interpret this as proof the deployed manifest and mapping file are current. Mapping originates in a separate rules catalog; a browser must not connect directly to wgi_rules Postgres. Export artifacts carry pack/slug/IDs; unresolved or ambiguous matches must not be silently fabricated. Explicit custom-on-unmatched manifest behavior is a distinct option, not a catalog match. Shop HTML export assembles item cards and referenced content, with escaping/rendering and a source constant SHOP_EXPORT_CAP = 400; test this separately from the 500-line saved-shop limit.

## 11. Homebrew, compendium and content lifecycle

The shared catalog supports official and homebrew content. Source association and allowed books determine discovery. Homebrew functions expose find/create for content source, trait, ability block, ancestry, background, class, archetype, versatile heritage, class archetype, item, language, creature/hazard and spell. Create handlers generally upsert when id exists and insert when omitted or -1. Content-source creation requires public user and Patreon tier 2 according to the connected contract. Raw record bodies are not a license to bypass schema or ownership checks.

Content update proposals are a separate workflow: action UPDATE/CREATE/DELETE, type, source ID, data and optional reference. The proposal starts PENDING; creation does not mutate the official record. Query by status/date/owner where supported. Source stats expose subscriber count. Content deletion accepts a constrained type list; character deletion is a separate owner-only tool and campaign/encounter deletion is not exposed by the homebrew delete contract. Creature lookup prefers newer/remaster source for exact name, honors explicit filters, and warns on legacy-only/unresolved matches.

The [content update boundaries](content-update-boundaries.md) document explicitly shelves a separate automated Monster Core 2 ingestion pipeline. Generic Foundry creature conversion fixes remain; manual upload is the intended route. Do not restore shelved download/import, special publishing routes or pack-audit pipeline without a new architectural decision. PF2 database maintenance belongs to PathfinderUtilities.

## 12. Foundry, AMBA and external interoperability

### 12.1 Character exchange

WGUI character export is the authoritative compiled character representation. Slim JSON omits all_spells/all_traits catalog payload while retaining fields the Foundry importer reads. Full JSON is WG v4 (about 4 MB per connected contract); PDF is another format, not an interchangeable import payload. Caller must own character or be campaign GM. Verify export schema and importer compatibility with actual character fixture, including prepared spells, proficiencies, conditions, gear, feats and ancestry/class selections.

Foundry-to-WGUI import uses `FoundryImportDialog.tsx`, `src/process/import/foundry/single-pc.ts` and builder-delta conversion. The local read relay is a separate Node service, default 127.0.0.1:8787; WGUI and Foundry browser use it to exchange authorized read requests. No Foundry browser module can simply register a server HTTP route. Connection code is a shared secret, never URL/log text. Allowlisted origin, world identity, session, request ID and bounded timeout bind reads. Remote binding must be explicitly enabled; HTTPS-to-HTTP/private-network browser restrictions need real testing. The actor scrub removes biography and non-allowed flags; rulesSelections is specifically retained for matching.

Relay protocol documented in [foundry read relay](foundry-read-relay.md): POST connect, wait and respond; responses distinguish list/actor and idle. That document's older "module must add" section is historical, not proof of present external module status. WGUI source/fixture tests do not prove a real live Foundry installation works.

### 12.2 Encounter link and archive

A GM links an existing WGUI encounter to an existing Foundry combat after review, comparing PC and non-PC counts (hazards consistently counted), storing world ID, combat ID/name and origin. A link is not a mandate to mutate both sides. The separate importer module owns Foundry browser behavior and combat flags. The AMBA publish shortcut is documented in [encounter link](foundry-encounter-link.md).

Foundry combat archive endpoint accepts a bounded structured transcript: campaign/encounter mapping and archive worldId, exportId, foundryCombatId, foundrySceneId, start/end, rounds, public participant rolls. Limits in documented contract: 100 events, 10 rolls/event, 60 KiB normalized payload, 100 archives or 1 MiB cumulative per encounter, whichever comes first. No arbitrary chat HTML, GM/private rolls or credentials. Idempotent receipt on identical retry; conflicting duplicate 409. Service-only RPC rechecks owner and membership; canonical receipts and metadata mirror prevent stale writes erasing archive. Copies do not inherit archives. This contract is documented/staging-gated, not a production attestation.

### 12.3 AMBA boundary

AMBA should reference WGUI character IDs/exports and published shop links rather than copy owner URLs or treat a rendered NPC summary as authoritative. The WGUI source is authoritative for WGUI-authored character build/stat content. AMBA controls adventure content, scenes and authored narrative; Foundry controls active tabletop objects. Integration tests should verify ID mapping, publication status, character export version, missing references, art URLs, and failure reporting. Do not imply every AMBA endpoint is implemented inside WGUI.

## 13. Supabase APIs and export overlays

WGUI extends existing WG stock functions instead of replacing the upstream backend wholesale. Requests use a JSend-style envelope (success/data, fail/data, error/message plus optional data/code) and browser request adapters normalize error detail. Extension deployments use overlay directories `supabase/wgui-ext` and `supabase/wgui-export` against upstream WG functions. Export caller-auth adapters must not assume a helper exists in every upstream version; see [export caller auth plan](export-caller-auth-plan.md). Additive SQL must be applied in documented order before restarting edge workers and deploying dependent clients. No production DB configuration, secret or connection value is embedded here.

### 13.1 Stock and extension function directory

The generated RequestTypeSchema list in the source index records the browser's enumerated functions. It is not an exhaustive catalog of all installed edge endpoints. Additional discovered extensions include key-scoped reads, revision save, campaign copy, copy permission, party patch and Foundry archive. The source index records discovered handler paths. Each must perform caller validation before privileged reads/writes. The shared auth, command and archive helpers centralize important boundaries. The MCP tool directory below is a separate facade, not a one-to-one mapping to edge functions.

### 13.2 Data plane and error handling

- Validate input type, role, ownership/membership, resource identity, source filters, and revision before writes.
- Return explicit forbidden/not found/validation/conflict results without leaking another account's private resources.
- Prefer narrow patches preserving unrelated metadata; full replacement is explicit and documented.
- Retain revision and receipt from committed response. Reload and compare after ambiguous timeout.
- Public image availability is separately checked from row save; storage and PostgreSQL are not one transaction.
- Export bundle must include compatible operation/variable code and caller auth. Build-memory regressions are covered by a dedicated workflow.

## 14. Tactics MCP service

`tactics-mcp/src/server.ts` declares `wgui-tactics`, version 1.5.0, and registers catalog, homebrew and shop domains. The connected MCP catalog currently exposes 118 named tools (appendix). The service package includes HTTP development entry, local stdio, smoke tests, character smoke and Grokbot bridge. The service uses an authenticated user ID and scopes, with trusted local file access explicitly enabled only for local use.

Tool registration defines names, descriptions, Zod input validation and read/write scope. The service adapts WGUI requests, does not become a second database or rules source. The tool's own contract controls arguments and permission. There may be differences between the live connected catalog and a checked-in historical tool-directory document; do not assume a count from an older ADR. Machine-oriented structured results and human-readable results should agree.

### 14.1 Operational error handling

| Situation | Response / caller behavior |
| --- | --- |
| Missing profile | Ensure public user after the explicit missing-profile error, then retry create |
| CHARACTER_FORBIDDEN / CAMPAIGN_FORBIDDEN | Stop; do not try unrelated IDs or wider credentials |
| NOT_FOUND | Check role and correct ID namespace; do not assume hidden records do not exist |
| ENCOUNTER_REVISION_CONFLICT | Reload and reapply intent, not stale payload |
| NOTE_NOT_FOUND | Reload pages/index/name; do not create duplicate accidentally |
| INSUFFICIENT_FUNDS | No negative coin count; choose legal amount |
| Validation error | Inspect legal options, source/rank, input type and storage diagnostics |
| choose_many partial failures | Retain succeeded picks; resolve only failed/dependent choices |
| saveOutcome unknown | Reload character/open choices before deciding on retry |
| Upload failure | Check format/2 MB/public storage response; verify URL and row separately |
| Archive conflict / timeout | Same world/export ID and identical content for idempotent retry; do not change identity to hide conflict |
| Authorization expired | Obtain valid session/token via supported flow; do not log or embed secrets |

## 15. Operations, deployment and tests

### 15.1 Development commands

From package scripts; use the environment appropriate to the target. These are instructions, not executed test results.

| Command | Purpose |
| --- | --- |
| `npm install` | Install dependencies |
| `npm run dev` | Vite, port 5194 strict |
| `npm run build` | TypeScript compile then Vite build (4096 MB Node heap flag) |
| `npm run lint` | ESLint on src TS/TSX |
| `npm test` | Vitest run |
| `npm run test:watch` | Vitest watch |
| `npm run test:e2e` | Playwright |
| `npm run cy:open` / `npm run cy:run` | Cypress |
| `npm run validate:content` | Bundle and execute content validation |
| `npm run dry-run:campaign-copy` / `npm run test:campaign-copy-cli` | Read-only copy planning and CLI regression tests |
| `npm run stack:up` / `stack:restart` / `stack:config` | WGUI extension overlay management |
| `npm run test:wgui-ext` | Extension tests |
| `npm run export:up` / `export:restart` / `export:bundle` / `test:wgui-export` | Export overlay lifecycle and tests |
| `npm run republish:shops` | Explicit shop republish operation; review scope before running |
| `npm run foundry-relay` / `dev:foundry` | Start local read relay |
| `npm run test:foundry-relay` | Relay and roundtrip fixtures |
| `npm run test:dist-videos` / `test:export-bundle-guard` | Production asset/export guard checks |
| `cd tactics-mcp && npm test` | MCP Node/tsx tests |
| `cd tactics-mcp && npm run smoke` | MCP smoke |
| `cd tactics-mcp && npm run character:smoke` | Character integration smoke |
| `cd tactics-mcp && npm run stdio:local` | Trusted local integration |

### 15.2 Safe deployment order

1. Record exact commit and environment, review changed migrations, upstream function compatibility and deployment scripts. Back up appropriate databases/storage before irreversible work.
2. Build, lint and run affected unit suites. Run PostgreSQL contract rehearsals against disposable schema/DB and browser/integration tests against staging. Never point failure-injection tests at production.
3. Apply additive SQL in documented dependency order (campaign copy core, artwork, permissions; archive before revision guard; check current docs for further migrations).
4. Restart extension/export workers with compatible overlay; deploy frontend and MCP in coordinated sequence for changed contracts.
5. Smoke-test login, owner/member isolation, character save/export, revision behavior, shop publication, images, and relevant Foundry/AMBA workflows.
6. Verify served commit and assets, inspect errors, and confirm migration receipts. PWA caching can retain old bundles: use deployment/version checks rather than assuming rebuild equals served UI.
7. Roll back compatible application code if necessary; do not drop populated canonical receipt tables or delete source images as a shortcut. Review rollback migration separately.

### 15.3 Regression matrix

| Domain | Required cases |
| --- | --- |
| Auth | No token, invalid token, wrong account, key grants, GM joined PCs, departure, read/write scopes |
| Builder | Identity reset, dependent choices, atomic/non-atomic batches, unknown save, stat recalculation, HP/focus initialization and rest |
| Spellcasting | Prepared vs spontaneous vs innate/focus, illegal ranks/tradition, duplicate slots, preserve other sources, full/slim export |
| Inventory | Kit children, nested remove, equip/invest eligibility, formulas, insufficient money, normalization |
| Notes | Markdown and legacy JSON, index/name conflict, preserve other pages, shared player restriction |
| Art | PNG/JPEG/WebP, oversize, invalid bytes, public URL rewrite/failure, preserve unrelated metadata |
| Campaign | Owner/member distinction, join retry, notes and roster visibility, copy grant/revoke, dry-run full enumeration |
| Copy | Retry UUID, storage failure, missing art mapping, transaction rollback, hidden content consent, no archive inheritance |
| Encounters | Standalone/move, PC/creature ID distinction, HP/initiative/conditions, concurrent writes and reload/reapply |
| Dice | Player own log rows, GM replacement, scope empty/all, modifier, duplicate request ID, round/batch distinction |
| Shops | Source isolation, exact Foundry mapping/level, quantities/formula, draft/public snapshot, stable token, 1–500 stock, public URL |
| Homebrew | Raw filter restrictions, owner/tier checks, proposal vs actual record, newer source lookup |
| Foundry | Relay origin/session/world identity, scrub private data, timeout, mismatched counts, export/import actual fixture |
| Archive | Idempotent/conflicting duplicate, bounds, unauthorized direct RPC, competing save/archive, no overwrite by stale metadata |
| Build | Typecheck, chunk/worker export compatibility, static files and PWA, production smoke |

Existing CI paths discovered include encounter-regressions, wgui-export-memory, foundry-read-relay, foundry-combat-archive and encounter-revision-guard workflows. CI configuration proves tests are defined, not passing at current HEAD. This document does not run builds or tests.

## 16. Implementation status and maintenance rules

| Area | Evidence classification |
| --- | --- |
| Main React routes, stack, rules operations, Phase 1 API adapters | Source inspected or located |
| 118 connected MCP operations | Live tool schemas available; only read-only coin normalization smoke executed |
| Shop source/Foundry mapping tools | Connected contracts + source mapping functions |
| Character operations and exports | Code and contracts; full live parity not tested here |
| Campaign copy and permissions | Implementation/migration docs and source paths; production rollout unverified |
| Revision save and combat archive | Source and staging-gated docs; production rollout unverified |
| Realtime replacement of fixed polling | Existing doc explicitly design-only; actual newer implementation not exhaustively checked |
| Old Foundry slug mapping proposal | Historical recommendation; mapping functions now exist, deployed artifacts unverified |
| Foundry module and AMBA external behavior | Documented integration contracts, separate repositories not audited |
| Admin, account, Owlbear, Patreon, legacy content pages | Routes verified; internal feature/function inventory incomplete |
| Upstream DB and stock functions | Request names/contract evidence only; upstream implementation and live DDL not audited |

The source inventory is a navigation tool, not a certification. Future changes should update this document with exact source paths, schemas, test evidence, status and migration order. To achieve literal every-internal-function coverage, run an AST-based inventory on a complete repository checkout including TS/TSX/JS/MJS/SQL, reconcile generated declarations with runtime registrations, and inspect upstream and linked repositories. The 118 MCP contracts below are exhaustive for the connected catalog at review time, not a claim that every nested helper, anonymous callback or UI event in the monorepo has been enumerated.

### Primary evidence

- [README](../README.md), [browser package](../package.json), [routes](../src/main.tsx), [request schemas](../src/schemas/requests.ts)
- [Phase 1 API](../src/pages/phase1/phase1-api.ts), [operations entry](../src/process/operations/operations.main.ts), [controller](../src/process/operations/operation-controller.ts), [runner](../src/process/operations/operation-runner.ts)
- [Shop generation](../src/pages/launcher/shops-generate.ts), [shop exports](../src/pages/launcher/shops-export.ts), [syndication schema](../supabase/syndicated-nodes.sql)
- [MCP server](../tactics-mcp/src/server.ts), [MCP manifest](../tactics-mcp/package.json), [OAuth ADR](../tactics-mcp/docs/adr-oauth.md)
- [Atomic copy](atomic-campaign-copy.md), [revision guard](encounter-revision-guard.md), [archive](foundry-combat-archive.md), [Foundry relay](foundry-read-relay.md), [content boundaries](content-update-boundaries.md), [production integration](production-integration.md)

## 17. Source inventory and callable declarations

The following automatically extracted index lists discovered paths and selected source-level function names from the pinned source. It intentionally avoids claiming exhaustive repository traversal. Names in the declaration index are taken from source, including internal named functions when the extractor recognizes a declaration.

### 17.1 Discovered file paths

- [.cursor/rules/amba-stack-reboot.mdc](../.cursor/rules/amba-stack-reboot.mdc)
- [.github/workflows/encounter-regressions.yml](../.github/workflows/encounter-regressions.yml)
- [.github/workflows/encounter-revision-guard.yml](../.github/workflows/encounter-revision-guard.yml)
- [.github/workflows/foundry-combat-archive.yml](../.github/workflows/foundry-combat-archive.yml)
- [.github/workflows/foundry-read-relay.yml](../.github/workflows/foundry-read-relay.yml)
- [.github/workflows/wgui-export-memory.yml](../.github/workflows/wgui-export-memory.yml)
- [cypress/e2e/nav/navigation.cy.ts](../cypress/e2e/nav/navigation.cy.ts)
- [docker/wgui-export.compose.yml](../docker/wgui-export.compose.yml)
- [docker/wgui-ext.compose.yml](../docker/wgui-ext.compose.yml)
- [docker/wgui-functions.compose.yml](../docker/wgui-functions.compose.yml)
- [docs/amba-oauth-pwa-incident.md](../docs/amba-oauth-pwa-incident.md)
- [docs/amba-reboot-postgrest-incident.md](../docs/amba-reboot-postgrest-incident.md)
- [docs/bundle-size-refactor.md](../docs/bundle-size-refactor.md)
- [docs/campaign-encounter-ui-redesign.md](../docs/campaign-encounter-ui-redesign.md)
- [docs/campaign-realtime-refetch.md](../docs/campaign-realtime-refetch.md)
- [docs/content-update-boundaries.md](../docs/content-update-boundaries.md)
- [docs/encounter-revision-guard.md](../docs/encounter-revision-guard.md)
- [docs/export-caller-auth-plan.md](../docs/export-caller-auth-plan.md)
- [docs/foundry-combat-archive.md](../docs/foundry-combat-archive.md)
- [docs/foundry-encounter-link.md](../docs/foundry-encounter-link.md)
- [docs/foundry-encounter-sync-module.md](../docs/foundry-encounter-sync-module.md)
- [docs/foundry-read-relay.md](../docs/foundry-read-relay.md)
- [docs/foundry-to-wgui.md](../docs/foundry-to-wgui.md)
- [docs/game-icons-lazy-load.md](../docs/game-icons-lazy-load.md)
- [docs/llmops-mcp-observability-plan.md](../docs/llmops-mcp-observability-plan.md)
- [docs/local-stack-rest-and-export-boot.md](../docs/local-stack-rest-and-export-boot.md)
- [docs/perf/aragorn-mcp-session-2026-11-02-tools.csv](../docs/perf/aragorn-mcp-session-2026-11-02-tools.csv)
- [docs/perf/aragorn-mcp-session-2026-11-02.md](../docs/perf/aragorn-mcp-session-2026-11-02.md)
- [docs/player-combat-view.md](../docs/player-combat-view.md)
- [docs/player-encounter-visibility-change.md](../docs/player-encounter-visibility-change.md)
- [docs/possible-wgui-edge-functions.md](../docs/possible-wgui-edge-functions.md)
- [docs/production-integration.md](../docs/production-integration.md)
- [docs/quzzar-export-and-dice-edge-functions.md](../docs/quzzar-export-and-dice-edge-functions.md)
- [docs/quzzar-player-combat-edge-functions.md](../docs/quzzar-player-combat-edge-functions.md)
- [docs/shop-foundry-slug-mapping.md](../docs/shop-foundry-slug-mapping.md)
- [docs/wgui-ext-key-scoped.md](../docs/wgui-ext-key-scoped.md)
- [docs/wgui-integration-priorities.md](../docs/wgui-integration-priorities.md)
- [package.json](../package.json)
- [public/help/characters.html](../public/help/characters.html)
- [public/help/functions.html](../public/help/functions.html)
- [scripts/bundle-wgui-export.mjs](../scripts/bundle-wgui-export.mjs)
- [scripts/dev-with-foundry-relay.mjs](../scripts/dev-with-foundry-relay.mjs)
- [scripts/export-bundle-guard.mjs](../scripts/export-bundle-guard.mjs)
- [scripts/export-bundle-guard.test.mjs](../scripts/export-bundle-guard.test.mjs)
- [scripts/export-shop-foundry-lookup.mjs](../scripts/export-shop-foundry-lookup.mjs)
- [scripts/vps-pull-build.sh](../scripts/vps-pull-build.sh)
- [scripts/wgui-export.mjs](../scripts/wgui-export.mjs)
- [scripts/wgui-ext.mjs](../scripts/wgui-ext.mjs)
- [server/foundry-actor-scrub.mjs](../server/foundry-actor-scrub.mjs)
- [server/foundry-relay-core.mjs](../server/foundry-relay-core.mjs)
- [server/foundry-relay.mjs](../server/foundry-relay.mjs)
- [src/ai/cleaning/item-cleaning.ts](../src/ai/cleaning/item-cleaning.ts)
- [src/common/CreatureInfo.tsx](../src/common/CreatureInfo.tsx)
- [src/common/ItemIcon.tsx](../src/common/ItemIcon.tsx)
- [src/common/RichText.tsx](../src/common/RichText.tsx)
- [src/common/operations/Operations.tsx](../src/common/operations/Operations.tsx)
- [src/common/operations/ability_block/GiveActionOperation.tsx](../src/common/operations/ability_block/GiveActionOperation.tsx)
- [src/common/operations/ability_block/GiveClassFeatureOperation.tsx](../src/common/operations/ability_block/GiveClassFeatureOperation.tsx)
- [src/common/operations/ability_block/GiveFeatOperation.tsx](../src/common/operations/ability_block/GiveFeatOperation.tsx)
- [src/common/operations/ability_block/GiveHeritageOperation.tsx](../src/common/operations/ability_block/GiveHeritageOperation.tsx)
- [src/common/operations/ability_block/GiveModeOperation.tsx](../src/common/operations/ability_block/GiveModeOperation.tsx)
- [src/common/operations/ability_block/GivePhysicalFeatureOperation.tsx](../src/common/operations/ability_block/GivePhysicalFeatureOperation.tsx)
- [src/common/operations/ability_block/GiveSenseOperation.tsx](../src/common/operations/ability_block/GiveSenseOperation.tsx)
- [src/common/operations/conditional/ConditionalOperation.tsx](../src/common/operations/conditional/ConditionalOperation.tsx)
- [src/common/operations/item/GiveItemOperation.tsx](../src/common/operations/item/GiveItemOperation.tsx)
- [src/common/operations/language/GiveLanguageOperation.tsx](../src/common/operations/language/GiveLanguageOperation.tsx)
- [src/common/operations/selection/InjectSelectOptionOperation.tsx](../src/common/operations/selection/InjectSelectOptionOperation.tsx)
- [src/common/operations/selection/SelectionOperation.tsx](../src/common/operations/selection/SelectionOperation.tsx)
- [src/common/operations/spell/DefineCastingSourceOperation.tsx](../src/common/operations/spell/DefineCastingSourceOperation.tsx)
- [src/common/operations/spell/GiveSpellOperation.tsx](../src/common/operations/spell/GiveSpellOperation.tsx)
- [src/common/operations/spell/GiveSpellSlotOperation.tsx](../src/common/operations/spell/GiveSpellSlotOperation.tsx)
- [src/common/operations/trait/GiveTraitOperation.tsx](../src/common/operations/trait/GiveTraitOperation.tsx)
- [src/common/operations/variables/AddBonusToValOperation.tsx](../src/common/operations/variables/AddBonusToValOperation.tsx)
- [src/common/operations/variables/AdjValOperation.tsx](../src/common/operations/variables/AdjValOperation.tsx)
- [src/common/operations/variables/BindValOperation.tsx](../src/common/operations/variables/BindValOperation.tsx)
- [src/common/operations/variables/CreateValOperation.tsx](../src/common/operations/variables/CreateValOperation.tsx)
- [src/common/operations/variables/InjectTextOperation.tsx](../src/common/operations/variables/InjectTextOperation.tsx)
- [src/common/operations/variables/SendNotificationOperation.tsx](../src/common/operations/variables/SendNotificationOperation.tsx)
- [src/common/operations/variables/SetValOperation.tsx](../src/common/operations/variables/SetValOperation.tsx)
- [src/drawers/ShowOperationsButton.tsx](../src/drawers/ShowOperationsButton.tsx)
- [src/drawers/types/ContentSourceDrawer.tsx](../src/drawers/types/ContentSourceDrawer.tsx)
- [src/main.tsx](../src/main.tsx)
- [src/modals/CreateContentSourceModal.tsx](../src/modals/CreateContentSourceModal.tsx)
- [src/modals/OperationsModal.tsx](../src/modals/OperationsModal.tsx)
- [src/modals/ViewOperationsModal.tsx](../src/modals/ViewOperationsModal.tsx)
- [src/nav/Layout.tsx](../src/nav/Layout.tsx)
- [src/nav/SearchSpotlight.tsx](../src/nav/SearchSpotlight.tsx)
- [src/pages/AccountPage.tsx](../src/pages/AccountPage.tsx)
- [src/pages/campaign/panels/SettingsPanel.tsx](../src/pages/campaign/panels/SettingsPanel.tsx)
- [src/pages/character_builder/CharBuilderHome.tsx](../src/pages/character_builder/CharBuilderHome.tsx)
- [src/pages/homebrew/HomebrewPage.tsx](../src/pages/homebrew/HomebrewPage.tsx)
- [src/pages/launcher/main.tsx](../src/pages/launcher/main.tsx)
- [src/pages/launcher/shops-cart.ts](../src/pages/launcher/shops-cart.ts)
- [src/pages/launcher/shops-export.ts](../src/pages/launcher/shops-export.ts)
- [src/pages/launcher/shops-generate.ts](../src/pages/launcher/shops-generate.ts)
- [src/pages/launcher/shops-library.tsx](../src/pages/launcher/shops-library.tsx)
- [src/pages/launcher/shops-public.tsx](../src/pages/launcher/shops-public.tsx)
- [src/pages/launcher/shops-syndicate.ts](../src/pages/launcher/shops-syndicate.ts)
- [src/pages/launcher/shops.tsx](../src/pages/launcher/shops.tsx)
- [src/pages/phase-switch/PhaseViewSwitch.tsx](../src/pages/phase-switch/PhaseViewSwitch.tsx)
- [src/pages/phase1/FoundryImportDialog.tsx](../src/pages/phase1/FoundryImportDialog.tsx)
- [src/pages/phase1/Phase1AccountPage.tsx](../src/pages/phase1/Phase1AccountPage.tsx)
- [src/pages/phase1/Phase1App.tsx](../src/pages/phase1/Phase1App.tsx)
- [src/pages/phase1/Phase1HomebrewPage.tsx](../src/pages/phase1/Phase1HomebrewPage.tsx)
- [src/pages/phase1/display-prefs.ts](../src/pages/phase1/display-prefs.ts)
- [src/pages/phase1/main.tsx](../src/pages/phase1/main.tsx)
- [src/pages/phase1/operations/conditional-op.tsx](../src/pages/phase1/operations/conditional-op.tsx)
- [src/pages/phase1/operations/operation-section.tsx](../src/pages/phase1/operations/operation-section.tsx)
- [src/pages/phase1/operations/ops-ui.tsx](../src/pages/phase1/operations/ops-ui.tsx)
- [src/pages/phase1/operations/selection-op.tsx](../src/pages/phase1/operations/selection-op.tsx)
- [src/pages/phase1/operations/spell-ops.tsx](../src/pages/phase1/operations/spell-ops.tsx)
- [src/pages/phase1/phase1-abilities.ts](../src/pages/phase1/phase1-abilities.ts)
- [src/pages/phase1/phase1-action-log.ts](../src/pages/phase1/phase1-action-log.ts)
- [src/pages/phase1/phase1-add-items.tsx](../src/pages/phase1/phase1-add-items.tsx)
- [src/pages/phase1/phase1-api.ts](../src/pages/phase1/phase1-api.ts)
- [src/pages/phase1/phase1-background-modal.tsx](../src/pages/phase1/phase1-background-modal.tsx)
- [src/pages/phase1/phase1-builder-character.ts](../src/pages/phase1/phase1-builder-character.ts)
- [src/pages/phase1/phase1-builder-levels.tsx](../src/pages/phase1/phase1-builder-levels.tsx)
- [src/pages/phase1/phase1-builder-ops.ts](../src/pages/phase1/phase1-builder-ops.ts)
- [src/pages/phase1/phase1-builder-picks.tsx](../src/pages/phase1/phase1-builder-picks.tsx)
- [src/pages/phase1/phase1-builder-select.tsx](../src/pages/phase1/phase1-builder-select.tsx)
- [src/pages/phase1/phase1-builder-settings.tsx](../src/pages/phase1/phase1-builder-settings.tsx)
- [src/pages/phase1/phase1-builder-stats.tsx](../src/pages/phase1/phase1-builder-stats.tsx)
- [src/pages/phase1/phase1-campaign-copy-art.ts](../src/pages/phase1/phase1-campaign-copy-art.ts)
- [src/pages/phase1/phase1-campaign-copy-plan.ts](../src/pages/phase1/phase1-campaign-copy-plan.ts)
- [src/pages/phase1/phase1-campaign-copy.ts](../src/pages/phase1/phase1-campaign-copy.ts)
- [src/pages/phase1/phase1-campaign-settings.tsx](../src/pages/phase1/phase1-campaign-settings.tsx)
- [src/pages/phase1/phase1-conditions.tsx](../src/pages/phase1/phase1-conditions.tsx)
- [src/pages/phase1/phase1-content-stack.tsx](../src/pages/phase1/phase1-content-stack.tsx)
- [src/pages/phase1/phase1-creature-portrait.ts](../src/pages/phase1/phase1-creature-portrait.ts)
- [src/pages/phase1/phase1-creatures.tsx](../src/pages/phase1/phase1-creatures.tsx)
- [src/pages/phase1/phase1-css-theme.ts](../src/pages/phase1/phase1-css-theme.ts)
- [src/pages/phase1/phase1-details.ts](../src/pages/phase1/phase1-details.ts)
- [src/pages/phase1/phase1-dice-check.ts](../src/pages/phase1/phase1-dice-check.ts)
- [src/pages/phase1/phase1-encounter-status-key.ts](../src/pages/phase1/phase1-encounter-status-key.ts)
- [src/pages/phase1/phase1-encounter-status-query.ts](../src/pages/phase1/phase1-encounter-status-query.ts)
- [src/pages/phase1/phase1-entity.ts](../src/pages/phase1/phase1-entity.ts)
- [src/pages/phase1/phase1-homebrew-record-modal.tsx](../src/pages/phase1/phase1-homebrew-record-modal.tsx)
- [src/pages/phase1/phase1-homebrew-records.tsx](../src/pages/phase1/phase1-homebrew-records.tsx)
- [src/pages/phase1/phase1-initiative.tsx](../src/pages/phase1/phase1-initiative.tsx)
- [src/pages/phase1/phase1-inventory.ts](../src/pages/phase1/phase1-inventory.ts)
- [src/pages/phase1/phase1-item-spells.ts](../src/pages/phase1/phase1-item-spells.ts)
- [src/pages/phase1/phase1-note-links.tsx](../src/pages/phase1/phase1-note-links.tsx)
- [src/pages/phase1/phase1-operations-modal.tsx](../src/pages/phase1/phase1-operations-modal.tsx)
- [src/pages/phase1/phase1-pc-stat-blocks.tsx](../src/pages/phase1/phase1-pc-stat-blocks.tsx)
- [src/pages/phase1/phase1-portrait-modal.tsx](../src/pages/phase1/phase1-portrait-modal.tsx)
- [src/pages/phase1/phase1-skills.ts](../src/pages/phase1/phase1-skills.ts)
- [src/pages/phase1/phase1-spellbook.tsx](../src/pages/phase1/phase1-spellbook.tsx)
- [src/pages/phase1/phase1-spells.ts](../src/pages/phase1/phase1-spells.ts)
- [src/pages/phase1/phase1-stat-block-layout.ts](../src/pages/phase1/phase1-stat-block-layout.ts)
- [src/pages/phase1/phase1-stat-details.ts](../src/pages/phase1/phase1-stat-details.ts)
- [src/pages/phase1/phase1-stat-modal.tsx](../src/pages/phase1/phase1-stat-modal.tsx)
- [src/pages/phase1/phase1-stats.ts](../src/pages/phase1/phase1-stats.ts)
- [src/pages/phase1/phase1-theme.ts](../src/pages/phase1/phase1-theme.ts)
- [src/pages/phase1/phase1.css](../src/pages/phase1/phase1.css)
- [src/process/content/content-store.ts](../src/process/content/content-store.ts)
- [src/process/import/foundry/builder-delta.mjs](../src/process/import/foundry/builder-delta.mjs)
- [src/process/import/foundry/single-pc.ts](../src/process/import/foundry/single-pc.ts)
- [src/process/operations/animist-mode.ts](../src/process/operations/animist-mode.ts)
- [src/process/operations/operation-controller.ts](../src/process/operations/operation-controller.ts)
- [src/process/operations/operation-runner.ts](../src/process/operations/operation-runner.ts)
- [src/process/operations/operation-utils.ts](../src/process/operations/operation-utils.ts)
- [src/process/operations/operations.main.ts](../src/process/operations/operations.main.ts)
- [src/process/operations/operations.worker.ts](../src/process/operations/operations.worker.ts)
- [src/process/upload/content-upload.ts](../src/process/upload/content-upload.ts)
- [src/process/upload/foundry-utils.ts](../src/process/upload/foundry-utils.ts)
- [src/schemas/content.ts](../src/schemas/content.ts)
- [src/schemas/index.ts](../src/schemas/index.ts)
- [src/schemas/operations.ts](../src/schemas/operations.ts)
- [src/schemas/requests.ts](../src/schemas/requests.ts)
- [src/schemas/shared.ts](../src/schemas/shared.ts)
- [src/syndication/store.ts](../src/syndication/store.ts)
- [src/utils/common-log.ts](../src/utils/common-log.ts)
- [src/utils/creature.ts](../src/utils/creature.ts)
- [src/utils/foundry-text.ts](../src/utils/foundry-text.ts)
- [src/utils/homebrewery-v3.ts](../src/utils/homebrewery-v3.ts)
- [supabase/syndicated-nodes.sql](../supabase/syndicated-nodes.sql)
- [supabase/wgui-export/_tests/export-queue.test.ts](../supabase/wgui-export/_tests/export-queue.test.ts)
- [supabase/wgui-export/_tests/slim-memory-fixture.test.ts](../supabase/wgui-export/_tests/slim-memory-fixture.test.ts)
- [supabase/wgui-export/_tests/slim.test.ts](../supabase/wgui-export/_tests/slim.test.ts)
- [supabase/wgui-export/_tests/wgui-export.test.ts](../supabase/wgui-export/_tests/wgui-export.test.ts)
- [supabase/wgui-export/_wgui-export/connect-raw.ts](../supabase/wgui-export/_wgui-export/connect-raw.ts)
- [supabase/wgui-export/_wgui-export/content-package.ts](../supabase/wgui-export/_wgui-export/content-package.ts)
- [supabase/wgui-export/_wgui-export/slim.ts](../supabase/wgui-export/_wgui-export/slim.ts)
- [supabase/wgui-export/wgui-export-character-slim/index.ts](../supabase/wgui-export/wgui-export-character-slim/index.ts)
- [supabase/wgui-export/wgui-export-character/index.ts](../supabase/wgui-export/wgui-export-character/index.ts)
- [supabase/wgui-export/wgui-export-character/operations.worker.ts](../supabase/wgui-export/wgui-export-character/operations.worker.ts)
- [supabase/wgui-ext/_wgui-ext/foundry-combat-archive.ts](../supabase/wgui-ext/_wgui-ext/foundry-combat-archive.ts)
- [supabase/wgui-ext/_wgui-ext/key-auth.ts](../supabase/wgui-ext/_wgui-ext/key-auth.ts)
- [supabase/wgui-ext/_wgui-ext/shared.ts](../supabase/wgui-ext/_wgui-ext/shared.ts)
- [supabase/wgui-ext/wgui-ext-add-encounter-character/index.ts](../supabase/wgui-ext/wgui-ext-add-encounter-character/index.ts)
- [supabase/wgui-ext/wgui-ext-add-encounter-creature/index.ts](../supabase/wgui-ext/wgui-ext-add-encounter-creature/index.ts)
- [supabase/wgui-ext/wgui-ext-append-foundry-combat-archive/index.ts](../supabase/wgui-ext/wgui-ext-append-foundry-combat-archive/index.ts)
- [supabase/wgui-ext/wgui-ext-campaign-copy-permission/index.ts](../supabase/wgui-ext/wgui-ext-campaign-copy-permission/index.ts)
- [supabase/wgui-ext/wgui-ext-campaign-owner-email/index.ts](../supabase/wgui-ext/wgui-ext-campaign-owner-email/index.ts)
- [supabase/wgui-ext/wgui-ext-copy-campaign/index.ts](../supabase/wgui-ext/wgui-ext-copy-campaign/index.ts)
- [supabase/wgui-ext/wgui-ext-ensure-public-user/index.ts](../supabase/wgui-ext/wgui-ext-ensure-public-user/index.ts)
- [supabase/wgui-ext/wgui-ext-find-campaign-characters/index.ts](../supabase/wgui-ext/wgui-ext-find-campaign-characters/index.ts)
- [supabase/wgui-ext/wgui-ext-find-campaign-notes/index.ts](../supabase/wgui-ext/wgui-ext-find-campaign-notes/index.ts)
- [supabase/wgui-ext/wgui-ext-find-encounter/index.ts](../supabase/wgui-ext/wgui-ext-find-encounter/index.ts)
- [supabase/wgui-ext/wgui-ext-find-key-campaigns/index.ts](../supabase/wgui-ext/wgui-ext-find-key-campaigns/index.ts)
- [supabase/wgui-ext/wgui-ext-join-campaign/index.ts](../supabase/wgui-ext/wgui-ext-join-campaign/index.ts)
- [supabase/wgui-ext/wgui-ext-list-key-characters/index.ts](../supabase/wgui-ext/wgui-ext-list-key-characters/index.ts)
- [supabase/wgui-ext/wgui-ext-patch-campaign-notes/index.ts](../supabase/wgui-ext/wgui-ext-patch-campaign-notes/index.ts)
- [supabase/wgui-ext/wgui-ext-patch-encounter-combatant/index.ts](../supabase/wgui-ext/wgui-ext-patch-encounter-combatant/index.ts)
- [supabase/wgui-ext/wgui-ext-patch-encounter-dice/index.ts](../supabase/wgui-ext/wgui-ext-patch-encounter-dice/index.ts)
- [supabase/wgui-ext/wgui-ext-patch-party/index.ts](../supabase/wgui-ext/wgui-ext-patch-party/index.ts)
- [supabase/wgui-ext/wgui-ext-remove-encounter-character/index.ts](../supabase/wgui-ext/wgui-ext-remove-encounter-character/index.ts)
- [supabase/wgui-ext/wgui-ext-remove-encounter-combatant/index.ts](../supabase/wgui-ext/wgui-ext-remove-encounter-combatant/index.ts)
- [supabase/wgui-ext/wgui-ext-roll-initiative/index.ts](../supabase/wgui-ext/wgui-ext-roll-initiative/index.ts)
- [supabase/wgui-ext/wgui-ext-save-encounter/index.ts](../supabase/wgui-ext/wgui-ext-save-encounter/index.ts)
- [supabase/wgui-foundry-combat-archive.sql](../supabase/wgui-foundry-combat-archive.sql)
- [tactics-mcp/docs/focus-spells.md](../tactics-mcp/docs/focus-spells.md)
- [tactics-mcp/docs/mcp-client-guide.md](../tactics-mcp/docs/mcp-client-guide.md)
- [tactics-mcp/docs/mcp-tool-directory-95.md](../tactics-mcp/docs/mcp-tool-directory-95.md)
- [tactics-mcp/docs/mcp-tool-directory-new-28.md](../tactics-mcp/docs/mcp-tool-directory-new-28.md)
- [tactics-mcp/docs/mcp-tool-directory.md](../tactics-mcp/docs/mcp-tool-directory.md)
- [tactics-mcp/docs/tool-endpoint-map.md](../tactics-mcp/docs/tool-endpoint-map.md)
- [tactics-mcp/plugin/skills/encounters/SKILL.md](../tactics-mcp/plugin/skills/encounters/SKILL.md)
- [tactics-mcp/src/catalog.ts](../tactics-mcp/src/catalog.ts)
- [tactics-mcp/src/foundry-shop-lookup.ts](../tactics-mcp/src/foundry-shop-lookup.ts)
- [tactics-mcp/src/homebrew-catalog.ts](../tactics-mcp/src/homebrew-catalog.ts)
- [tactics-mcp/src/server.ts](../tactics-mcp/src/server.ts)
- [tactics-mcp/src/shops-generate.ts](../tactics-mcp/src/shops-generate.ts)
- [tactics-mcp/src/shops-http.ts](../tactics-mcp/src/shops-http.ts)
- [tactics-mcp/src/shops-tools.ts](../tactics-mcp/src/shops-tools.ts)
- [tactics-mcp/src/shops.ts](../tactics-mcp/src/shops.ts)
- [tactics-mcp/src/supabase-reader.ts](../tactics-mcp/src/supabase-reader.ts)
- [tactics-mcp/test/shops-tools.test.ts](../tactics-mcp/test/shops-tools.test.ts)
- [tactics-mcp/tsconfig.json](../tactics-mcp/tsconfig.json)
- [tsconfig.path.json](../tsconfig.path.json)
- [vite.config.ts](../vite.config.ts)

### 17.2 Selected source-level declaration index

| Source | Named functions / entry points |
| --- | --- |
| [operations.main.ts](../src/process/operations/operations.main.ts) | initWorkers, execInWorker, executeOperations, runExecuteOperations |
| [operation-controller.ts](../src/process/operations/operation-controller.ts) | recordInPackage, defineSelectionTree, _executeOps, _executeCharacterOperations, _executeCreatureOperations, mergeOperationResults, limitBoostOptions, getTotalClassOperations, getClassOperations, getClassSkillTrainingsNum, getClassSkillTrainings, getAdjustedAncestryOperations, getExtendedAncestryOperations, addedAncestryLanguages, getAncestrySections |
| [operation-runner.ts](../src/process/operations/operation-runner.ts) | hideNotification, showNotification, displayError, runOperations, runSelect, updateVariables, isTrainedInAdjValue, runAdjValue, runSetValue, clearPendingBinds, resolvePendingBinds, runBindValue, runCreateValue, runAddBonusToValue, runGiveAbilityBlock, runGiveLanguage, runGiveItem, runGiveTrait, runGiveSpell, runGiveSpellSlot, runDefineCastingSource, runInjectSelectOption, runInjectText, runSendNotification, runRemoveAbilityBlock, runRemoveLanguage, runRemoveSpell, runConditional |
| [phase1-builder-character.ts](../src/pages/phase1/phase1-builder-character.ts) | firstRecord, sourceIds, useDebouncedCharacter, opsHash, saveBody, usePhase1BuilderCharacter |
| [phase1-api.ts](../src/pages/phase1/phase1-api.ts) | messageFromPayload, edgeErrorDetail, phase1Request, savePhase1Encounter, isMissingEdgeFunction, ensurePhase1PublicUser, joinByKeyWithStockCalls, joinPhase1CharacterByKey, asRecordList, sameUserId, numericId, campaignIdOf, encounterBelongsToCampaign, ownCharacterIds, combatantCharacterId, encounterIncludesOwnCharacter, encounterPlayerVisibleFlag, encounterHasPlayerCharacter, encounterListedForPlayers, gmEncounterShownToPlayers, encounterMasksCombatants, visibleCampaignEncounters, findCharacterList, jwtExpired, usableAccessToken, loadPhase1Campaigns, loadPhase1CampaignPlayers, loadPhase1SheetCharacter, loadCampaignCopyPermission, setCampaignCopyPermission, loadEncountersForCampaignCopy, loadPhase1CampaignEncounters |
| [shops-generate.ts](../src/pages/launcher/shops-generate.ts) | raritiesForSettlement, activeShopRarities, shopCeiling, levelSpan, levelWeights, levelProfiles, traitNames, hasLabel, shopGroup, usageText, weaponGroup, mentionsWord, isAmmunition, isBasicGood, matchesPreset, sellable, isConsumable, categoryWeight, pickOne, rollInt, formulaCopper, copperPrice, isShopFormula, shelfFromLabels, shopShelf, groupShopStock, shopLineQuantity, matchesShop, inBand, listShopPool, stockQuantity, toLine, stockShop, asShopLine, formatShopPrice, parseOffer, priceAsGp, offerCopper, copperAsGp, formatCopperOffer, formatShopOffer |
| [shops-export.ts](../src/pages/launcher/shops-export.ts) | loadShopFoundryLookup, foundryItemSlug, abbreviatedShopName, sanitizeShopFolderNote, shopFolderLabel, shopFoundryManifest, shopNameKey, shopNameKeys, foundryItemsByName, foundryNameMatch, shopCatalogMatch, customShopItem, shopStockFoundryManifest, proseWithLinks, contentLinkRefs, cardKey, asContentType, recordTexts, recordTitle, recordMeta, itemMeta, escapeHtml, formatInline, formatChunk, renderProse, collectShopCards, shopExportHtml |
| [MCP server.ts](../tactics-mcp/src/server.ts) | scopeForTool, createTacticsMcpServer |

### 17.3 Browser RequestTypeSchema endpoint list

From [requests.ts](../src/schemas/requests.ts). Names are the browser's request enumeration; other routes can exist independently.

- Identity, account, groups and integrations: upload-public-file, handle-patreon-redirect, search-data, gm-add-to-group, gm-remove-from-group, gm-regenerate-code, gm-users-in-group, get-user, update-user, delete-user, open-ai-request.
- Catalog reads/writes: find-content-source, create-content-source, delete-content, find-trait, create-trait, create-ability-block, find-ability-block, create-ancestry, find-ancestry, create-background, find-background, create-class, find-class, create-archetype, find-archetype, create-versatile-heritage, find-versatile-heritage, create-class-archetype, find-class-archetype, create-item, find-item, create-language, find-language, create-creature, find-creature, create-spell, find-spell.
- Characters: create-character, find-character, update-character.
- Content update and search: create-content-update, find-content-update, get-content-source-stats, get-content-versions, vector-db-populate-collection, vector-db-query-collection.
- Campaign/encounter stock: find-encounter, create-encounter, find-campaign, create-campaign, reset-campaign-key, remove-from-campaign.
- Extensions: wgui-ext-find-encounter, wgui-ext-find-campaign-characters, wgui-ext-ensure-public-user, wgui-ext-join-campaign, wgui-ext-patch-encounter-dice, wgui-ext-patch-encounter-combatant, wgui-ext-add-encounter-character, wgui-ext-add-encounter-creature, wgui-ext-remove-encounter-character, wgui-ext-remove-encounter-combatant, wgui-ext-roll-initiative, wgui-ext-campaign-owner-email, wgui-ext-patch-campaign-notes, wgui-ext-find-campaign-notes.
- Additional discovered extensions outside this enumeration: wgui-ext-save-encounter, wgui-ext-list-key-characters, wgui-ext-find-key-campaigns, wgui-ext-patch-party, wgui-ext-copy-campaign, wgui-ext-campaign-copy-permission, wgui-ext-append-foundry-combat-archive, wgui-export-character, wgui-export-character-slim.


## 18. Complete connected MCP tool contracts (118)

Generated from the connected WGUI tool descriptions on 2026-11-28. These are external MCP-facing contracts, not necessarily direct edge request bodies. Schemas below preserve required/optional arguments, limits, and enum values. Return type `unknown` reflects connector declaration, not an assertion that runtime responses are unstructured. Do not paste real credentials into examples. All tools are numbered once for auditability.

### Shops and publishing

#### 1. `search_foundry_shop_items`

Searches the active Foundry-backed item source. Use each result's wgId as the item id when adding stock, and include source=foundry; unresolved and missing mappings are never returned.

```ts
search_foundry_shop_items(args: {
q?: string,
limit?: integer, // minimum: 1, maximum: 200
formulas?: boolean,
}): Promise<unknown>;
```

#### 2. `list_shops`

Owned shop folders and entries. List rows omit stock descriptions.

```ts
list_shops(args: object): Promise<unknown>;
```

#### 3. `get_shop`

One owned shop draft, including stock and line keys. shopUrl is the owner page (/shops?id=). publicUrl is the share page (/shops/s/{token}) when the shop is published, otherwise null.

```ts
get_shop(args: { shopId: string }): Promise<unknown>;
```

#### 4. `get_published_shop`

Published snapshot from syndicated_public by public token.

```ts
get_published_shop(args: { token: string }): Promise<unknown>;
```

#### 5. `search_shop_catalog`

Searches the selected shop item source: wanderers-guide, pf2e, foundry, or both (WG+PF2E). Foundry is a source filter, not a separate shop type. Each hit includes source.

```ts
search_shop_catalog(args: { q?: string, source?: "wanderers-guide" | "pf2e" | "foundry" | "both" }): Promise<unknown>;
```

#### 6. `create_shop`

Creates one saved shop. sources selects the allowed item sources (wanderers-guide, pf2e, and/or foundry); generate true (default) stocks only from those sources. Foundry is not a separate shop type. The result includes shopUrl, the owner page to open.

```ts
create_shop(args: {
name: string,
parentId?: string | null,
generate?: boolean,
preset?: "general" | "magic" | "alchemical" | "ammo" | "gadget" | "armorer" | "blacksmith" | "gunsmith" | "jeweler" | "lost" | "tailor" | "potion" | "materials" | "tattoo" | "runes",
settlement?: "village" | "town" | "city" | "metro10" | "metro13" | "metro16" | "metro20",
size?: integer, // minimum: 1, maximum: 500
sources?: Array<"wanderers-guide" | "pf2e" | "foundry">,
rarities?: Array<"COMMON" | "UNCOMMON" | "RARE" | "UNIQUE">,
books?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
markup?: number,
style?: "default" | "homebrew-v3",
description?: string,
campaignId?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | null
,
}): Promise<unknown>;
```

#### 7. `create_foundry_shop`

Creates one saved shop whose stock is exactly the given active Foundry equipment rows. Pass each wgId from search_foundry_shop_items. A row whose Foundry level differs from the Wanderer's Guide catalog level is rejected.

```ts
create_foundry_shop(args: {
name: string,
// minItems: 1
items: Array<
{
wgId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
quantity?: integer, // minimum: 1, maximum: 9007199254740991
price?: string,
}
>,
parentId?: string | null,
preset?: "general" | "magic" | "alchemical" | "ammo" | "gadget" | "armorer" | "blacksmith" | "gunsmith" | "jeweler" | "lost" | "tailor" | "potion" | "materials" | "tattoo" | "runes",
settlement?: "village" | "town" | "city" | "metro10" | "metro13" | "metro16" | "metro20",
markup?: number,
style?: "default" | "homebrew-v3",
description?: string,
campaignId?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | null
,
}): Promise<unknown>;
```

#### 8. `create_shop_folder`

Root folder for organizing saved shops.

```ts
create_shop_folder(args: { name: string }): Promise<unknown>;
```

#### 9. `update_shop`

Rename and patch one shop, including campaignId, books, sources, and markup. sources may include wanderers-guide, pf2e, and/or foundry.

```ts
update_shop(args: {
shopId: string,
name?: string,
description?: string,
markup?: number,
style?: "default" | "homebrew-v3",
preset?: "general" | "magic" | "alchemical" | "ammo" | "gadget" | "armorer" | "blacksmith" | "gunsmith" | "jeweler" | "lost" | "tailor" | "potion" | "materials" | "tattoo" | "runes",
settlement?: "village" | "town" | "city" | "metro10" | "metro13" | "metro16" | "metro20",
parentId?: string | null,
campaignId?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | null
,
sources?: Array<"wanderers-guide" | "pf2e" | "foundry">,
books?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
rarities?: Array<"COMMON" | "UNCOMMON" | "RARE" | "UNIQUE">,
size?: integer, // minimum: 1, maximum: 500
}): Promise<unknown>;
```

#### 10. `resize_shop`

Regenerates stock to size (1–500), down-weighting the previous lines.

```ts
resize_shop(args: {
shopId: string,
size: integer, // minimum: 1, maximum: 500
}): Promise<unknown>;
```

#### 11. `add_shop_item`

Appends catalog items without replacing the rest of the stock. Pass items for several refs in one call, or source plus itemId for one. set_shop_stock replaces the whole inventory.

```ts
add_shop_item(args: {
shopId: string,
source?: "wanderers-guide" | "pf2e" | "foundry",
itemId?: integer, // minimum: -9007199254740991, maximum: 9007199254740991
quantity?: integer, // minimum: 1, maximum: 9007199254740991
price?: string,
formula?: boolean,
items?: Array<
{
source: "wanderers-guide" | "pf2e" | "foundry",
id?: integer, // minimum: -9007199254740991, maximum: 9007199254740991
itemId?: integer, // minimum: -9007199254740991, maximum: 9007199254740991
quantity?: integer, // minimum: 1, maximum: 9007199254740991
price?: string,
description?: string,
formula?: boolean,
}
>,
}): Promise<unknown>;
```

#### 12. `update_shop_item`

Sets quantity and/or price on a stock line. key is wanderers-guide:{id}, pf2e:{id}, or with :formula.

```ts
update_shop_item(args: {
shopId: string,
key: string,
quantity?: integer, // minimum: 1, maximum: 9007199254740991
price?: string,
}): Promise<unknown>;
```

#### 13. `remove_shop_item`

Removes a stock line by key.

```ts
remove_shop_item(args: { shopId: string, key: string }): Promise<unknown>;
```

#### 14. `set_shop_stock`

Replaces stock from catalog refs, or regenerates when generate is true. Refs are source plus id so descriptions stay off the MCP body.

```ts
set_shop_stock(args: {
shopId: string,
generate?: boolean,
size?: integer, // minimum: 1, maximum: 500
sources?: Array<"wanderers-guide" | "pf2e" | "foundry">,
rarities?: Array<"COMMON" | "UNCOMMON" | "RARE" | "UNIQUE">,
books?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
items?: Array<
{
source: "wanderers-guide" | "pf2e" | "foundry",
id: integer, // minimum: -9007199254740991, maximum: 9007199254740991
quantity?: integer, // minimum: 1, maximum: 9007199254740991
price?: string,
description?: string,
formula?: boolean,
}
>,
}): Promise<unknown>;
```

#### 15. `move_shop`

Moves an entry into a root folder, or to the library root when parentId is null.

```ts
move_shop(args: { shopId: string, parentId: string | null }): Promise<unknown>;
```

#### 16. `delete_shop`

Deletes an owned shop or folder.

```ts
delete_shop(args: { shopId: string }): Promise<unknown>;
```

#### 17. `publish_shop`

Publishes the draft snapshot. Calling again refreshes the public snapshot and keeps the token. shopUrl is the owner page. publicUrl is the share link to give other people.

```ts
publish_shop(args: { shopId: string }): Promise<unknown>;
```

#### 18. `unpublish_shop`

Clears the published flag. The public token stays on the row.

```ts
unpublish_shop(args: { shopId: string }): Promise<unknown>;
```

### Profile, membership and encounter commands

#### 19. `get_profile`

Returns the Supabase user id for this token. No view argument.

```ts
get_profile(args: object): Promise<unknown>;
```

#### 20. `ensure_public_user`

Create the caller's public_user row when sign-in succeeded but campaign or character creation says the user was not found. Idempotent: an existing profile is returned unchanged. Call this before create-campaign or create-character only after that missing-profile error. It does not create a campaign or a character.

```ts
ensure_public_user(args: object): Promise<unknown>;
```

#### 21. `join_campaign`

Attach one character the caller owns to a campaign using the GM's join key. Use the character's numeric id, not an encounter combatant id. The key is checked and then discarded; never repeat the key in your reply. If the character is already in that campaign, the call reports already=true and does not write again. A wrong key or a character owned by someone else fails without revealing which campaigns exist.

```ts
join_campaign(args: {
// Numeric id of a character this account owns.
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
// Campaign join key from the GM. Do not echo it back.
joinKey: string,
}): Promise<unknown>;
```

#### 22. `get_campaign_owner_contacts`

Email and display name for campaign owners the caller already shares a campaign with, including the caller. Pass at most 24 user ids from campaign rows you already loaded. Ids the caller does not play with are omitted, not reported as errors, so an empty list does not mean the id is invalid. Do not use this to look up arbitrary accounts.

```ts
get_campaign_owner_contacts(args: {
// Owner user ids from campaigns the caller already belongs to.
userIds: string[], // maxItems: 24
}): Promise<unknown>;
```

#### 23. `patch_encounter_dice`

Write only the encounter dice tray (diceRollState) and dice log (diceRollLog). Read get_dice_log first. A GM replacement overwrites whichever field you send, so include every log row you intend to keep. A player may add, edit, or drop only log rows they started, and may change the tray title, DC, stat, and results; side and challenge stay as the GM set them. This does not change initiative, HP, conditions, or the roster. Send at least one of the two fields.

```ts
patch_encounter_dice(args: {
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
// Full tray for a GM. Players may set title, dc, stat, and results.
diceRollState?: { [key: string]: any } | null,
// Full log for a GM. Each row needs title and entries; entries use name, ally, calculation, and total. Players send only their own rows plus the ones they are keeping.
diceRollLog?: Array<
{
id?: string,
title: string,
dc?: number,
defaultStat?: string,
initiated_by_user_id?: string,
entries: { name: string, ally: boolean, calculation: string, total: number }[], // minItems: 1
}
>,
}): Promise<unknown>;
```

#### 24. `add_encounter_combatant`

GM adds one combatant. characterId calls wgui-ext-add-encounter-character (a PC already in the campaign). creatureId calls wgui-ext-add-encounter-creature (a catalog or homebrew creature from wgui_ext_hb_find_creature). Not both. ally applies only to creatures and defaults to false. Does not edit the character sheet. Only the campaign GM.

```ts
add_encounter_combatant(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
// Numeric id of a PC joined to this campaign.
characterId?: integer, // maximum: 9007199254740991, exclusiveMinimum: 0
// Numeric creature id from wgui_ext_hb_find_creature.
creatureId?: integer, // maximum: 9007199254740991, exclusiveMinimum: 0
// Creature side. True is an ally. Defaults to false. Ignored for a PC.
ally?: boolean,
// From get_encounter or the previous write. Omit to use the revision at call time. A stale value returns ENCOUNTER_REVISION_CONFLICT.
encounterRevision?: integer, // minimum: 0, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 25. `remove_encounter_combatant`

GM removes one PC, creature, or hazard by combatant id via wgui-ext-remove-encounter-combatant. wgui-ext-remove-encounter-character removes PCs only and is not used here. Does not delete the character, the catalog creature, or the campaign membership. Only the campaign GM.

```ts
remove_encounter_combatant(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
// Encounter combatant id from list_combatants, not a character or creature catalog id.
combatantId: string,
// From get_encounter or the previous write. Omit to use the revision at call time. A stale value returns ENCOUNTER_REVISION_CONFLICT.
encounterRevision?: integer, // minimum: 0, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 26. `patch_encounter_combatant`

GM sets initiative, current HP, temp HP, or conditions on one encounter combatant via wgui-ext-patch-encounter-combatant. Send at least one field. conditions replaces that combatant's encounter conditions. Initiative here is a number, not a roll; use roll_initiative to roll. HP and conditions are stored on the encounter row. A PC that was only linked by id has no encounter HP to edit. This does not change the character sheet. Only the campaign GM.

```ts
patch_encounter_combatant(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
// Encounter combatant id from list_combatants, not a character or creature catalog id.
combatantId: string,
// Set the initiative total, or null to clear it.
initiative?: number | null,
// Current HP on the encounter row.
hpCurrent?: number | null,
// Temp HP on the encounter row.
hpTemp?: number | null,
// Full condition list for this combatant. Null clears it.
conditions?: { name: string, value?: number }[] | null,
// From get_encounter or the previous write. Omit to use the revision at call time. A stale value returns ENCOUNTER_REVISION_CONFLICT.
encounterRevision?: integer, // minimum: 0, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 27. `roll_initiative`

GM rolls initiative via wgui-ext-roll-initiative. Each roll is a server d20 plus bonus (use the combatant's perception modifier; combatantIds and the roll-everyone shorthand use +0). scope empty fills combatants with no initiative; scope all rerolls the ones you list. The reply names each combatant and returns rollBatch, which counts initiative logs and is not the combat round. A repeated clientRequestId returns the earlier log row and does not roll again. To set a number without rolling, use patch_encounter_combatant. Only the campaign GM.

```ts
roll_initiative(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
// empty (default) fills missing initiative. all rerolls the listed combatants.
scope?: "empty" | "all",
// minItems: 1
rolls?: Array<
{
combatantId: string,
// Modifier added to the d20, usually Perception.
bonus: number,
// Label stored on the roll, such as Perception.
source?: string,
}
>,
// Roll these combatants at +0. Do not send rolls as well.
combatantIds?: string[], // minItems: 1
// Retry token. The same id returns the original roll.
clientRequestId?: string,
// From get_encounter or the previous write. Omit to use the revision at call time. A stale value returns ENCOUNTER_REVISION_CONFLICT.
encounterRevision?: integer, // minimum: 0, maximum: 9007199254740991
}): Promise<unknown>;
```

### Campaign and encounter reads / management

#### 28. `list_campaign_characters`

Every PC in a campaign the caller belongs to, the same roster as wgui-ext-find-campaign-characters. Use this for the party list, not list_pcs, which is only the characters placed in one encounter. Returns id, name, level, ancestry, and class. For the compiled character file, call export_character.

```ts
list_campaign_characters(args: {
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 29. `export_character`

Export a character as JSON or PDF. JSON is the slim file by default (wgui-export-character-slim: everything the Foundry importer reads, without the all_spells / all_traits catalog); pass detail "full" for the complete WG v4 file (about 4 MB). Use the character's numeric id from list_campaign_characters. The caller must own the character, or be the campaign GM. Do not use it for encounter creatures.

```ts
export_character(args: {
// Numeric character id, not an encounter combatant id.
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
// Export format. Defaults to JSON.
format?: "json" | "pdf", // default: "json"
// JSON only. slim (default) omits the content catalog; full is the complete WG export.
detail?: "slim" | "full", // default: "slim"
}): Promise<unknown>;
```

#### 30. `list_encounters`

Campaign fights from the same membership check as wgui-ext-find-encounter. Returns encounter id, name, and combatant count. Pass one of those ids to get_encounter.

```ts
list_encounters(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 31. `get_encounter`

Name, round, difficulty, XP, and encounterRevision for one encounter. Pass encounterRevision to a later roster or initiative write when other people may be editing the fight.

```ts
get_encounter(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 32. `list_pcs`

Every PC fighting, on the bench, or down, with current HP.

```ts
list_pcs(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 33. `list_combatants`

Initiative, defenses, conditions, and current HP for every combatant.

```ts
list_combatants(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 34. `list_roster_edges`

PCs on the bench or down, with current HP.

```ts
list_roster_edges(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 35. `get_round_log`

Round log lines for the encounter.

```ts
get_round_log(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 36. `get_dice_log`

Shared dice tray and dice log for one encounter, the read side of wgui-ext-patch-encounter-dice. diceState is the current check. diceLog is the saved rolls. To change them, call patch_encounter_dice with the full fields you intend to keep.

```ts
get_dice_log(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 37. `get_stat_block`

Current HP, defenses, senses, speeds, and ability modifiers.

```ts
get_stat_block(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
combatantId: string,
}): Promise<unknown>;
```

#### 38. `list_ability_groups`

Weapon attacks, feats with actions, basic actions, skill actions, speciality basics, exploration, and downtime, with counts.

```ts
list_ability_groups(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
combatantId: string,
}): Promise<unknown>;
```

#### 39. `get_abilities`

Entries in one ability group: name, action cost, traits, and description.

```ts
get_abilities(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
combatantId: string,
group: string,
}): Promise<unknown>;
```

#### 40. `get_feats`

Class, ancestry, general, and other feats. Optional section filter.

```ts
get_feats(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
combatantId: string,
section?: "class" | "ancestry" | "general" | "other",
}): Promise<unknown>;
```

#### 41. `get_class_features`

Class features with name and level.

```ts
get_class_features(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
combatantId: string,
}): Promise<unknown>;
```

#### 42. `get_skills`

Skill name, modifier, and proficiency.

```ts
get_skills(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
combatantId: string,
}): Promise<unknown>;
```

#### 43. `get_spells`

Tradition, rank, and spent slots from the encounter.

```ts
get_spells(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
combatantId: string,
}): Promise<unknown>;
```

#### 44. `get_character`

Inventory, notes, details, and log for a PC. A creature id is not found.

```ts
get_character(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
combatantId: string,
}): Promise<unknown>;
```

#### 45. `get_monster`

Inventory, notes, details, and log for a creature. A PC id is not found.

```ts
get_monster(args: {
// Required. Only gm is accepted.
view: "gm",
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
combatantId: string,
}): Promise<unknown>;
```

#### 46. `list_campaigns`

Campaigns this account owns, via find-campaign({ user_id }). Join keys are omitted.

```ts
list_campaigns(args: object): Promise<unknown>;
```

#### 47. `get_campaign`

One campaign this account owns, via find-campaign({ id }). Same art fields as the campaign art tool (image_url, image_focus_y, isOwner) plus description, notes, and meta_data. A blank image_url is null. A missing image_focus_y is null (the sheet displays that as 30). Join keys are omitted. A missing campaign is NOT_FOUND. A campaign owned by someone else is CAMPAIGN_FORBIDDEN, including when find-campaign still returns the row. PR #20's get_campaign did not grant access to campaign members; this tool stays owner-only.

```ts
get_campaign(args: {
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 48. `get_campaign_notes`

Reads campaign note pages through wgui-ext-find-campaign-notes. The GM receives every page. A member receives pages marked shared. Each page includes its index and name. Use the index and name with patch_campaign_notes. This does not return the rest of the campaign row.

```ts
get_campaign_notes(args: {
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 49. `patch_campaign_notes`

Updates one campaign note page through wgui-ext-patch-campaign-notes. Send pageIndex and the current page name from get_campaign_notes, plus contents and any metadata you are changing. Other pages and other notes fields stay as stored. A player may change contents only on a page that is already shared. This does not send the rest of the notes.

```ts
patch_campaign_notes(args: {
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
pageIndex: integer, // minimum: 0, maximum: 9007199254740991
pageName: string,
contents?: any,
name?: string,
icon?: string,
color?: string,
shared?: boolean,
}): Promise<unknown>;
```

#### 50. `add_campaign_note`

Appends one campaign note page through wgui-ext-patch-campaign-notes. Existing pages and other notes fields stay as stored. Only the GM can add a page. contents is the page body. shared marks the page visible to players.

```ts
add_campaign_note(args: {
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
name: string,
contents: any,
icon?: string,
color?: string,
shared?: boolean,
}): Promise<unknown>;
```

#### 51. `create_campaign`

Creates a campaign with stock create-campaign. The caller is the owner. Same defaults as the Phase 1 campaign page. Call ensure_public_user first if create-campaign says the user was not found.

```ts
create_campaign(args: { name?: string, description?: string, notes?: any, meta_data?: { [key: string]: any } }): Promise<unknown>;
```

#### 52. `update_campaign`

Updates name, description, notes, and/or meta_data on a campaign this account owns. meta_data is merged so keys such as image_url from set_campaign_art are kept unless you send a replacement. Posts the existing row to create-campaign (there is no update-campaign). Does not change the join key. To change one note page, use patch_campaign_notes or add_campaign_note. Sending notes here replaces the notes object and is limited by the request size.

```ts
update_campaign(args: {
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
name?: string,
description?: string,
notes?: any,
meta_data?: { [key: string]: any },
}): Promise<unknown>;
```

#### 53. `create_encounter`

Creates an encounter with stock create-encounter. Omit campaignId for a standalone encounter owned by the caller (campaign_id null, same as the Phase 1 encounters page). Pass campaignId to file it under a campaign this account owns.

```ts
create_encounter(args: {
name?: string,
description?: string,
campaignId?: integer, // minimum: -9007199254740991, maximum: 9007199254740991
meta_data?: { [key: string]: any },
}): Promise<unknown>;
```

#### 54. `update_encounter`

Updates name, description, and/or meta_data on an encounter this account owns. Description is stored on meta_data.description. The encounter table has no notes column, so there is no notes argument. meta_data is merged so dice logs and other keys stay unless you send a replacement. Saves only changed fields with an encounter revision check. Does not change campaign_id; use set_encounter_campaign to attach or detach. An encounter the caller cannot see is NOT_FOUND because find-encounter hides it.

```ts
update_encounter(args: {
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
name?: string,
description?: string,
meta_data?: { [key: string]: any },
}): Promise<unknown>;
```

#### 55. `set_encounter_campaign`

Attach a standalone encounter this account owns to a campaign this account owns, or detach it (campaignId null) so it is standalone again. Saves only campaign_id with an encounter revision check.

```ts
set_encounter_campaign(args: {
encounterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
campaignId:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | null
,
}): Promise<unknown>;
```

### Character builder

#### 56. `create_character`

Creates a character row with create-character. Returns id and updated_at.

```ts
create_character(args: {
name?: string,
level?: integer, // minimum: 1, maximum: 20
}): Promise<unknown>;
```

#### 57. `get_character_row`

Reads a character with find-character. The encounter tool get_character is a different call. full returns the row.

```ts
get_character_row(args: {
id?: integer, // minimum: -9007199254740991, maximum: 9007199254740991
user_id?: string,
campaignId?: integer, // minimum: -9007199254740991, maximum: 9007199254740991
full?: boolean,
}): Promise<unknown>;
```

#### 58. `set_books`

Adds or removes content source ids on content_sources.enabled and saves with expected_updated_at. Later catalog calls use this list.

```ts
set_books(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
add?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
remove?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
}): Promise<unknown>;
```

#### 59. `list_options`

One catalog read. kind selects the find-* function. content_sources defaults to the character's enabled books.

```ts
list_options(args: {
kind: "class" | "ancestry" | "background" | "class-archetype" | "archetype" | "versatile-heritage" | "ability-block" | "spell" | "item" | "language" | "trait" | "content-source",
characterId?: integer, // minimum: -9007199254740991, maximum: 9007199254740991
content_sources?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
id?: integer, // minimum: -9007199254740991, maximum: 9007199254740991
name?: string,
full?: boolean,
}): Promise<unknown>;
```

#### 60. `set_identity`

Writes details.ancestry, details.background, or details.class from a list_options id, clears the child selection keys the builder clears, and reruns character operations.

```ts
set_identity(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
slot: "ancestry" | "background" | "class",
optionId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 61. `list_open_choices`

Runs character operations and returns unfilled selects: stored selection key, kind, remaining, already, and legal options. Pass that key to choose_many (batch the picks you can decide now) or choose.

```ts
list_open_choices(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 62. `choose`

Writes or changes one option id in a selection key, reruns character operations, reopens dependent choices, and saves the builder fields. An id that is not legal for that choice is rejected before the save. When you already know several picks, call choose_many once instead of choose repeatedly.

```ts
choose(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
choiceId: string,
optionId: string,
}): Promise<unknown>;
```

#### 63. `choose_many`

Batch version of choose: applies an ordered list of { choiceId, optionId } picks to one character in a single call and saves once. Guidance, not a rule; you decide the grouping: batch every pick you can already decide from the open list into one call. Start a new batch only when the next picks depend on choices the previous batch opened (a class feat's sub-choices, skill increases after training). A level-5 build typically takes about 5-7 batches. Use the openChoices this returns instead of calling list_open_choices again. Use choose for a one-off correction. Picks run in order against the character as updated by the earlier picks, so a later pick may answer a dependent choice an earlier pick opened. Each pick is validated exactly like choose. Default (atomic false): legal picks are saved and illegal ones are reported per pick with a code and reason; a failed pick changes nothing. atomic true saves nothing unless every pick is legal; use it only when the picks must succeed together. Returns per-pick results, applied/failed counts, the saved row summary, and the remaining open choices (same shape as list_open_choices). If a save returns saveOutcome=unknown, reload the character and list_open_choices before retrying; do not assume the write failed or replay the batch blindly.

```ts
choose_many(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
picks: { choiceId: string, optionId: string }[], // maxItems: 50
atomic?: boolean,
}): Promise<unknown>;
```

#### 64. `initialize_character`

Sets current HP and focus points to the calculated maximum for a character the caller owns. Call this after a new character's builder choices are finished; create_character leaves hp_current at 1, focus_point_current at 0, and meta_data.reset_hp true. choose, choose_many, and set_identity do not change those values. Without rest, a character whose reset_hp is already false is left unchanged, including one that is at 1 HP with no focus left. rest true refills an already-played character. A successful fill sets reset_hp false.

```ts
initialize_character(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
rest?: boolean,
}): Promise<unknown>;
```

#### 65. `delete_character`

Deletes a character the caller owns by posting { id, type: character } to delete-content. Another user's user_id is CHARACTER_FORBIDDEN and nothing is deleted.

```ts
delete_character(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
}): Promise<unknown>;
```

### Spells and inventory

#### 66. `list_spell_options`

Legal spells for one casting source: the source's tradition, rank 0 (cantrips) up to the character's highest rank, from the common core plus the character's enabled books. Common only unless includeUncommon. Returns the source name, type, tradition, and max_rank.

```ts
list_spell_options(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
source?: string,
rank?: integer, // minimum: 0, maximum: 10
name?: string,
includeUncommon?: boolean,
}): Promise<unknown>;
```

#### 67. `add_spell`

Adds { spell_id, rank, source } to spells.list, the same entry Manage Spells writes (repertoire, spellbook, or known list). With prepare, also fills the first empty prepared slot of that rank for a prepared source. Rejects unknown ids, off-tradition spells, and illegal ranks.

```ts
add_spell(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
spellId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
rank: integer, // minimum: 0, maximum: 10
source?: string,
prepare?: boolean,
}): Promise<unknown>;
```

#### 68. `remove_spell`

Removes a spell from spells.list for one source and clears it from that source's prepared slots. rank limits the removal to one rank.

```ts
remove_spell(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
spellId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
rank?: integer, // minimum: 0, maximum: 10
source?: string,
}): Promise<unknown>;
```

#### 69. `set_spells`

Replaces one casting source's spells.list entries with list, and for a prepared source its prepared slots with prepared (one entry per slot). Entries for other sources, focus points, and innate casts are kept. Every id is validated before the save; nothing is written if any entry fails.

```ts
set_spells(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
source?: string,
list?: Array<
{
spellId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
rank: integer, // minimum: 0, maximum: 10
}
>,
prepared?: Array<
{
spellId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
rank: integer, // minimum: 0, maximum: 10
}
>,
}): Promise<unknown>;
```

#### 70. `add_inventory_item`

Adds a catalog item (list_options kind item) to inventory.items the way the sheet's Add Items modal does: new uuid, hp reset, default container contents for kits and packs. isFormula true adds it to the formula book instead. quantity sets meta_data.quantity. containerId puts it inside an existing container's container_contents. Saves with expected_updated_at.

```ts
add_inventory_item(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
itemId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
isFormula?: boolean,
quantity?: integer, // minimum: 1, maximum: 9007199254740991
containerId?: string,
}): Promise<unknown>;
```

#### 71. `remove_inventory_item`

Removes one inventory entry by its inventory id (from add_inventory_item or the items list), from the top level and from any container, the way the sheet's delete does.

```ts
remove_inventory_item(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
inventoryItemId: string,
}): Promise<unknown>;
```

#### 72. `set_inventory_item`

Updates is_equipped and/or is_invested on an existing inventory entry, including one inside a container. The sheet stores wielding as is_equipped. item.hands (for example "1" or "2") is catalog data on the item and is returned, not written. Equip is refused for formulas, for items inside a container (the sheet disables that button), and for items that are not a weapon, armor, shield, or staff. Invest is refused unless the item has the invested trait, and when 10 items are already invested. The sheet's limit is 10 plus INVEST_LIMIT_BONUS; that bonus is not stored on the character row, so this check uses 10. Only the owner can write. Saves with expected_updated_at.

```ts
set_inventory_item(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
inventoryItemId: string,
equipped?: boolean,
invested?: boolean,
}): Promise<unknown>;
```

### Art and character notes

#### 73. `upload_image`

Uploads a PNG, JPEG, or WebP through upload-public-file, the same call as src/process/upload/image-upload.ts. Prefer attachment for remote MCP (up to 2 MB). data is base64 with no data: prefix (a data: URL prefix is stripped), but the complete remote MCP JSON request is limited to 64 KiB, so base64 is suitable only for very small images. sourceUrl is a public http(s) URL and is fetched first. attachment accepts one generated or attached PNG, JPEG, or WebP file from ChatGPT. file is a local path or file:// URL, accepted only in trusted local stdio. category is portraits or backgrounds, the only buckets that function accepts. The file is stored at <user id>/<id>.<type> in that bucket and the public URL is returned. A failed public storage check returns VALIDATION_ERROR with data.storageDiagnostics (original URL, rewritten URL, status, content type, and recognized response-body fields). SVG and other types are rejected from the file bytes. Signed-in users can upload; the function does not require a Patreon tier.

```ts
upload_image(args: {
data?: string,
sourceUrl?: string,
file?: string,
// One generated or attached PNG, JPEG, or WebP file, at most 2 MB.
attachment?: string,
category: "portraits" | "backgrounds",
}): Promise<unknown>;
```

#### 74. `set_character_art`

Sets the portrait and sheet background the character art pickers store. Prefer portraitAttachment or backgroundAttachment for remote MCP uploads (2 MB maximum each). portraitUrl writes details.image_url. backgroundUrl writes details.background_image_url. Pass an http(s) URL, a site-relative path such as /portraits/file.jpg, or null or "" to clear that field the way the sheet drops it. A site-relative path is fetched from PUBLIC_ASSET_ORIGIN (default https://wgui.wandersguide.site) and re-uploaded with upload-public-file; if that fails the absolute public URL is stored. portraitData or backgroundData is base64 (no data: prefix), but the complete remote MCP JSON request is limited to 64 KiB, so these fields are only useful for very small images. portraitFile or backgroundFile is a path accepted only in trusted local stdio. Attachment and file inputs are uploaded with upload-public-file to portraits or backgrounds, then the returned URL is stored. A failed public storage check returns VALIDATION_ERROR with data.storageDiagnostics. Other details keys are kept. Only the character owner can write. Saves with expected_updated_at.

```ts
set_character_art(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
portraitUrl?: string | null,
backgroundUrl?: string | null,
portraitData?: string,
backgroundData?: string,
portraitFile?: string,
backgroundFile?: string,
// One generated or attached PNG, JPEG, or WebP character portrait, at most 2 MB.
portraitAttachment?: string,
// One generated or attached PNG, JPEG, or WebP sheet background, at most 2 MB.
backgroundAttachment?: string,
}): Promise<unknown>;
```

#### 75. `get_character_notes`

Reads character.notes.pages for a character find-character returns to the caller. Each page is index, id (null unless the stored page already has one; the sheet does not assign ids), name, icon, color, shared, contents, and text. contents is the stored value (a markdown string on the Phase 1 sheet, or TipTap JSON from the older sheet). text is the plain reading of that page. This is the owner read. The encounter tool get_character returns a flattened notes string for the GM.

```ts
get_character_notes(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 76. `set_character_notes`

Appends or replaces one page in character.notes.pages, the object the notes panel saves. mode append adds text. A string page stays a string (Phase 1). A TipTap doc (type "doc") gains a paragraph. A Plate array gains a paragraph node. mode replace sets that page's contents to the string, which is what the Phase 1 editor writes. pageName selects a page by name, or creates it. pageIndex is the 0-based index in notes.pages, including a GM Notes page. With neither, the first page that is not named GM Notes is used, or a Notes page is created in front of any GM Notes page. Only the owner can write. Saves with expected_updated_at.

```ts
set_character_notes(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
mode: "append" | "replace",
text: string,
pageName?: string,
pageIndex?: integer, // minimum: 0, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 77. `add_character_note`

Inserts one page into character.notes.pages, the same shape the Phase 1 sheet creates: { name, icon: "notebook", color: "#359fdf", contents }. title is stored as name. contents is stored as the string the editor writes. position is the 0-based index to insert at; omit it to append. Other pages and any other notes fields are left as stored. The sheet does not give a page an id. A title of GM Notes is refused, matching the sheet. Only the owner can write. Saves with update-character and expected_updated_at.

```ts
add_character_note(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
title: string,
contents: string,
position?: integer, // minimum: 0, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 78. `edit_character_note`

Replaces the contents of one page in character.notes.pages. Pass pageIndex (0-based index in the stored array) or pageId (matches a stored page.id, which the sheet does not create). Only contents changes. name, icon, color, shared, and any other fields on that page and on every other page stay as stored. Only the owner can write. Saves with update-character and expected_updated_at. A missing page is NOTE_NOT_FOUND.

```ts
edit_character_note(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
contents: string,
pageIndex?: integer, // minimum: 0, maximum: 9007199254740991
pageId?: string,
}): Promise<unknown>;
```

#### 79. `rename_character_note`

Changes the name of one page in character.notes.pages. Pass pageIndex or pageId. title is stored as name, the field the sheet renames. contents and every other field on that page, and every other page, stay as stored. A title of GM Notes is refused, matching the sheet. Only the owner can write. Saves with update-character and expected_updated_at. A missing page is NOTE_NOT_FOUND.

```ts
rename_character_note(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
title: string,
pageIndex?: integer, // minimum: 0, maximum: 9007199254740991
pageId?: string,
}): Promise<unknown>;
```

#### 80. `delete_character_note`

Removes one page from character.notes.pages. Pass pageIndex or pageId. Every other page, and any other fields on the notes object, stay as stored. Only the owner can write. Saves with update-character and expected_updated_at. A missing page is NOTE_NOT_FOUND.

```ts
delete_character_note(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
pageIndex?: integer, // minimum: 0, maximum: 9007199254740991
pageId?: string,
}): Promise<unknown>;
```

#### 81. `set_campaign_art`

Sets the campaign image the campaign UI stores. imageUrl writes meta_data.image_url (http(s), a site-relative path such as /portraits/file.jpg, or null or "" to clear). A site-relative path is fetched from PUBLIC_ASSET_ORIGIN (default https://wgui.wandersguide.site) and re-uploaded with upload-public-file; if that fails the absolute public URL is stored. imageData is base64 (no data: prefix). imageAttachment is one generated or attached PNG, JPEG, or WebP file from ChatGPT (2 MB maximum). imageFile is a path accepted only in trusted local stdio. File inputs are uploaded with upload-public-file in the backgrounds bucket, the same category the campaign art picker uses, then that URL is stored. A failed public storage check returns VALIDATION_ERROR with data.storageDiagnostics. focusY writes meta_data.image_focus_y, clamped to 0–100 the way the sheet's focus slider does. There is no separate background field. Other meta_data keys are kept. Only the campaign owner (the GM, campaign.user_id) can write. Saves with create-campaign and the existing campaign id, the same call the campaign art picker uses.

```ts
set_campaign_art(args: {
campaignId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
imageUrl?: string | null,
imageData?: string,
imageFile?: string,
// One generated or attached PNG, JPEG, or WebP campaign image, at most 2 MB.
imageAttachment?: string,
focusY?: number,
}): Promise<unknown>;
```

### Companions and currency

#### 82. `list_companions`

Lists character.companions.list the way the character sheet Companions panel stores it. Animal companions, familiars, and eidolons are the same creature records; type is the first giveTrait whose trait has meta_data.companion_type_trait, or Creature. level -100 is the sheet's use-the-character's-level sentinel (sheetLevel). options are the unfilled selects the creature drawer writes to operation_data.selections, with the same keys (creature_<id>, ability-<id>_<id>, item-<id>_<id>). Witch familiar spells stay on the spells tab.

```ts
list_companions(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 83. `add_companion`

Appends a catalog creature to companions.list the way CompanionsPanel does: a creature with a companion_type_trait (including level -100 templates) or any other creature whose level is not -100. Optional name is trimmed the way the creature edit modal trims it. Saves only companions with expected_updated_at. Only the character owner may write.

```ts
add_companion(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
creatureId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
name?: string,
}): Promise<unknown>;
```

#### 84. `update_companion`

Edits companions.list[index]. creatureId replaces that slot with another catalog creature (the panel's type and creature pick) and drops the previous selections. name sets creature.name, trimmed like the edit modal. addAbilityIds and removeAbilityIds edit abilities_added the way that modal does. choiceId plus optionId writes one operation_data.selections entry the creature drawer writes; an empty optionId clears that key and its nested keys. An option that is not legal for the open select is rejected. Does not write HP, conditions, inventory, spells, or notes. Owner only. Saves companions with expected_updated_at.

```ts
update_companion(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
index: integer, // minimum: 0, maximum: 9007199254740991
name?: string,
creatureId?: integer, // minimum: -9007199254740991, maximum: 9007199254740991
choiceId?: string,
optionId?: string,
addAbilityIds?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
removeAbilityIds?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
}): Promise<unknown>;
```

#### 85. `remove_companion`

Removes companions.list[index], the same filter the Companions panel uses on delete. Later entries shift down, matching COMPANION_<index>. Owner only. Saves companions with expected_updated_at.

```ts
remove_companion(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
index: integer, // minimum: 0, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 86. `convert_coins`

Normalizes a coin amount at PF2e rates (1 pp = 10 gp = 100 sp = 1000 cp). Read-only: it does not load or change a character. amount is {cp, sp, gp, pp} (any subset) or a string such as "1000000 cp" or "5 gp, 3 sp". 1000000 cp becomes 1000 pp; 1234 cp becomes 1 pp, 2 gp, 3 sp, 4 cp.

```ts
convert_coins(args: {
amount:
 | {
cp?: integer, // minimum: 0, maximum: 9007199254740991
sp?: integer, // minimum: 0, maximum: 9007199254740991
gp?: integer, // minimum: 0, maximum: 9007199254740991
pp?: integer, // minimum: 0, maximum: 9007199254740991
}
 | string // minLength: 1
,
}): Promise<unknown>;
```

#### 87. `give_money`

Adds coins to inventory.coins ({cp, sp, gp, pp}) on a character the caller owns, via find-character and update-character. amount is {cp, sp, gp, pp} or a string such as "1000000 cp" or "5 gp, 3 sp". By default each denomination is added as given. normalize:true rebalances the purse afterward (1000000 cp becomes 1000 pp). Returns the purse before and after.

```ts
give_money(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
amount:
 | {
cp?: integer, // minimum: 0, maximum: 9007199254740991
sp?: integer, // minimum: 0, maximum: 9007199254740991
gp?: integer, // minimum: 0, maximum: 9007199254740991
pp?: integer, // minimum: 0, maximum: 9007199254740991
}
 | string // minLength: 1
,
normalize?: boolean,
}): Promise<unknown>;
```

#### 88. `take_money`

Removes coins from inventory.coins on a character the caller owns. amount is {cp, sp, gp, pp} or a string such as "5 gp, 3 sp". A short denomination is paid by breaking higher coins (1 pp = 10 gp = 100 sp = 1000 cp); lower coins are spent only when no higher coin can be broken. Refuses with INSUFFICIENT_FUNDS when the purse's total value is too small, and never stores a negative count. Returns the purse before and after.

```ts
take_money(args: {
characterId: integer, // minimum: -9007199254740991, maximum: 9007199254740991
amount:
 | {
cp?: integer, // minimum: 0, maximum: 9007199254740991
sp?: integer, // minimum: 0, maximum: 9007199254740991
gp?: integer, // minimum: 0, maximum: 9007199254740991
pp?: integer, // minimum: 0, maximum: 9007199254740991
}
 | string // minLength: 1
,
}): Promise<unknown>;
```

### Homebrew and content lifecycle

#### 89. `wgui_ext_hb_find_content_source`

Raw content-source rows from find-content-source. Only the filters find-content-source reads are accepted.

```ts
wgui_ext_hb_find_content_source(args: {
query?: {
id?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>
,
foundry_id?: string,
group?: string,
homebrew?: boolean,
published?: boolean,
},
}): Promise<unknown>;
```

#### 90. `wgui_ext_hb_create_content_source`

Upserts a content-source row with create-content-source. A record with id updates that row; omit id (or -1) to insert. Server-owned keys and columns the handler does not write are stripped. A successful insert always returns the created row; success with no row is an error. Requires a public user with Patreon tier 2; that error is returned as-is.

```ts
wgui_ext_hb_create_content_source(args: { record: { [key: string]: any } }): Promise<unknown>;
```

#### 91. `wgui_ext_hb_find_trait`

Raw trait rows from find-trait. Only the filters find-trait reads are accepted. Returns official rows too when filters match.

```ts
wgui_ext_hb_find_trait(args: {
query?: {
id?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>
,
name?: string,
// Content source ids to search (not content_source_id).
content_sources?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
},
}): Promise<unknown>;
```

#### 92. `wgui_ext_hb_create_trait`

Upserts a trait row with create-trait. A record with id updates that row; omit id (or -1) to insert. Server-owned keys and columns the handler does not write are stripped. A successful insert always returns the created row; success with no row is an error.

```ts
wgui_ext_hb_create_trait(args: { record: { [key: string]: any } }): Promise<unknown>;
```

#### 93. `wgui_ext_hb_find_ability_block`

Raw ability-block rows from find-ability-block. Only the filters find-ability-block reads are accepted. Returns official rows too when filters match.

```ts
wgui_ext_hb_find_ability_block(args: {
query?: {
id?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>
,
type?: string,
name?: string,
// Content source ids to search (not content_source_id).
content_sources?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
traits?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
prerequisites?: string[],
},
}): Promise<unknown>;
```

#### 94. `wgui_ext_hb_create_ability_block`

Upserts a ability-block row with create-ability-block. A record with id updates that row; omit id (or -1) to insert. Server-owned keys and columns the handler does not write are stripped. A successful insert always returns the created row; success with no row is an error.

```ts
wgui_ext_hb_create_ability_block(args: { record: { [key: string]: any } }): Promise<unknown>;
```

#### 95. `wgui_ext_hb_find_ancestry`

Raw ancestry rows from find-ancestry. Only the filters find-ancestry reads are accepted. Returns official rows too when filters match.

```ts
wgui_ext_hb_find_ancestry(args: {
query?: {
id?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>
,
// Content source ids to search (not content_source_id).
content_sources?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
},
}): Promise<unknown>;
```

#### 96. `wgui_ext_hb_create_ancestry`

Upserts a ancestry row with create-ancestry. A record with id updates that row; omit id (or -1) to insert. Server-owned keys and columns the handler does not write are stripped. A successful insert always returns the created row; success with no row is an error.

```ts
wgui_ext_hb_create_ancestry(args: { record: { [key: string]: any } }): Promise<unknown>;
```

#### 97. `wgui_ext_hb_find_background`

Raw background rows from find-background. Only the filters find-background reads are accepted. Returns official rows too when filters match.

```ts
wgui_ext_hb_find_background(args: {
query?: {
id?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>
,
// Content source ids to search (not content_source_id).
content_sources?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
},
}): Promise<unknown>;
```

#### 98. `wgui_ext_hb_create_background`

Upserts a background row with create-background. A record with id updates that row; omit id (or -1) to insert. Server-owned keys and columns the handler does not write are stripped. A successful insert always returns the created row; success with no row is an error.

```ts
wgui_ext_hb_create_background(args: { record: { [key: string]: any } }): Promise<unknown>;
```

#### 99. `wgui_ext_hb_find_class`

Raw class rows from find-class. Only the filters find-class reads are accepted. Returns official rows too when filters match.

```ts
wgui_ext_hb_find_class(args: {
query?: {
id?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>
,
// Content source ids to search (not content_source_id).
content_sources?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
},
}): Promise<unknown>;
```

#### 100. `wgui_ext_hb_create_class`

Upserts a class row with create-class. A record with id updates that row; omit id (or -1) to insert. Server-owned keys and columns the handler does not write are stripped. A successful insert always returns the created row; success with no row is an error.

```ts
wgui_ext_hb_create_class(args: { record: { [key: string]: any } }): Promise<unknown>;
```

#### 101. `wgui_ext_hb_find_archetype`

Raw archetype rows from find-archetype. Only the filters find-archetype reads are accepted. Returns official rows too when filters match.

```ts
wgui_ext_hb_find_archetype(args: {
query?: {
id?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>
,
// Content source ids to search (not content_source_id).
content_sources?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
dedication_feat_id?: integer, // minimum: -9007199254740991, maximum: 9007199254740991
},
}): Promise<unknown>;
```

#### 102. `wgui_ext_hb_create_archetype`

Upserts a archetype row with create-archetype. A record with id updates that row; omit id (or -1) to insert. Server-owned keys and columns the handler does not write are stripped. A successful insert always returns the created row; success with no row is an error.

```ts
wgui_ext_hb_create_archetype(args: { record: { [key: string]: any } }): Promise<unknown>;
```

#### 103. `wgui_ext_hb_find_versatile_heritage`

Raw versatile-heritage rows from find-versatile-heritage. Only the filters find-versatile-heritage reads are accepted. Returns official rows too when filters match.

```ts
wgui_ext_hb_find_versatile_heritage(args: {
query?: {
id?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>
,
// Content source ids to search (not content_source_id).
content_sources?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
heritage_id?: integer, // minimum: -9007199254740991, maximum: 9007199254740991
},
}): Promise<unknown>;
```

#### 104. `wgui_ext_hb_create_versatile_heritage`

Upserts a versatile-heritage row with create-versatile-heritage. A record with id updates that row; omit id (or -1) to insert. Server-owned keys and columns the handler does not write are stripped. A successful insert always returns the created row; success with no row is an error. heritage_id must be an ability_block of type heritage in this source that is not already linked; do not reuse an official heritage_id. trait_id is optional.

```ts
wgui_ext_hb_create_versatile_heritage(args: { record: { [key: string]: any } }): Promise<unknown>;
```

#### 105. `wgui_ext_hb_find_class_archetype`

Raw class-archetype rows from find-class-archetype. Only the filters find-class-archetype reads are accepted. Returns official rows too when filters match.

```ts
wgui_ext_hb_find_class_archetype(args: {
query?: {
id?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>
,
// Content source ids to search (not content_source_id).
content_sources?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
class_id?: integer, // minimum: -9007199254740991, maximum: 9007199254740991
},
}): Promise<unknown>;
```

#### 106. `wgui_ext_hb_create_class_archetype`

Upserts a class-archetype row with create-class-archetype. A record with id updates that row; omit id (or -1) to insert. Server-owned keys and columns the handler does not write are stripped. A successful insert always returns the created row; success with no row is an error.

```ts
wgui_ext_hb_create_class_archetype(args: { record: { [key: string]: any } }): Promise<unknown>;
```

#### 107. `wgui_ext_hb_find_item`

Raw item rows from find-item. Only the filters find-item reads are accepted. Returns official rows too when filters match.

```ts
wgui_ext_hb_find_item(args: {
query?: {
id?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>
,
name?: string,
// Content source ids to search (not content_source_id).
content_sources?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
},
}): Promise<unknown>;
```

#### 108. `wgui_ext_hb_create_item`

Upserts a item row with create-item. A record with id updates that row; omit id (or -1) to insert. Server-owned keys and columns the handler does not write are stripped. A successful insert always returns the created row; success with no row is an error.

```ts
wgui_ext_hb_create_item(args: { record: { [key: string]: any } }): Promise<unknown>;
```

#### 109. `wgui_ext_hb_find_language`

Raw language rows from find-language. Only the filters find-language reads are accepted. Returns official rows too when filters match.

```ts
wgui_ext_hb_find_language(args: {
query?: {
id?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>
,
name?: string,
// Content source ids to search (not content_source_id).
content_sources?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
},
}): Promise<unknown>;
```

#### 110. `wgui_ext_hb_create_language`

Upserts a language row with create-language. A record with id updates that row; omit id (or -1) to insert. Server-owned keys and columns the handler does not write are stripped. A successful insert always returns the created row; success with no row is an error.

```ts
wgui_ext_hb_create_language(args: { record: { [key: string]: any } }): Promise<unknown>;
```

#### 111. `wgui_ext_hb_find_creature`

Raw creature rows from find-creature. Only the filters find-creature reads are accepted. Returns official rows too when filters match. Exact name matches are ordered newest source first: a Monster Core or other remaster book comes before a legacy Bestiary, and a deprecated row comes last. Explicit id/source filters are respected. Legacy-only and unresolved exact-name lookups include a warning.

```ts
wgui_ext_hb_find_creature(args: {
query?: {
id?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>
,
name?: string,
// Content source ids to search (not content_source_id).
content_sources?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
// Defaults to creature.
type?: "creature" | "hazard",
},
}): Promise<unknown>;
```

#### 112. `wgui_ext_hb_create_creature`

Upserts a creature row with create-creature. A record with id updates that row; omit id (or -1) to insert. Server-owned keys and columns the handler does not write are stripped. A successful insert always returns the created row; success with no row is an error.

```ts
wgui_ext_hb_create_creature(args: { record: { [key: string]: any } }): Promise<unknown>;
```

#### 113. `wgui_ext_hb_find_spell`

Raw spell rows from find-spell. Only the filters find-spell reads are accepted. Returns official rows too when filters match.

```ts
wgui_ext_hb_find_spell(args: {
query?: {
id?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>
,
name?: string,
// Content source ids to search (not content_source_id).
content_sources?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
traits?: Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>,
},
}): Promise<unknown>;
```

#### 114. `wgui_ext_hb_create_spell`

Upserts a spell row with create-spell. A record with id updates that row; omit id (or -1) to insert. Server-owned keys and columns the handler does not write are stripped. A successful insert always returns the created row; success with no row is an error.

```ts
wgui_ext_hb_create_spell(args: { record: { [key: string]: any } }): Promise<unknown>;
```

#### 115. `wgui_ext_hb_find_content_update`

Content update proposals from find-content-update.

```ts
wgui_ext_hb_find_content_update(args: {
query?: {
id?:
 | integer // minimum: -9007199254740991, maximum: 9007199254740991
 | Array<
integer // minimum: -9007199254740991, maximum: 9007199254740991
>
,
user_id?: string,
state?: "PENDING" | "APPROVED" | "REJECTED",
created?: { from?: string, to?: string },
},
}): Promise<unknown>;
```

#### 116. `wgui_ext_hb_create_content_update`

Inserts a PENDING proposal with create-content-update. The function sets user_id and status; it does not write the content row. type is a content slug (trait, item, spell, class, archetype, versatile-heritage, class-archetype, ability-block, creature, ancestry, background, language, content-source). action is CREATE, UPDATE, or DELETE. CREATE requires data.name; UPDATE and DELETE require ref_id or data.id. Discord notification failure does not fail the insert.

```ts
wgui_ext_hb_create_content_update(args: {
type: string,
action: "UPDATE" | "CREATE" | "DELETE",
data: { [key: string]: any },
content_source_id: integer, // minimum: -9007199254740991, maximum: 9007199254740991
ref_id?: integer, // minimum: -9007199254740991, maximum: 9007199254740991
}): Promise<unknown>;
```

#### 117. `wgui_ext_hb_get_content_source_stats`

The source row and its subscriber count from get-content-source-stats.

```ts
wgui_ext_hb_get_content_source_stats(args: {
content_source_id: integer, // maximum: 9007199254740991, exclusiveMinimum: 0
}): Promise<unknown>;
```

#### 118. `wgui_ext_hb_delete_content`

Deletes a content row with delete-content. type is one of: ability-block, content-source, ancestry, trait, class, background, item, spell, creature, language, archetype, versatile-heritage, class-archetype. character, campaign and encounter are rejected.

```ts
wgui_ext_hb_delete_content(args: {
id: integer, // minimum: -9007199254740991, maximum: 9007199254740991
type: string,
}): Promise<unknown>;
```

---
End of architecture reference.
