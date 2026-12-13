
CLI=(docker exec soh-web node dist/server/server/cli.js)
if "${CLI[@]}" status | grep -q '"adminConfigured": false'; then
  log "Setting up the admin account"
  "${CLI[@]}" set-password | sed 's/^/    /'
  echo "    Sign in at https://$DOMAIN/admin and change it under Settings if you like."
fi
#!/usr/bin/env bash
# Installs or updates the SOH web scanner next to the .Urban stack and wires it into
# the existing Caddy (urban-caddy). Run as root:  sudo bash deploy/install.sh [domain]
#
# Safe to re-run: updates the code, keeps deploy/.env, adds the Caddy block only once.
# The Caddy change is validated inside the running Caddy before it is applied, and the
# previous Caddyfile is restored automatically if the reload fails.
set -euo pipefail

DOMAIN="${1:-soh.doturban.app}"
DEST="${SOH_DEST:-/opt/soh-web}"
CADDYFILE="${CADDYFILE:-/home/sxn/urban/backend/infra/load-balancing/Caddyfile}"
CADDY_CONTAINER="${CADDY_CONTAINER:-urban-caddy}"
NETWORK="urban_shared_frontend"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

log() { printf '\n==> %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run with sudo"
[[ "$DOMAIN" =~ ^[a-z0-9.-]+$ ]] || die "invalid domain: $DOMAIN"
command -v docker >/dev/null || die "docker not found"
[ -f "$CADDYFILE" ] || die "Caddyfile not found: $CADDYFILE"
docker network inspect "$NETWORK" >/dev/null 2>&1 || die "docker network $NETWORK not found"
docker inspect "$CADDY_CONTAINER" >/dev/null 2>&1 || die "container $CADDY_CONTAINER not found"

log "Copying app to $DEST"
mkdir -p "$DEST"
if [ "$SRC" != "$DEST" ]; then
  tar -C "$SRC" --exclude=node_modules --exclude=dist --exclude=certs \
      --exclude=deploy/.env --exclude=test/output -cf - . | tar -C "$DEST" -xf -
fi

ENV_FILE="$DEST/deploy/.env"
if [ ! -f "$ENV_FILE" ]; then
  log "Creating $ENV_FILE with a new session secret and access code"
  secret="$(openssl rand -base64 48 | tr -d '\n=+/')"
  code="$(openssl rand -hex 6)"
  sed -e "s|^SESSION_SECRET=.*|SESSION_SECRET=$secret|" \
      -e "s|^ACCESS_CODES=.*|ACCESS_CODES=$code|" \
      -e "s|^PUBLIC_URL=.*|PUBLIC_URL=https://$DOMAIN|" \
      "$DEST/deploy/env.production.example" > "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  echo "    First access code (also stored in $ENV_FILE): $code"
fi

# Personal accounts and shareable passports need to know the public address.
# An .env from an older install has no PUBLIC_URL line at all.
if ! grep -q '^PUBLIC_URL=' "$ENV_FILE"; then
  log "Adding PUBLIC_URL=https://$DOMAIN to $ENV_FILE"
  printf '\n# Public address, for account e-mails and shareable passports.\nPUBLIC_URL=https://%s\n' "$DOMAIN" >> "$ENV_FILE"
fi

log "Building and starting the soh-web container"
APP_VERSION="$(cat "$DEST/VERSION" 2>/dev/null || date +%Y%m%d-%H%M)"
export APP_VERSION
echo "    Version: $APP_VERSION"
docker compose -p soh-web -f "$DEST/deploy/docker-compose.yml" --env-file "$ENV_FILE" up -d --build

log "Waiting for the container to report healthy"
for _ in $(seq 1 30); do
  state="$(docker inspect -f '{{.State.Health.Status}}' soh-web 2>/dev/null || true)"
  [ "$state" = healthy ] && break
  sleep 2
done
[ "$state" = healthy ] || die "soh-web is not healthy (state: $state). See: docker logs soh-web"
docker exec "$CADDY_CONTAINER" wget -qO- http://soh-web:8787/api/health >/dev/null \
  || die "Caddy cannot reach soh-web:8787 on $NETWORK"

CLI=(docker exec soh-web node dist/server/server/cli.js)
if "${CLI[@]}" status | grep -q '"adminConfigured": false'; then
  log "Setting up the admin account"
  "${CLI[@]}" set-password | sed 's/^/    /'
  echo "    Sign in at https://$DOMAIN/admin (you can change the password under Settings)."
fi

if grep -qE "^[[:space:]]*${DOMAIN//./\\.}[[:space:]]*\{" "$CADDYFILE"; then
  log "Caddy already has a block for $DOMAIN; leaving the Caddyfile unchanged"
else
  log "Validating the new Caddy block inside $CADDY_CONTAINER"
  block="$(sed "s/^soh\.doturban\.app {/$DOMAIN {/" "$DEST/deploy/Caddyfile.soh")"
  candidate="$(mktemp)"
  { cat "$CADDYFILE"; printf '\n%s\n' "$block"; } > "$candidate"
  docker cp "$candidate" "$CADDY_CONTAINER:/tmp/Caddyfile.candidate"
  docker exec "$CADDY_CONTAINER" caddy validate --adapter caddyfile --config /tmp/Caddyfile.candidate \
    || { rm -f "$candidate"; die "Caddy rejected the new config; nothing was changed"; }
  rm -f "$candidate"

  backup="$CADDYFILE.bak-$(date +%Y%m%d-%H%M%S)"
  cp -p "$CADDYFILE" "$backup"
  echo "    Backup: $backup"
  # Append in place: the Caddyfile is a single-file bind mount, so its inode must not change.
  printf '\n%s\n' "$block" >> "$CADDYFILE"

  log "Reloading Caddy (graceful, no downtime)"
  if ! docker exec "$CADDY_CONTAINER" caddy reload --config /etc/caddy/Caddyfile; then
    cat "$backup" > "$CADDYFILE"
    docker exec "$CADDY_CONTAINER" caddy reload --config /etc/caddy/Caddyfile || true
    die "Caddy reload failed; the previous Caddyfile was restored"
  fi
fi

log "Done. Open https://$DOMAIN (the certificate is issued on the first request)."
