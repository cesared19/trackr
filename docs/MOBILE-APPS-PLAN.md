# Mobile apps: where they stand, and the steps to an easy download

## Where they stand (December 2026)

| | State | What's missing for an easy download |
|---|---|---|
| **Android** | `apps/mobile` builds. One APK exists, `release/Trackr-1.0.0.apk` (version 1.0, versionCode 1). It is a **debug build**, signed with the debug key, and it's only on the build machine: it isn't in git or attached to the GitHub release. | A release key, a signed APK (or Play bundle), and a place people get it from. |
| **iOS** | `apps/mobile/ios` is ready (`./apps/build-mac.sh` on a Mac). It has **never been signed or installed**: that needs a Mac with Xcode and an Apple Developer account. | An Apple Developer account, a signed build, and TestFlight (or similar). |
| **Web app** | Installable today: Chrome and Android offer **Install**; on iPhone, Safari → Share → **Add to Home Screen**. | Nothing. It's the stopgap while the steps below are done. |
| **macOS / Windows** | Unsigned zips and an `.exe` exist on the build machine (`apps/desktop/release`), not published. | Out of scope here. |

Things that make this easier than it sounds:

- **The apps are thin.** They open your Trackr server, so every Trackr update reaches them at once. A new app build is needed only when the app itself changes (icon, sign-in, permissions), a few times a year.
- **They already sign in with Google in the system browser** (`trackr://signed-in`), so they work with single sign-on.
- **The server address can be built in** with `TRACKR_URL`, so people only sign in.

Two decisions to make before the first real build, because they can't change later:

1. **The app ID.** It's `com.trackr.app` today. Stores tie an app to its ID for good, so pick your own, such as `com.yourcompany.trackr`. Android builds take it from `TRACKR_APP_ID=com.yourcompany.trackr`; on iOS it's set once in Xcode (phase 2).
2. **The Android release key.** Every update must be signed with the same key. Lose it and nobody can update; they uninstall and install again. Make it once, and keep two copies, for example in a password manager and on an offline drive.

## The plan

The quickest route to "tap a link and install" is in phases. Each phase is useful on its own.

### Phase 1: Android from your own server, this week (free)

1. **Make the release key** (once, on your Mac):

   ```bash
   keytool -genkeypair -v -keystore trackr-release.jks -alias trackr -keyalg RSA -keysize 4096 -validity 10000
   ```

   Store `trackr-release.jks` and its password in your password manager. Never commit them.
2. **Point the build at it.** Create `apps/mobile/android/keystore.properties` (git ignores it):

   ```properties
   storeFile=/full/path/to/trackr-release.jks
   storePassword=…
   keyAlias=trackr
   keyPassword=…
   ```

3. **Build the signed APK** with your server and app ID built in:

   ```bash
   cd apps/mobile && npm install
   ```

   ```bash
   TRACKR_URL=https://trackr.yourcompany.com TRACKR_APP_ID=com.yourcompany.trackr npm run android:apk
   ```

   The APK is `apps/mobile/android/app/build/outputs/apk/release/app-release.apk`.
4. **Publish it.** Attach it to the GitHub release (`v1.0.0` → Edit → drag the file in), or put it on the Trackr server (see phase 3).
5. **Install it on a phone:** open the link and allow "Install unknown apps" for the browser when Android asks. Anyone with the old debug APK uninstalls it first, because it's signed with a different key.

### Phase 2: iPhone through TestFlight, about a week (US$99 a year)

TestFlight is Apple's way to install apps that aren't on the App Store: people install the TestFlight app, tap your invite link, and get updates on their own.

1. **Join the Apple Developer Program** as an individual or organization (organization needs a D-U-N-S number, which can take days). Approval usually takes a day or two.
2. **Create the app** in App Store Connect → Apps → **+**, with the bundle ID chosen above (register it first under Certificates, Identifiers & Profiles → Identifiers).
3. **Build and upload** on your Mac:

   ```bash
   TRACKR_URL=https://trackr.yourcompany.com TRACKR_APP_ID=com.yourcompany.trackr ./apps/build-mac.sh --ios-only
   ```

   In Xcode, under **Signing & Capabilities**: choose your team, and set **Bundle Identifier** to the app ID chosen above (Xcode keeps its own; `TRACKR_APP_ID` sets it only for Android). Then **Product → Archive** → **Distribute App** → **TestFlight & App Store**.
4. **Invite people:**
   - **Internal testers** (up to 100 people in your App Store Connect team) get builds right away.
   - **External testers** (up to 10,000, by email or a **public link**) need a short Beta App Review for the first build.

   For a team, the public link is the easiest: one link for everyone.
5. **Keep it alive:** each TestFlight build expires after 90 days, so upload a new build (same steps) at least every three months. Raise the build number each time.

### Phase 3: one "Get the app" page on Trackr (I can build this)

A page at `https://trackr.yourcompany.com/apps`, linked from the account menu and the sign-in page, so nobody needs GitHub:

- It shows the right button for the phone it's opened on: **Download for Android** (the signed APK, kept on the server) or **Get it on iPhone** (your TestFlight public link).
- It shows a QR code on computers, to scan with a phone.
- It has short install steps for each.
- It has an admin setting, under System settings → Apps, to upload a new APK and paste the TestFlight link.
- The Android app warns when a newer APK is on the server.

### Phase 4: Google Play internal testing, optional (US$25 once)

This gives automatic updates on Android, and no "unknown apps" warning.

1. Create a Google Play Console account (US$25 once).
2. Build an **App Bundle** instead of an APK:

   ```bash
   cd apps/mobile/android && ./gradlew bundleRelease
   ```

   Upload it under **Testing → Internal testing**, with Play App Signing on (Google keeps a copy of the signing key).
3. Add up to 100 testers by email and share the opt-in link. The internal track needs no review and no public listing.

### Phase 5: builds without a Mac at hand, optional

GitHub Actions can build the signed APK and upload iOS builds to TestFlight whenever a version tag is pushed:
- Android on a Linux runner.
- iOS on a macOS runner, with fastlane.

The keystore, Apple API key and passwords go in the repository's encrypted secrets. Worth it once releases are regular. Until then, the Mac script is enough.

## Versions

Raise these for every app build:
- **Android:** `versionCode` (1, 2, 3…) and `versionName` (1.0, 1.1…) in `apps/mobile/android/app/build.gradle`.
- **iOS:** the build number in Xcode.

The app's version has nothing to do with Trackr's server version, because the app only opens the server.

## Checklist

- [ ] Choose the app ID (`com.yourcompany.trackr`).
- [ ] Make and back up the Android release key.
- [ ] Build the signed APK with your server address, and publish it.
- [ ] Join the Apple Developer Program; create the app; upload to TestFlight; share the public link.
- [ ] Decide on the "Get the app" page (phase 3).
- [ ] Optional: Play internal testing (phase 4), automated builds (phase 5).
