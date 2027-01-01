# Foundry read relay

The character import dialog reads one world through this process. It does not call `/modules/foundry-wanderersguide-import/export/characters`. A Foundry module runs in the browser and cannot register that route. This process also does not fetch the world URL the user typed. That URL is only the label that ties a browser request to a connected world.

Reads stay pull-only (`ask` / `wait` / `respond`). A Foundry combat-tracker button can also post a scrubbed combat on the same session. The signed-in Wanderer's Guide page that is waiting on `/foundry-relay/v1/inbox` writes the encounter. The relay does not create characters or encounters itself.

## Run

From this repo (on the **same machine** as the Foundry browser tab — not a remote VPS):

In one terminal, `npm run dev` (WGUI on 5194). In a second terminal:

```bash
npm run dev:foundry
```

That is the same relay as `npm run foundry-relay` (`127.0.0.1:8787`). It does not start Vite so it never fights an existing dev server.

The relay listens on loopback. Foundry at `localhost:30000` and WGUI in your browser both call **your PC’s** `127.0.0.1:8787`. Running the relay on a server only helps if Foundry and WGUI both run in browsers on that server.

The default listen address is `127.0.0.1:8787`. A host other than `127.0.0.1` or `::1` exits unless `FOUNDRY_RELAY_ALLOW_REMOTE=1`. Browser origins that may call it are `FOUNDRY_RELAY_ORIGINS` (default `http://localhost:5194`, `http://127.0.0.1:5194`, `http://localhost:30000`, `http://127.0.0.1:30000`, and `https://foundry.unwhelm.net`). The Foundry page origin has to be on that list, because the module’s `fetch` is cross-origin. A preflight from an allowlisted origin may include `Access-Control-Allow-Private-Network: true`. Other origins get no CORS headers. The WGUI dev server uses `http://127.0.0.1:8787` unless `VITE_FOUNDRY_RELAY_URL` is set.

A local HTTP Foundry page on port 30000 calls `http://127.0.0.1:8787`. A page on `https://wgui.wandersguide.site` calls that same origin. Apache on that host proxies `/foundry-relay` to `127.0.0.1:8787` before the catch-all proxy to the site:

```apache
ProxyPass        /foundry-relay http://127.0.0.1:8787/foundry-relay
ProxyPassReverse /foundry-relay http://127.0.0.1:8787/foundry-relay
```

Start the process next to the site with `npm run foundry-relay` (loopback only). The Foundry module on an HTTPS world uses `https://wgui.wandersguide.site` when its relay setting is still the loopback default. `https://foundry.unwhelm.net` is already on the CORS allow-list, which that cross-origin call needs.

The connection code is the shared secret. It is not printed and it is not placed in a URL. A code that does not match a connected world is `401` with `Connection code rejected.` A world that accepts the read and then fails, or that does not answer within 8 seconds, is `502` with `The Foundry world did not answer.`

## What the module must add

`foundry-wanderersguide-import` long-polls `/foundry-relay/v1/wait` while a GM world is connected, and posts a combat on `/foundry-relay/v1/push`. The tests in `server/foundry-relay.test.mjs` speak this contract with a fixture. They are not a live world.

While the world is open, and only for a GM client:

1. `POST /foundry-relay/v1/connect` with JSON `{ "code", "worldId", "origin" }`. `code` is 16 to 128 characters. `origin` is `http://localhost:30000` or the hosted origin, with no path, user, or query. `worldId` is `game.world.id` (`game.world.id` in the browser client). The response is `{ "session", "worldId" }`. Keep `session` in memory for the wait calls. Do not log either secret. A second connect with the same code and the same origin and world replaces the session, which is how a reload recovers. A second connect that changes the world or the origin is rejected while the first session is still inside its 60 second lifetime. `game.user.isGM` is checked in the module before connect. This relay does not see the Foundry user.
2. `POST /foundry-relay/v1/wait` with header `X-WGI-Relay-Session`. The body is empty. The reply is `{ "type": "idle" }`, `{ "type": "list", "requestId" }`, or `{ "type": "actor", "requestId", "actorId" }`. Wait again after each reply.
3. `POST /foundry-relay/v1/respond` with the same header and `{ "requestId", "ok": true, "worldId", "characters" }` or `{ "requestId", "ok": true, "worldId", "actor" }`. A refused code is `{ "ok": false, "status": 401 or 403, "worldId" }`.
4. `POST /foundry-relay/v1/push` with the same session header and a scrubbed combat. A missing or mismatched session is `401`. Wanderer's Guide receives that combat on `POST /foundry-relay/v1/inbox` (`{ "code", "origin" }`) as `{ "type": "combat", "requestId", "combat" }`, then posts `POST /foundry-relay/v1/inbox-result` with `{ "code", "origin", "requestId", "ok", "encounterId", "message", "linkedActorIds" }`. The Foundry button waits on that result. The code is not logged and is not put in a URL.

`characters` rows are `{ id, name, level, ancestry, className }`. `worldId` on the row, when present, must be this world. `actor` is that one character actor: fields, embedded items, and `flags.pf2e.rulesSelections`. The module reads those with the browser APIs `game.world.id`, `game.actors`, and the actor’s items and flags. It does not register a Foundry server route.

Omit biography, GM notes, and other users' secret text before the response is built. The relay also deletes `system.details.biography` and every flag except `flags.pf2e.rulesSelections`. Those values are not stored as tagged leftovers. They are dropped on purpose so a secret note cannot sit on the Wanderer's Guide character. Everything else on the actor is what the importer plans, including leftover leaves. List columns other than id, name, level, ancestry, className, and world id are not returned.

Do not add or edit actors on wait/respond. A combat push may include a player actor snapshot the first time; later pushes send fight state only. The signed-in page imports missing PCs, looks up catalog creatures by exact name, and creates or updates a standalone encounter (`campaign_id` null) keyed by Foundry world id and combat id. Encounter list, combat read, link, and sync patch stay in `docs/foundry-encounter-sync-module.md` and are not served here.

## Checks

```bash
npm run test:foundry-relay
npx vitest run src/process/import/foundry
```

The relay test binds `127.0.0.1` and uses the fixture above. It does not open a Foundry world and does not write a Wanderer's Guide character.
