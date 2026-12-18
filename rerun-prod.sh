#!/bin/bash
# Called by CI from the event-saver checkout on main.
set -euo pipefail

COMPOSE=(docker compose -p event-saver -f docker-compose.yaml)
ROUTE=/etc/nginx/snippets/event-saver-active.conf
SOCKET=/run/nginx-event-saver-health.sock
exec 9>/run/lock/wotstat-event-saver.lock
flock -n 9 || { echo "A deployment is already running" >&2; exit 1; }

probe() {
  curl -q --noproxy '*' -fsS --max-time 3 --unix-socket "$SOCKET" \
    -o /dev/null -D - http://localhost/api |
    awk 'tolower($1)=="x-event-upstream:" {sub(/\r$/, "", $2); print $2}'
}

route() {
  printf 'server 127.0.0.1:%s max_fails=0;\nserver 127.0.0.1:%s backup max_fails=0;\n' "$1" "$2"
}

# If an earlier deploy stopped midway there may be TWO running containers.
# Always establish which one nginx is actually using before touching either.
running=$("${COMPOSE[@]}" ps --status running --services)
blue=0; green=0
if grep -qx event-saver-blue <<<"$running"; then blue=1; fi
if grep -qx event-saver-green <<<"$running"; then green=1; fi
if (( blue && green )); then
  case "$(probe)" in
    127.0.0.1:9100) green=0 ;;
    127.0.0.1:9101) blue=0 ;;
    *) echo "Cannot identify the active container, keeping both" >&2; exit 1 ;;
  esac
fi

ACTIVE=""
if (( green )); then
  ACTIVE=event-saver-green
  IDLE=event-saver-blue
  port=9100; other=9101
else
  if (( blue )); then ACTIVE=event-saver-blue; fi
  IDLE=event-saver-green
  port=9101; other=9100
fi

if [[ ! -f "$ROUTE" || -L "$ROUTE" ]]; then
  echo "Install the nginx event-saver configuration before deployment" >&2
  exit 1
fi
if ! cmp -s "$ROUTE" <(route 9100 9101) && ! cmp -s "$ROUTE" <(route 9101 9100); then
  echo "Unrecognised nginx route, leaving it untouched" >&2
  exit 1
fi

echo "Deploying $IDLE (active: ${ACTIVE:-none})"
"${COMPOSE[@]}" build --pull "$IDLE"
"${COMPOSE[@]}" up -d --wait --wait-timeout 120 "$IDLE"
curl -q --noproxy '*' -fsS --max-time 3 -o /dev/null "http://127.0.0.1:$port/api"

# Atomically select the healthy container. Do not stop either during a rollback.
work=$(mktemp -d "$(dirname "$ROUTE")/.event-saver.XXXXXX")
pending=0
cleanup() {
  status=$?
  trap - EXIT INT TERM
  if (( pending )); then
    echo "Switch failed, restoring nginx route and keeping both containers" >&2
    if ! mv -f "$work/before" "$ROUTE" || ! nginx -t || ! systemctl reload nginx; then
      echo "Check $work and nginx before another deployment" >&2
      exit 1
    fi
    status=1
  fi
  rm -f "$work/before" "$work/next"
  rmdir "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
cp -p "$ROUTE" "$work/before"
route "$port" "$other" > "$work/next"
chmod 644 "$work/next"
pending=1
mv -f "$work/next" "$ROUTE"
nginx -t
systemctl reload nginx

# Old workers can still accept requests briefly after the first successful probe.
deadline=$((SECONDS + 15))
matches=0
while (( matches < 2 )); do
  if [[ "$(probe 2>/dev/null || true)" == "127.0.0.1:$port" ]]; then
    (( ++matches ))
  else
    matches=0
  fi
  if (( matches == 2 )); then break; fi
  (( SECONDS < deadline )) || exit 1
  sleep 0.5
done
pending=0

if [[ -n "$ACTIVE" ]]; then
  # Compose waits for Bun to drain accepted events within stop_grace_period.
  old_id=$("${COMPOSE[@]}" ps -q "$ACTIVE")
  "${COMPOSE[@]}" stop "$ACTIVE"
  if [[ -n "$old_id" ]]; then
    code=$(docker inspect --format '{{.State.ExitCode}}' "$old_id")
    if [[ "$code" != 0 ]]; then
      echo "Warning: $ACTIVE exited with code $code. Some events may be missing." >&2
    fi
  fi
  "${COMPOSE[@]}" rm -f "$ACTIVE"
fi
"${COMPOSE[@]}" up -d --no-recreate --remove-orphans redis "$IDLE"
docker image prune -f > /dev/null
echo "Deploy finished: $IDLE is live"
