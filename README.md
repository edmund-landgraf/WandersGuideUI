# Wanderer's Guide — Campaign UI

A parallel frontend for [Wanderer's Guide](https://wanderersguide.app): Pathfinder and Starfinder Second Edition campaigns and encounters.

This repo keeps the existing character builder and character sheet as the source of truth. It adds a campaign workspace that GMs and players share. Role and combatant ownership control what you can see and edit.

## Interfaces

The local launcher at `/` opens the current workspace:

| Route | Name | Purpose |
| --- | --- | --- |
| `/` | Launcher | Open the current workspace |
| `/phase1` | Campaign workspace | Campaigns, encounters, characters and combat |

Old `/phase0` URLs temporarily redirect to their equivalent `/phase1` URL.

Phase 1 routes:

- `/phase1` — campaign list
- `/phase1/campaign/:campaignId` — campaign workspace
- `/phase1/campaign/:campaignId/encounters/:encounterId` — encounter
- `/phase1/campaign/:campaignId/notes/:noteIndex` — campaign notes

The original character builder and sheet still live in this codebase and can be linked from the campaign UI (`VITE_OLD_UI_ORIGIN`, default `http://localhost:5193`).

## Setup

Requires Node.js 20+ and a Wanderer's Guide Supabase project.

```bash
npm install
cp .env.local.template .env.local
