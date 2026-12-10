#!/bin/bash
# Double-click in Finder to save a backup of all Trackr data (issues, attachments, whiteboards) to your Desktop.
# Trackr pauses for a few seconds so the copy is consistent.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -x /Applications/Docker.app/Contents/Resources/bin/docker ] && export PATH="/Applications/Docker.app/Contents/Resources/bin:$PATH"
OUT="$HOME/Desktop/Trackr backup $(date +%Y-%m-%d_%H%M)"
mkdir -p "$OUT"
P="$(basename "$PWD" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')"
echo "▸ Pausing Trackr"
docker compose stop trackr
trap 'echo "▸ Starting Trackr again"; docker compose start trackr' EXIT
echo "▸ Copying issues, attachments and whiteboards"
docker run --rm -v "${P}_trackr-data:/data:ro" -v "$OUT:/out" alpine tar czf /out/trackr-data.tar.gz -C /data .
osascript -e "display notification \"Saved to your Desktop\" with title \"Trackr backup\""
echo "✓ Backup saved in: $OUT"
open "$OUT"
