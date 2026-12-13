# Deploying web-soh on the .Urban cloud server

The scanner runs as one extra container, `soh-web`, next to the existing .Urban stack.
It publishes **no host port**: the existing Caddy (`urban-caddy`) reaches it over the
shared Docker network `urban_shared_frontend` and serves it on its own subdomain with an
automatic Let's Encrypt certificate. HTTPS is required anyway, because Web Bluetooth only
works in a secure context.

```
browser ──HTTPS──> urban-caddy :443 ──> soh-web:8787   (network urban_shared_frontend)
                     └─ existing sites (doturban.cloud → haproxy, doturban.app → website) untouched
```

| What | Where |
|---|---|
| App code and image build context | `/opt/soh-web` |
| Secrets (session key, initial code) | `/opt/soh-web/deploy/.env`, mode 600 |
| Database (codes, settings, history, log) | Docker volume `soh-web_soh-data` |
| Caddy site block | appended to `/home/sxn/urban/backend/infra/load-balancing/Caddyfile` |
| Caddy access log | `../../data/logs/caddy-soh-access.log` (same folder as the existing log) |

The container runs as the unprivileged `node` user with a read-only filesystem, all Linux
capabilities dropped, `no-new-privileges`, a 384 MB memory cap and the app's access-code gate.

## 1. DNS

Add an A record for the subdomain (default `soh.doturban.app`) pointing to `89.42.42.45`.
Caddy can only get the certificate once this resolves.

## 2. Install (or update)

Copy the `web-soh` folder to the server (any path), then:

```bash
sudo bash web-soh/deploy/install.sh soh.doturban.app
```

The script:
1. copies the app to `/opt/soh-web`;
2. on the first run, creates `deploy/.env` with a random session secret and one random
   access code, and prints that code once;
3. builds the image and starts `soh-web`, then waits until it is healthy and Caddy can reach it;
4. validates the new Caddy block inside the running Caddy, backs up the Caddyfile, appends the
   block in place (the file is a single-file bind mount, so its inode must not change) and
   reloads Caddy gracefully. If the reload fails, it restores the backup.

Re-running it updates the app and keeps `.env` and the Caddy block.

## 3. Manage access codes

In the admin area (see below). `ACCESS_CODES` in `deploy/.env` is only imported once.

## 4. Personal accounts, passports and e-mail

Accounts are on by default (`ACCOUNTS=true`). `install.sh` writes `PUBLIC_URL=https://<domain>`
into `deploy/.env`, which is what the account e-mails and the shareable passport links use.
Nothing else is required: people can create an account with an e-mail and a password, keep
their scan history, and publish a battery passport at `https://<domain>/p/<link>`.

Who gets what:

| | Visitor (no account) | Account | Access code |
|---|---|---|---|
| Scan and see the result | yes | yes | yes |
| Cell, temperature and charging detail | no | yes | yes |
| PDF report | no | yes | yes |
| Saved history and passports | no | yes | kept under the code |

Turning `Require an access code` on in the admin settings closes the service again: visitors
and personal accounts are then refused, only codes get in. `ACCOUNTS=false` removes accounts
altogether and restores the old behaviour.

Optional, each independent of the others — set in `deploy/.env` and re-run `install.sh`:

- **Password resets and address confirmation**: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`,
  `SMTP_PASSWORD`, `MAIL_FROM`. Without a mail server accounts still work, but a forgotten
  password can only be reset from the admin area (Users → Reset link).
- **Sign in with Google**: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, with
  `https://<domain>/api/auth/google/callback` as the authorised redirect URI.
- **Sign in with Apple**: `APPLE_CLIENT_ID` (the Services ID), `APPLE_TEAM_ID`, `APPLE_KEY_ID`
  and `APPLE_PRIVATE_KEY` (the .p8 on one line, newlines as `\n`), with
  `https://<domain>/api/auth/apple/callback` as the return URL.

The database upgrade that adds accounts, passports and visitor counts runs by itself when the
new container starts; the backup below is taken before an update as usual.

## Operations

```bash
sudo docker logs -f soh-web                     # app logs
sudo docker inspect -f '{{.State.Health.Status}}' soh-web
curl -s https://soh.doturban.app/api/health     # {"ok":true,...}
sudo bash /opt/soh-web/deploy/uninstall.sh      # remove container + Caddy block
```

Note: `docker compose ... up` on the .Urban primary compose file does not touch `soh-web`;
it is a separate compose project (`soh-web`) that only joins the shared network.

## Admin area

`https://soh.doturban.app/admin` — create one access code per client, follow scans and
failures in the activity log, look at the report history, visitor numbers and statistics,
manage the people who have an account (Users: block, send a reset link, delete), and change
the settings (company name, access code on/off, what is kept of each report, retention,
maintenance mode, admin password).

The first `install.sh` run that includes the admin area sets a random admin password and
prints it once. Other ways to set or reset it (this also signs out every admin session):

```bash
sudo docker exec soh-web node dist/server/server/cli.js set-password            # random, printed
sudo docker exec soh-web node dist/server/server/cli.js set-password 'my-new-pass-123'
sudo docker exec soh-web node dist/server/server/cli.js status                  # admin set? active codes?
sudo docker exec soh-web node dist/server/server/cli.js create-code "Workshop X" # code without the UI
```

To allow `/admin` only from certain IPs, set `ADMIN_ALLOW_IPS=1.2.3.4,5.6.7.8` in
`deploy/.env` and re-run `install.sh` (others get "not found").

## Data and backups

Everything the service keeps is in the Docker volume `soh-web_soh-data` (`/app/data/soh.db`
in the container): access codes, settings, report history and the activity log. It survives
updates and restarts. Back it up with:

```bash
sudo docker exec soh-web node -e "new (require('node:sqlite').DatabaseSync)('/app/data/soh.db').exec(\"VACUUM INTO '/app/data/backup.db'\")"
sudo docker cp soh-web:/app/data/backup.db ./soh-backup-$(date +%F).db
sudo docker exec soh-web rm /app/data/backup.db
```

What is kept of each report is set in the admin settings (default: a summary with the last
6 VIN characters, kept 365 days).
