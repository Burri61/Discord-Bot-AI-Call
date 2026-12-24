#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js was not found." >&2
  exit 1
fi

PORT="$(node -p "require('dotenv').config({ quiet: true }); Number(process.env.UI_PORT) || 3847")"
URL="http://127.0.0.1:$PORT"

is_server_ready() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsS --max-time 2 "$URL/api/state" >/dev/null 2>&1
    return $?
  fi
  node -e "fetch('$URL/api/state').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1
}

if ! is_server_ready; then
  mkdir -p "$ROOT_DIR/data"
  nohup node "$ROOT_DIR/index.js" >"$ROOT_DIR/data/bot.log" 2>&1 &

  for _ in $(seq 1 30); do
    sleep 0.3
    if is_server_ready; then
      break
    fi
  done
  if ! is_server_ready; then
    echo "Dashboard did not start. See data/bot.log." >&2
    exit 1
  fi
fi

for browser in brave brave-browser chromium google-chrome vivaldi microsoft-edge; do
  if command -v "$browser" >/dev/null 2>&1; then
    nohup "$browser" --app="$URL" >/dev/null 2>&1 &
    exit 0
  fi
done

if command -v xdg-open >/dev/null 2>&1; then
  nohup xdg-open "$URL" >/dev/null 2>&1 &
else
  echo "Dashboard available at $URL"
fi
