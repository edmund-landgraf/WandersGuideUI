# Put the live mapping lookup on production

Port **8788** is the read-only catalog for Foundry slug → Wanderer's Guide id. It belongs on **`vps-ahhh`**, beside `https://wgui.wandersguide.site`. The database stays on **`vps-unwh`** (`my-postgres`, database `wgi_rules`, localhost `5432` only). Do not publish Postgres, and do not listen on a public address.

Tracked in [issue 132](https://github.com/edmund-landgraf/WandersGuideUI/issues/132). Until these steps are done, production keeps using `public/data/foundry-wg-reverse.json` and Sync labels that file stale. Import, Update, and Sync still map from that file. Port **8787** is the Foundry relay and is already running. It does not serve this catalog.

The browser calls same-origin `GET /api/wgi-rules/reverse`. Apache on `vps-ahhh` must proxy that path to `127.0.0.1:8788` before the catch-all proxy to the site. The lookup process then runs `ssh vps-unwh` and `docker exec -i my-postgres psql -U postgres -d wgi_rules`.

Work in `/home/administrator/node-sites/WandersGuideUI` on `vps-ahhh` as `administrator`. The checkout must already include `server/wgi-rules-lookup.mjs` (commit `2657916` or later). `scripts/vps-pull-build.sh` rebuilds the site and restarts PM2 `wgui`. It does not start this process.

## 1. SSH from vps-ahhh to vps-unwh

`vps-ahhh` currently has no private key and no `Host vps-unwh` entry. `ssh vps-unwh` returns `Permission denied (publickey)`.

Create a key on `vps-ahhh` and authorize it on `vps-unwh`. Keep the private key in `administrator`'s `~/.ssh` on `vps-ahhh`. Do not commit it.

On `vps-ahhh`, `~/.ssh/config` needs a host the lookup can call by name:

```
Host vps-unwh
    HostName 100.65.26.67
    User administrator
    IdentityFile ~/.ssh/id_ed25519
    IdentitiesOnly yes
```

Use the key file you actually created. Then, still on `vps-ahhh`:

```bash
ssh -o BatchMode=yes vps-unwh 'docker exec my-postgres psql -U postgres -d wgi_rules -c "select 1"'
```

That must print a row. The lookup uses the same SSH name and the same container.

## 2. Start the lookup under PM2

From the repo on `vps-ahhh`:

```bash
cd /home/administrator/node-sites/WandersGuideUI
pm2 start npm --name wgi-rules-lookup -- run wgi-rules-lookup
pm2 save
```

The process refuses any listen address other than `127.0.0.1` or `::1`. Leave `WGI_RULES_LOOKUP_HOST` unset. The default port is `8788`.

Confirm it is bound to loopback:

```bash
ss -ltn | grep 8788
curl -sS -m 30 http://127.0.0.1:8788/api/wgi-rules/reverse | head -c 200
```

A working response is JSON with `rows` and `stamp`, and `"source":"vps-unwh"`. The first request can take several seconds because it reads the catalog over SSH. A `503` body that mentions `Permission denied` means step 1 is not done. Leave the process down until SSH works.

## 3. Proxy the path in Apache

Edit `/etc/apache2/sites-enabled/wgui.wandersguide.site-le-ssl.conf`. Put these lines with the existing `/foundry-relay` proxies, and before `ProxyPass /`:

```apache
ProxyPass        /api/wgi-rules http://127.0.0.1:8788/api/wgi-rules
ProxyPassReverse /api/wgi-rules http://127.0.0.1:8788/api/wgi-rules
```

Then:

```bash
sudo apache2ctl configtest
sudo systemctl reload apache2
```

The public URL must return the same JSON, not `index.html`:

```bash
curl -sSI https://wgui.wandersguide.site/api/wgi-rules/reverse
```

`Content-Type` must be `application/json`. A response with `filename="index.html"` means the new `ProxyPass` is still after `ProxyPass /`, or Apache was not reloaded.

## 4. Check Sync

Open a campaign as a GM, right-click a PC, and choose **Sync from Foundry**. The line under the title should name the live stamp (`PF2e`, catalog time, WG snapshot). The stale-file sentence means the browser did not get `rows` from `/api/wgi-rules/reverse`.

Import and Update use the same catalog. One successful Sync stamp covers them.
