#!/bin/bash
# Double-click in Finder to save a backup of all Trackr data (issues, attachments, whiteboards) to your Desktop.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -x /Applications/Docker.app/Contents/Resources/bin/docker ] && export PATH="/Applications/Docker.app/Contents/Resources/bin:$PATH"
OUT="$HOME/Desktop/Trackr backup $(date +%Y-%m-%d_%H%M)"
mkdir -p "$OUT"
P="$(basename "$PWD" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')"
echo "▸ Whiteboards database"
docker compose exec -T db pg_dump -U cobord -d cobord > "$OUT/cobord.sql"
for v in trackr-data cobord-data; do
  echo "▸ $v"
  docker run --rm -v "${P}_${v}:/data:ro" -v "$OUT:/out" alpine tar czf "/out/$v.tar.gz" -C /data .
done
osascript -e "display notification \"Saved to your Desktop\" with title \"Trackr backup\""
echo "✓ Backup saved in: $OUT"
open "$OUT"
