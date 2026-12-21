#!/usr/bin/env bash
# install_web.sh - serve the cruise's web pages on the ship network with nginx.
#
#   deploy/install_web.sh [--print] [--root DIR] [--port N]
#
#   --print   only show the nginx config, change nothing
#   --root    data root (default /var/lib/hydra-glider or $HYDRA_ROOT)
#   --port    port to listen on (default 8080, so it never clashes with a
#             site already on port 80)
#
# Serves ONLY <root>/current/www/, read-only. Config, secrets, raw data and
# state are not reachable. Needs nginx (sudo apt install --no-install-recommends nginx).
set -euo pipefail

die() { echo "install_web.sh: $*" >&2; exit 1; }

ROOT="${HYDRA_ROOT:-/var/lib/hydra-glider}"; PORT=8080; PRINT=0
while [ $# -gt 0 ]; do
  case "$1" in
    --print) PRINT=1 ;;
    --root)  [ $# -ge 2 ] || die "--root needs a value"; ROOT="$2"; shift ;;
    --port)  [ $# -ge 2 ] || die "--port needs a value"; PORT="$2"; shift ;;
    -h|--help) sed -n '2,13p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $1" ;;
  esac
  shift
done
[[ "$PORT" =~ ^[0-9]+$ ]] || die "--port must be a number"

conf() {
cat <<EOT
# hydra-glider: read-only static pages for the active cruise
server {
    listen $PORT;
    server_name _;

    root $ROOT/current/www;
    index index.html;
    autoindex off;

    # the interactive pages are large; compress them for the ship network
    gzip on;
    gzip_min_length 1k;
    gzip_types text/css application/javascript application/json;

    location = / { return 302 /status/; }

    # pages refresh themselves; never serve a stale copy
    location ~* \.html\$ { add_header Cache-Control "no-cache"; }

    location ~ /\. { deny all; }
    # read-only: nothing but GET and HEAD
    if (\$request_method !~ ^(GET|HEAD)\$) { return 405; }
}
EOT
}

if [ "$PRINT" = 1 ]; then conf; exit 0; fi

# on Debian nginx is in /usr/sbin, which is not on a normal user's PATH
PATH="$PATH:/usr/sbin:/usr/local/sbin"
command -v nginx >/dev/null || die "nginx not installed: sudo apt install --no-install-recommends nginx"
[ -d "$ROOT/current/www" ]  || die "$ROOT/current/www missing: run deploy/new_cruise.sh ... --set-current"

TARGET=/etc/nginx/conf.d/hydra-glider.conf
echo "Writing $TARGET (port $PORT)"
conf | sudo tee "$TARGET" >/dev/null
if ! sudo nginx -t; then
  sudo rm -f "$TARGET"
  die "nginx rejected the config; it was removed again"
fi
sudo systemctl enable --now nginx
sudo systemctl reload nginx

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo
echo "Open from any computer on the ship network:"
echo "  http://${IP:-<server-ip>}:$PORT/          (status page)"
echo "  http://${IP:-<server-ip>}:$PORT/interactive/all_gliders.html   (after processing has run)"
