# `/local`: VPS-only copies of upstream wanderers-guide patches

`/local/` is a **gitignored** scratch tree in this checkout. It holds files that belong to [wanderers-guide](https://github.com/wanderers-guide/wanderers-guide) on the amba VPS (`~/wanderers-guide`), not to Wanders Guide UI (this repo). Git never tracks them. The ignore rule is `/local/` in `.gitignore`.

Use it when you must change the old Docker frontend (or other upstream paths) **by hand** on `amba.wandersguide.site` because that source is not this git remote.

## Layout

Mirror the VPS repo under `local/wanderers-guide/`, same paths as `~/wanderers-guide`:

```
local/wanderers-guide/frontend/src/nav/LoginButton.tsx
```

On the VPS that file is:

```
~/wanderers-guide/frontend/src/nav/LoginButton.tsx
```

Keep the tree 1:1 so a drop-in replace is copy-paste, not path guessing.

## What it is not

- Not a submodule and not a second origin.
- Not a place to land WGUI features (`src/` here, `supabase/wgui-ext/` overlays, etc.).
- Not something to commit, PR, or push from this repo. Only the ignore rule is in git.

## Apply a patch on amba

1. Edit (or copy) the file under `local/wanderers-guide/...`.
2. On the VPS, overwrite the matching path. Do **not** `git commit` in `~/wanderers-guide` unless you intend to send it upstream.
3. Hide the dirty file from `git status` so pulls do not clobber it:

   ```bash
   cd ~/wanderers-guide
   git update-index --skip-worktree frontend/src/nav/LoginButton.tsx
   ```

4. Rebuild and restart the **frontend** Docker image. Source-only edits do not show on amba until that rebuild.

Do not deploy a service-worker kill-switch on that host. See [amba-oauth-pwa-incident.md](./amba-oauth-pwa-incident.md).

## This WGUI checkout

If you also keep a matching copy under `src/` (the tree still contains the old WG frontend), mark it skip-worktree so this repo stays clean:

```bash
git update-index --skip-worktree src/nav/LoginButton.tsx
```

Revert accidental WGUI diffs (`Layout.tsx`, etc.) unless they are real WGUI work.

## Current contents (machine-local)

The Firefox header login failure is the glass blur, not only a nested button. Full write-up: [firefox-header-signin.md](./firefox-header-signin.md). The header must not use `backdrop-filter`. The login icon is still an SVG, not a nested Mantine `ActionIcon` `<button>`.

## Experimental header link

The “Experimental” link beside Legacy Site is shipped by the update scripts, not by a patch in Quzzar’s repo.

- Linux: `wanderers-guide-update-scripts/docker/experimental-nav.compose.yml`
- Windows: `AdventureMakerByAct/scripts/windows/docker/experimental-nav.compose.yml`

A non-content update copies that file to `docker-compose.override.yml` in the Wanderer's Guide checkout when the override is missing or already this inject, and passes it as an extra compose file when recreating `frontend`. The script chooses the URL in the browser: `http://localhost:5194` when the page host is localhost, and `https://wgui.wandersguide.site` otherwise (amba included). A left click reads the current path. `/`, `/campaigns` become `/phase1`. `/characters` becomes `/phase1/characters`. `/encounters` becomes `/phase1/encounters`. `/account`, `/homebrew`, and `/admin` become `/phase1/account`, `/phase1/homebrew`, and `/phase1/admin`. `/builder/:id`, `/sheet/:id`, and `/stat-block/:type/:id` keep that path. `/campaign/:id` becomes `/phase1/campaign/:id`. The Settings tab is read from the page because amba does not put it in the address; `?tab=settings` does the same. `?encounter=<id>` adds `/encounters/<id>`. Any other path opens the WGUI root. Middle-click and modified clicks keep the root `href`. The injected link is a sibling of the Legacy Site control. Inserting it on the inner text node nests an `<a>` inside that control; Firefox then drops clicks on Sign in. The observer watches element changes only, so a text update does not rewrite the header under the pointer. Do not `skip-worktree` `frontend/src/nav/Layout.tsx` for this link. Do not commit the override into Quzzar’s repo.
