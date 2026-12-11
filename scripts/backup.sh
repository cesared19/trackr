#!/usr/bin/env bash
# Backs up all of Trackr's data (database, attachments, Docs, Whiteboards, Tests, secret.key) from the Docker volume
# into a dated .tar.gz, keeping the last 14. Trackr pauses for a few seconds so the copy is consistent.
#   scripts/backup.sh                    # into ./backups
#   scripts/backup.sh /srv/backups       # elsewhere
# Every night at 03:15, with cron:  15 3 * * *  cd /path/to/trackr && scripts/backup.sh >> backups/backup.log 2>&1
# Restore: docker compose stop trackr && docker compose run --rm --no-deps -T --entrypoint sh trackr \
#            -c 'rm -rf /data/* && tar xzf - -C /data' < backups/trackr-….tar.gz && docker compose start trackr
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:-backups}"
KEEP="${KEEP:-14}"
mkdir -p "$OUT"
FILE="$OUT/trackr-$(date +%Y-%m-%d_%H%M).tar.gz"
echo "▸ Pausing Trackr"
docker compose stop trackr
trap 'echo "▸ Starting Trackr again"; docker compose start trackr' EXIT
echo "▸ Copying /data to $FILE"
docker compose run --rm --no-deps -T --entrypoint tar trackr czf - -C /data . > "$FILE.part"
mv "$FILE.part" "$FILE"
ls -1t "$OUT"/trackr-*.tar.gz | tail -n +$((KEEP + 1)) | xargs -r rm --
echo "✓ $(du -h "$FILE" | cut -f1) saved in $FILE"
