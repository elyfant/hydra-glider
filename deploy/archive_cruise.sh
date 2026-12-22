#!/usr/bin/env bash
# archive_cruise.sh - pack a finished cruise into one verified archive file.
#
#   archive_cruise.sh <VESSEL-YYNN> [--root DIR] [--dest DIR]
#
#   --root   data root (default /var/lib/hydra-glider, or $HYDRA_ROOT)
#   --dest   where archives are written (default <root>/archive)
#
# Writes <dest>/<ID>.tar.gz and <ID>.tar.gz.sha256. The archive holds the whole
# cruise (config, raw data, state, products, pages, logs) plus a copy of the
# shared .cac cache, which is needed to decode the raw files. The SFMC login is
# NEVER included. It is unpacked again and compared before it counts as done.
# Nothing is deleted: removing the original stays your decision.
set -euo pipefail

die() { echo "archive_cruise.sh: $*" >&2; exit 1; }

ROOT="${HYDRA_ROOT:-/var/lib/hydra-glider}"; DEST=""; ID=""
while [ $# -gt 0 ]; do
  case "$1" in
    --root) [ $# -ge 2 ] || die "--root needs a value"; ROOT="$2"; shift ;;
    --dest) [ $# -ge 2 ] || die "--dest needs a value"; DEST="$2"; shift ;;
    -h|--help) sed -n '2,14p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) die "unknown option $1" ;;
    *) [ -z "$ID" ] || die "only one cruise ID allowed"; ID="$1" ;;
  esac
  shift
done
[[ "$ID" =~ ^[A-Z][A-Z0-9]*-[0-9]{4}$ ]] || die "give a cruise ID, e.g. HYDRA-2623"
DEST="${DEST:-$ROOT/archive}"
CRUISE="$ROOT/cruises/$ID"
[ -d "$CRUISE" ] || die "no such cruise: $CRUISE"
OUT="$DEST/$ID.tar.gz"
[ ! -e "$OUT" ] || die "$OUT already exists (move it away first)"

# a cruise the service is still writing to cannot be archived consistently
if [ "$(cd "$ROOT/current" 2>/dev/null && pwd -P || true)" = "$(cd "$CRUISE" && pwd -P)" ] \
   && command -v systemctl >/dev/null 2>&1 \
   && systemctl is-active --quiet hydra-ingest; then
  die "$ID is the current cruise and hydra-ingest is running.
  Stop it first:   sudo systemctl stop hydra-ingest
  or switch to the next cruise (new_cruise.sh ... --set-current, then restart)."
fi

# record the state, so the archived copy says so too
STATUS_BEFORE=""
if [ -f "$CRUISE/cruise.yaml" ]; then
  STATUS_BEFORE="$(cat "$CRUISE/cruise.yaml")"
  sed "s/^status:.*/status: archived        # $(date +%Y-%m-%d)/" \
    "$CRUISE/cruise.yaml" > "$CRUISE/cruise.yaml.tmp"
  mv "$CRUISE/cruise.yaml.tmp" "$CRUISE/cruise.yaml"
fi

mkdir -p "$DEST"
CHECK="$(mktemp -d "$DEST/.check.XXXXXX")"
DONE=0
cleanup() {
  rm -rf "$CHECK" "$OUT.partial"
  # if anything failed, put cruise.yaml back as it was
  if [ "$DONE" = 0 ] && [ -n "$STATUS_BEFORE" ]; then
    printf '%s\n' "$STATUS_BEFORE" > "$CRUISE/cruise.yaml"
  fi
}
trap cleanup EXIT

echo "Packing $CRUISE ..."
# -h follows links, so data/cache is stored as real files
tar -C "$ROOT/cruises" -h --exclude="$ID/config/secrets" --exclude='*.tmp' \
    -czf "$OUT.partial" "$ID"

if tar -tzf "$OUT.partial" | grep -E '(^|/)(secrets/|local\.json$)' >/dev/null; then
  die "the archive would contain the SFMC login; nothing was written"
fi

echo "Verifying (unpack and compare) ..."
tar -C "$CHECK" -xzf "$OUT.partial"
diff -rq -x secrets -x '*.tmp' "$CRUISE" "$CHECK/$ID" \
  || die "the unpacked copy differs from the original; nothing was written"

mv "$OUT.partial" "$OUT"
( cd "$DEST"
  if command -v sha256sum >/dev/null; then sha256sum "$ID.tar.gz"
  else shasum -a 256 "$ID.tar.gz"; fi > "$ID.tar.gz.sha256" )
DONE=1

echo
echo "Archived: $OUT  ($(du -h "$OUT" | cut -f1), $(tar -tzf "$OUT" | grep -vc '/$') files)"
echo "Checksum: $OUT.sha256"
echo
echo "This copy is on the same computer. Copy both files somewhere else, e.g."
echo "from your own machine:  scp <server>:'$OUT*' ."
echo "Only after that copy is checked, consider removing $CRUISE."
