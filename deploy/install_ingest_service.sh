#!/usr/bin/env bash
# install_ingest_service.sh - run the ingester as a systemd service: starts at
# boot, restarts if it crashes or the connection drops.
#
#   deploy/install_ingest_service.sh [--print] [--root DIR] [--user NAME]
#
#   --print   only show the unit file, change nothing
#   --root    data root (default /var/lib/hydra-glider or $HYDRA_ROOT)
#   --user    account the service runs as (default: you)
#
# It uses HYDRA_HOME=<root>/current, so switching cruise is: re-point `current`
# (new_cruise.sh --set-current) and `sudo systemctl restart hydra-ingest`.
# Needs sudo to write /etc/systemd/system. Logs: journalctl -u hydra-ingest -f
set -euo pipefail

die() { echo "install_ingest_service.sh: $*" >&2; exit 1; }

ROOT="${HYDRA_ROOT:-/var/lib/hydra-glider}"; RUN_USER="$(id -un)"; PRINT=0
while [ $# -gt 0 ]; do
  case "$1" in
    --print) PRINT=1 ;;
    --root)  [ $# -ge 2 ] || die "--root needs a value"; ROOT="$2"; shift ;;
    --user)  [ $# -ge 2 ] || die "--user needs a value"; RUN_USER="$2"; shift ;;
    -h|--help) sed -n '2,13p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $1" ;;
  esac
  shift
done

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NODE="$(command -v node || true)"

unit() {
cat <<EOT
[Unit]
Description=hydra-glider ingest (SFMC download + status page)
After=network-online.target
Wants=network-online.target
# stop a crash loop from hammering SFMC: 10 failures in 10 minutes -> give up
StartLimitIntervalSec=600
StartLimitBurst=10

[Service]
Type=simple
User=$RUN_USER
WorkingDirectory=$REPO/ingest
Environment=HYDRA_HOME=$ROOT/current
ExecStart=${NODE:-/usr/bin/node} src/index.js
Restart=always
RestartSec=30
# read-only system, writes only to the data root
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=read-only
ReadWritePaths=$ROOT
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOT
}

if [ "$PRINT" = 1 ]; then unit; exit 0; fi

[ -n "$NODE" ]                                  || die "node not found"
command -v unzip >/dev/null                      || die "unzip not found (sudo apt install unzip): the ingester needs it to unpack downloads"
[ -f "$REPO/ingest/src/index.js" ]              || die "ingest code not found in $REPO"
[ -d "$ROOT/current" ]                          || die "$ROOT/current missing: run deploy/new_cruise.sh ... --set-current"
[ -f "$ROOT/shared/secrets/local.json" ]        || die "SFMC login missing: $ROOT/shared/secrets/local.json"
[ -d "$REPO/ingest/node_modules/sfmc" ]         || die "run npm install in $REPO/ingest first"
id "$RUN_USER" >/dev/null 2>&1                  || die "no such user: $RUN_USER"

echo "Installing /etc/systemd/system/hydra-ingest.service (runs as $RUN_USER, HYDRA_HOME=$ROOT/current)"
unit | sudo tee /etc/systemd/system/hydra-ingest.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now hydra-ingest
sleep 3
systemctl --no-pager --lines=8 status hydra-ingest || true
echo
echo "Follow the log:  journalctl -u hydra-ingest -f"
echo "Restart:         sudo systemctl restart hydra-ingest"
echo "Stop for good:   sudo systemctl disable --now hydra-ingest"
