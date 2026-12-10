#!/bin/bash
# Double-click in Finder to start Trackr (with Whiteboards and Insights) on this Mac.
# First run: creates the secrets, builds and starts everything, then opens the setup screen in your browser.
# Later runs: starts Trackr again (and rebuilds it after you update the code). Needs Docker Desktop.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
ROOT="$PWD"
PORT="${TRACKR_PORT:-8080}"

dialog() { # message [buttons...]: shows a macOS dialog, prints the button pressed
  local msg="$1"; shift
  local buttons='{"OK"}' default='OK'
  if (($#)); then buttons="{$(printf '"%s",' "$@" | sed 's/,$//')}"; default="${!#}"; fi
  osascript -e "button returned of (display dialog \"${msg//\"/\\\"}\" with title \"Trackr\" buttons $buttons default button \"$default\" with icon note)" 2>/dev/null
}
notify() { osascript -e "display notification \"${1//\"/\\\"}\" with title \"Trackr\"" 2>/dev/null; echo "▸ $1"; }
fail() { echo "✗ $1"; dialog "$1"; exit 1; }

# 1. Docker Desktop
if ! command -v docker >/dev/null 2>&1 && [ -x /Applications/Docker.app/Contents/Resources/bin/docker ]; then
  export PATH="/Applications/Docker.app/Contents/Resources/bin:$PATH"
fi
if ! command -v docker >/dev/null 2>&1; then
  if [ "$(dialog "Trackr runs in Docker Desktop, which isn't installed on this Mac yet.

Install it (choose Apple Silicon or Intel to match this Mac), open it once, then double-click Start Trackr again." "Cancel" "Get Docker Desktop")" = "Get Docker Desktop" ]; then
    open "https://www.docker.com/products/docker-desktop/"
  fi
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  notify "Starting Docker Desktop…"
  open -a Docker 2>/dev/null || fail "Couldn't open Docker Desktop. Open it from Applications, then try again."
  for _ in $(seq 1 90); do docker info >/dev/null 2>&1 && break; sleep 2; done
  docker info >/dev/null 2>&1 || fail "Docker Desktop didn't start in 3 minutes. Open it, wait until it says it's running, then try again."
fi

# 2. Settings for this Mac (made once, kept in .env next to docker-compose.yml)
HOST="$(scutil --get LocalHostName 2>/dev/null || hostname -s).local"
if [ ! -f .env ]; then
  notify "Creating this server's secrets…"
  rand() { openssl rand -hex "$1"; }
  CODE="$(openssl rand -hex 5 | tr 'a-f' 'A-F' | sed 's/\(.....\)\(.....\)/\1-\2/')"
  umask 077
  cat > .env <<ENV
# Made by "Start Trackr.command" on $(date). Keep this file private: it holds this server's secrets.
SSO_SECRET=$(rand 32)
DB_PASSWORD=$(rand 16)
ENCRYPTION_KEY=$(rand 32)
TRACKR_PORT=$PORT
# The address teammates on your network use (this Mac's name)
APP_URL=http://$HOST:$PORT
TRACKR_SETUP_CODE=$CODE
COOKIE_SECURE=false
ENV
fi
set -a; . ./.env; set +a
PORT="${TRACKR_PORT:-8080}"

# 3. Build (first time, or after updating the code) and start
notify "Starting Trackr. The first time takes a few minutes…"
if ! docker compose up -d --build; then
  fail "Trackr didn't start. The Terminal window shows what went wrong."
fi

# 4. Wait until it answers, then open it
LOCAL="http://localhost:$PORT"
# open it at the address saved in .env, so links (and Whiteboards sign-in) stay on one address
URL="${APP_URL:-$LOCAL}"
for _ in $(seq 1 90); do curl -fs -o /dev/null "$LOCAL/rest/setup/1.0/status" && break; sleep 2; done
curl -fs -o /dev/null "$LOCAL/rest/setup/1.0/status" || fail "Trackr started but isn't answering on $LOCAL yet. Wait a minute and open it in your browser."
curl -fs -o /dev/null --max-time 3 "$URL/health" || URL="$LOCAL"
if curl -fs "$LOCAL/rest/setup/1.0/status" | grep -q '"needsSetup":true'; then
  open "$URL/setup?code=${TRACKR_SETUP_CODE:-}"
  notify "Trackr is running. Finish the setup in your browser."
else
  open "$URL"
  notify "Trackr is running."
fi
cat <<MSG

✓ Trackr is running.
  Address:  $URL   (for everyone on your network; this Mac must stay awake)

  It starts again by itself whenever Docker Desktop starts. To stop it, double-click "Stop Trackr".
  You can close this window.
MSG
