#!/usr/bin/env bash
# new_cruise.sh - create a cruise folder for the hydra-glider app.
#
#   new_cruise.sh <VESSEL-YYNN> [--gliders selkie:1104,unit_1272:1272]
#                 [--start YYYY-MM-DD] [--root DIR] [--set-current] [--no-git]
#
# VESSEL-YYNN: vessel name in capitals, YY = year, NN = the cruise's sequence
# number in that year, e.g. HYDRA-2623, DAGON-2605.
#
# Layout created under the root (default /var/lib/hydra-glider, or $HYDRA_ROOT):
#
#   shared/cache/            dbdreader *.cac, shared by all cruises
#   shared/secrets/          local.json (SFMC login), shared by all cruises
#   cruises/<ID>/            this cruise = the app's HYDRA_HOME
#   current -> cruises/<ID>  what the services use (only with --set-current)
#
# Safe to run: it never overwrites an existing cruise. Works on Linux and macOS
# with plain bash. It does not touch secrets; you put local.json in place.
set -euo pipefail

die() { echo "new_cruise.sh: $*" >&2; exit 1; }
usage() { sed -n '2,19p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit "${1:-1}"; }

ROOT="${HYDRA_ROOT:-/var/lib/hydra-glider}"
ID=""; GLIDERS=""; START="$(date +%Y-%m-%d)"; SET_CURRENT=0; USE_GIT=1

while [ $# -gt 0 ]; do
  case "$1" in
    --root)        [ $# -ge 2 ] || usage; ROOT="$2"; shift ;;
    --gliders)     [ $# -ge 2 ] || usage; GLIDERS="$2"; shift ;;
    --start)       [ $# -ge 2 ] || usage; START="$2"; shift ;;
    --set-current) SET_CURRENT=1 ;;
    --no-git)      USE_GIT=0 ;;
    -h|--help)     usage 0 ;;
    -*)            die "unknown option $1 (try --help)" ;;
    *)             [ -z "$ID" ] || die "only one cruise ID allowed"; ID="$1" ;;
  esac
  shift
done

[ -n "$ID" ] || usage
[[ "$ID" =~ ^[A-Z][A-Z0-9]*-[0-9]{4}$ ]] \
  || die "bad cruise ID '$ID'. Expected VESSEL-YYNN, e.g. HYDRA-2623"
[[ "$START" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] \
  || die "--start must be YYYY-MM-DD"

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXAMPLE="$REPO/config.example/mission"
[ -d "$EXAMPLE" ] || die "missing $EXAMPLE (run from a complete checkout)"

# validate glider list before creating anything
GLIDER_NAMES=(); GLIDER_SERIALS=()
if [ -n "$GLIDERS" ]; then
  IFS=',' read -ra ITEMS <<< "$GLIDERS"
  for item in "${ITEMS[@]}"; do
    name="${item%%:*}"; serial=""
    case "$item" in *:*) serial="${item#*:}" ;; esac
    [[ "$name" =~ ^[a-z][a-z0-9_]*$ ]] \
      || die "bad glider name '$name' (lowercase letters, digits, _; it must equal the SFMC glider name)"
    [[ -z "$serial" || "$serial" =~ ^[A-Za-z0-9._-]+$ ]] || die "bad serial '$serial'"
    GLIDER_NAMES+=("$name"); GLIDER_SERIALS+=("${serial:-TODO}")
  done
fi

CRUISE="$ROOT/cruises/$ID"
[ ! -e "$CRUISE" ] || die "$CRUISE already exists (not touching it)"

# ---- shared folders (kept across cruises) -------------------------------
mkdir -p "$ROOT/shared/cache" "$ROOT/shared/secrets" "$ROOT/cruises"
chmod 700 "$ROOT/shared/secrets"

# ---- this cruise: the app's HYDRA_HOME ----------------------------------
mkdir -p "$CRUISE"/config/mission "$CRUISE"/state/ingest "$CRUISE"/state/process \
         "$CRUISE"/data "$CRUISE"/products "$CRUISE"/www/interactive \
         "$CRUISE"/www/status "$CRUISE"/logs/ingest "$CRUISE"/logs/process
# relative links, so the whole root can be moved or restored elsewhere
ln -s ../../../shared/secrets "$CRUISE/config/secrets"
ln -s ../../../shared/cache   "$CRUISE/data/cache"

cp "$EXAMPLE/ingest.json" "$CRUISE/config/mission/ingest.json"
cp "$EXAMPLE"/battery_*.json "$CRUISE/config/mission/"

if [ "${#GLIDER_NAMES[@]}" -gt 0 ]; then
  i=0
  for name in "${GLIDER_NAMES[@]}"; do
    sed -e "s|@GLIDER@|$name|g" \
        -e "s|@SERIAL@|${GLIDER_SERIALS[$i]}|g" \
        -e "s|@START@|$START|g" \
        -e "s|@START_COMPACT@|${START//-/}|g" \
        "$EXAMPLE/deployment.template.yml" > "$CRUISE/config/mission/deployment_$name.yml"
    i=$((i + 1))
  done
else
  # keeps the template at hand; its name does not match deployment_*.yml, so
  # it does not add a glider
  cp "$EXAMPLE/deployment.template.yml" "$CRUISE/config/mission/"
fi

VESSEL="${ID%-*}"; YY="${ID#*-}"; YY="${YY%??}"; NN="${ID: -2}"
cat > "$CRUISE/cruise.yaml" <<EOT
# Describes this cruise. Config for the app is in config/mission/.
id: $ID
vessel: $VESSEL
year: 20$YY
sequence: "$NN"
created: $(date +%Y-%m-%d)
status: planning        # planning | active | complete | archived
gliders: [$(IFS=,; echo "${GLIDER_NAMES[*]:-}" | sed 's/,/, /g')]
notes: |
EOT

cat > "$CRUISE/README.md" <<EOT
# $ID

HYDRA_HOME for the hydra-glider app. Layout: see docs/PATHS.md in the app repo.

- config/mission/   deployment_<glider>.yml (one per glider), battery_*.json, ingest.json
- config/secrets/   -> shared/secrets (SFMC login, never in git)
- data/             downloads; data/cache -> shared/cache
- state/ products/ www/ logs/   generated, not in git
EOT

cat > "$CRUISE/.gitignore" <<'EOT'
data/
state/
products/
www/
logs/
config/secrets
EOT

if [ "$USE_GIT" = 1 ] && command -v git >/dev/null 2>&1; then
  ( cd "$CRUISE" && git init -q -b main 2>/dev/null || git init -q
    git add -A
    git -c user.name="${GIT_AUTHOR_NAME:-hydra-glider}" \
        -c user.email="${GIT_AUTHOR_EMAIL:-hydra-glider@localhost}" \
        commit -q -m "Create cruise $ID" && echo "git: config committed in $CRUISE" ) \
    || echo "git: repo created but not committed"
fi

if [ "$SET_CURRENT" = 1 ]; then
  ln -sfn "cruises/$ID" "$ROOT/current"
  echo "current -> cruises/$ID   (restart the services to pick it up)"
fi

cat <<EOT

Created $CRUISE

Next:
  1. Put the SFMC login in  $ROOT/shared/secrets/local.json  (chmod 600)
  2. Put the *.cac cache files in  $ROOT/shared/cache/
  3. Edit the TODO fields in  $CRUISE/config/mission/deployment_*.yml
  4. Run the app with  HYDRA_HOME=$ROOT/current  (use --set-current),
     or HYDRA_HOME=$CRUISE
EOT
