#!/usr/bin/env bash
# Removes the SOH web scanner. Run as root: sudo bash deploy/uninstall.sh [domain]
# Stops the container and removes the Caddy block; keeps /opt/soh-web (delete it yourself).
set -euo pipefail
DOMAIN="${1:-soh.doturban.app}"
CADDYFILE="${CADDYFILE:-/home/sxn/urban/backend/infra/load-balancing/Caddyfile}"
CADDY_CONTAINER="${CADDY_CONTAINER:-urban-caddy}"
[ "$(id -u)" -eq 0 ] || { echo "run with sudo" >&2; exit 1; }

backup="$CADDYFILE.bak-$(date +%Y%m%d-%H%M%S)"
cp -p "$CADDYFILE" "$backup"
# Drop everything from the SOH marker comment to the end of its site block.
awk -v d="$DOMAIN" '
  /^# --- SOH web scanner/ { skip=1; next }
  skip && $0 ~ "^"d" \\{" { inblock=1; next }
  skip && inblock && /^}/ { skip=0; inblock=0; next }
  skip { next }
  { print }
' "$backup" > "$CADDYFILE.tmp"
cat "$CADDYFILE.tmp" > "$CADDYFILE" && rm -f "$CADDYFILE.tmp"
docker exec "$CADDY_CONTAINER" caddy reload --config /etc/caddy/Caddyfile
docker rm -f soh-web 2>/dev/null || true
echo "Removed. Caddyfile backup: $backup"
