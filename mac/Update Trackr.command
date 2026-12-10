#!/bin/bash
# Double-click in Finder to update Trackr to the latest version, then restart it.
# Your data (issues, attachments, whiteboards) is kept: it lives in Docker, not in this folder.
# Works on a folder that came from a .zip download too: the first run links it to GitHub.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
REPO="https://github.com/cesared19/trackr.git"

dialog() { osascript -e "display dialog \"${1//\"/\\\"}\" with title \"Trackr\" buttons {\"OK\"} default button \"OK\" with icon note" >/dev/null 2>&1; }
fail() { echo "✗ $1"; dialog "$1"; exit 1; }

if ! xcode-select -p >/dev/null 2>&1; then
  xcode-select --install 2>/dev/null
  fail "Updating needs Apple's command line tools (they include git). A window to install them has opened: click Install, wait until it finishes, then double-click Update Trackr again."
fi

# First run on a folder from a .zip: link it to GitHub, keeping .env and your data
if [ ! -d .git ]; then
  echo "▸ Linking this folder to GitHub (one time only)…"
  git init -q && git remote add origin "$REPO" || fail "Couldn't set up git in this folder."
fi
git config credential.helper osxkeychain   # remember the GitHub token in the Keychain

OLD="$(git rev-parse -q --verify HEAD 2>/dev/null || true)"
echo "▸ Downloading the latest version…"
echo "  (If asked: Username = your GitHub user name, Password = a GitHub token, see README → Updating.)"
git fetch -q origin main || fail "Couldn't download the update from GitHub. Check the internet connection and your GitHub token (README → Updating), then try again."

if [ -z "$OLD" ]; then
  # Folder from a .zip: replace the program files with the GitHub copy. .env and data/ aren't in git, so they stay.
  git reset -q --hard origin/main && git branch -q -M main && git branch -q -u origin/main main || fail "Couldn't apply the update."
elif [ "$OLD" = "$(git rev-parse origin/main)" ]; then
  echo "✓ Trackr is already up to date."
else
  if ! git merge -q --ff-only origin/main; then
    fail "Files in this folder were changed by hand, so the update wasn't applied. In Terminal, in this folder, run:  git status  to see which ones."
  fi
fi

if [ -n "$OLD" ] && [ "$OLD" != "$(git rev-parse HEAD)" ]; then
  echo "▸ What's new:"; git log --format='  • %s' "$OLD..HEAD"
fi

echo "▸ Restarting Trackr with the new version…"
exec "./mac/Start Trackr.command"
