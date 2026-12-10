#!/usr/bin/env bash
# Builds Trackr's macOS app and gets the iOS app ready in Xcode, on a Mac with Xcode.
#   ./apps/build-mac.sh                 # macOS .dmg + .zip, then opens the iOS project in Xcode
#   TRACKR_URL=https://trackr.example.com ./apps/build-mac.sh   # apps open that server without asking
#   ./apps/build-mac.sh --mac-only | --ios-only
set -euo pipefail
cd "$(dirname "$0")"
APPS="$PWD"

die() { echo "✗ $*" >&2; exit 1; }
[[ "$(uname)" == "Darwin" ]] || die "Run this on a Mac."
command -v node >/dev/null || die "Install Node.js 22 or newer: brew install node"
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
(( NODE_MAJOR >= 22 )) || die "Node.js $(node -v) is too old; install 22 or newer: brew install node"

MAC=1; IOS=1
case "${1:-}" in --mac-only) IOS=0 ;; --ios-only) MAC=0 ;; esac

if (( MAC )); then
  echo "▸ macOS app"
  cd "$APPS/desktop"
  npm ci --no-audit --no-fund
  npm run dist:mac
  echo "✓ macOS app: $(ls "$APPS"/desktop/release/*.dmg)"
fi

if (( IOS )); then
  command -v xcodebuild >/dev/null || die "Install Xcode from the App Store, open it once, then run: sudo xcode-select -s /Applications/Xcode.app"
  echo "▸ iOS app"
  cd "$APPS/mobile"
  npm ci --no-audit --no-fund
  npm run www
  npx cap sync ios
  # Quick check that it compiles (simulator build, no signing needed)
  xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath build/ios CODE_SIGNING_ALLOWED=NO build -quiet
  echo "✓ iOS project builds. Opening Xcode: pick your team under Signing & Capabilities, then Run (⌘R) on your iPhone, or Product → Archive for TestFlight/App Store."
  npx cap open ios
fi
