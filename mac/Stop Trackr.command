#!/bin/bash
# Double-click in Finder to stop Trackr. Your data stays; "Start Trackr" brings it back.
cd "$(dirname "$0")/.." || exit 1
[ -x /Applications/Docker.app/Contents/Resources/bin/docker ] && export PATH="/Applications/Docker.app/Contents/Resources/bin:$PATH"
docker compose --profile previous-whiteboards stop && osascript -e 'display notification "Trackr stopped. Your data is kept." with title "Trackr"'
echo "✓ Trackr stopped. You can close this window."
