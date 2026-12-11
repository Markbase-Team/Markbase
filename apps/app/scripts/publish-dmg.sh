#!/usr/bin/env bash
#
# Publish the packaged macOS app so the landing page can link to it.
#
# The DMG is ~210 MB, which is why it does not live in git. It goes to this
# repository's GitHub Releases. (Up to 0.0.7 they were on a separate public
# repo, Jarxi/markbase-releases, because the source was private and release
# assets on a private repo need a token to fetch. Those releases stay where
# they are for old links; new ones go here.)
#
# The landing page links to:
#   https://github.com/Markbase-Team/Markbase/releases/latest/download/Markbase-arm64.dmg
#
# `latest/download/<name>` is resolved by GitHub to the newest release, so the
# link never needs updating and nothing that already points at it goes stale.
# That is why the asset name carries no version while the TAG does.
#
# The same release also carries what the app's auto-updater reads (see
# src/updater.ts): latest-mac.yml, which names the newest version, and the zip
# it points at (Markbase-arm64.zip, plus its .blockmap for partial downloads).
# Squirrel.Mac installs from the zip, never the DMG. A new release is created
# as a draft and only made public once every file is up, so neither the
# download button nor a running app ever sees a half-published release; the
# yml goes up last for the same reason.
#
# The tag must be v<apps/app/package.json version>: the updater compares the
# version inside latest-mac.yml, so a tag that disagrees with it would be a
# release that updates nobody, or the wrong people. The daily release does not
# commit its patch versions to main; it writes the version it chose into
# package.json on the runner before calling this, so the check holds there
# too and still stops any tag nobody meant to give this build.
#
# CI runs this same script (.github/workflows/release-desktop.yml).
#
#   ./scripts/publish-dmg.sh v0.0.2               # build, then publish
#   ./scripts/publish-dmg.sh v0.0.2 --skip-build
#   ./scripts/publish-dmg.sh v0.0.2 --unnotarised  # signed, not notarised
#   ./scripts/publish-dmg.sh v0.0.2 --dry-run      # everything but the upload
#   ./scripts/publish-dmg.sh v0.0.2 --notes-file notes.md
#
# --notes-file sets the GitHub release's text (the daily release passes the
# PR titles from scripts/plan-release.sh). Without it the release says how it
# was signed and points at https://markbase.so/releases.
#
# Every published build is signed with a Developer ID and notarised by Apple,
# so it opens with a double-click. That needs, on the machine that builds:
#   - a "Developer ID Application" certificate in the login keychain
#     (electron-builder finds it by itself), and
#   - notarytool credentials, one of:
#     * saved once under a keychain profile (Jessie's Mac):
#         xcrun notarytool store-credentials markbase-notary \
#           --apple-id <apple id> --team-id <team id>
#       The profile name can be changed with APPLE_KEYCHAIN_PROFILE.
#     * an App Store Connect API key (CI): APPLE_API_KEY (path to the .p8),
#       APPLE_API_KEY_ID and APPLE_API_ISSUER. electron-builder reads the same
#       three variables to notarise the app.
# Without either, this script stops before building rather than publish a
# build macOS refuses.
#
# --unnotarised publishes a build that is signed but not notarised, for when
# Apple's notary is holding a submission. macOS then asks people to allow the
# app once in System Settings, which the site says next to every download
# (MAC_FIRST_OPEN_NOTE in @markbase/shared/downloads).
#
# Supabase storage was the first attempt and is not viable: a project-wide upload
# limit caps every bucket, is not exposed in the database or the storage API, and
# sits below the size of a packaged Electron app.

set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RELEASES_REPO="Markbase-Team/Markbase"
# Fixed names (package.json build.mac.artifactName), so the permalink above and
# the url inside latest-mac.yml never change from one release to the next.
ASSET="Markbase-arm64.dmg"
ZIP_ASSET="Markbase-arm64.zip"

TAG="${1:-}"
if [[ -z "$TAG" ]]; then
  echo "usage: $0 <tag> [--skip-build] [--unnotarised] [--dry-run] [--notes-file <path>]     e.g. $0 v2.3.0" >&2
  exit 1
fi
skip_build=false
notarise=true
dry_run=false
notes_file=""
shift
while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-build) skip_build=true ;;
    --unnotarised) notarise=false ;;
    --dry-run) dry_run=true ;;
    --notes-file)
      notes_file="${2:-}"
      [[ -f "$notes_file" ]] || { echo "error: --notes-file needs a file, got '${notes_file}'" >&2; exit 1; }
      shift ;;
    *) echo "error: unknown option $1" >&2; exit 1 ;;
  esac
  shift
done

# gh must be the account that owns the releases repo. This machine has two, and
# the wrong one 404s on a repo it cannot see — which looks like "no such repo"
# rather than "wrong identity".
who="$(gh api user --jq .login 2>/dev/null || true)"
if ! gh repo view "$RELEASES_REPO" --json name >/dev/null 2>&1; then
  echo "error: gh (as '${who:-not signed in}') cannot see $RELEASES_REPO." >&2
  echo "       try: gh auth switch --user Jarxi" >&2
  exit 1
fi

if ! security find-identity -v -p codesigning | grep -q "Developer ID Application"; then
  echo "error: no Developer ID Application certificate in the keychain." >&2
  exit 1
fi
notary_auth=()
if [[ "$notarise" == true ]]; then
  if [[ -n "${APPLE_API_KEY:-}" ]]; then
    # API key (CI). electron-builder picks these up itself for the app.
    : "${APPLE_API_KEY_ID:?APPLE_API_KEY is set but APPLE_API_KEY_ID is not}"
    : "${APPLE_API_ISSUER:?APPLE_API_KEY is set but APPLE_API_ISSUER is not}"
    [[ -f "$APPLE_API_KEY" ]] || { echo "error: APPLE_API_KEY must be the path to the .p8 file" >&2; exit 1; }
    unset APPLE_KEYCHAIN_PROFILE
    notary_auth=(--key "$APPLE_API_KEY" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER")
  else
    export APPLE_KEYCHAIN_PROFILE="${APPLE_KEYCHAIN_PROFILE:-markbase-notary}"
    notary_auth=(--keychain-profile "$APPLE_KEYCHAIN_PROFILE")
  fi
else
  # electron-builder notarises whenever a profile is set; this build must not.
  unset APPLE_KEYCHAIN_PROFILE APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_API_KEY
fi
if [[ "$notarise" == true ]] && ! xcrun notarytool history "${notary_auth[@]}" >/dev/null 2>&1; then
  echo "error: notarytool has no working credentials (${notary_auth[*]:0:2})." >&2
  echo "       run: xcrun notarytool store-credentials markbase-notary --apple-id <apple id> --team-id <team id>" >&2
  echo "       or set APPLE_API_KEY (path to .p8), APPLE_API_KEY_ID and APPLE_API_ISSUER" >&2
  exit 1
fi

VERSION="$(node -p "require('$APP_DIR/package.json').version")"
if [[ "$TAG" != "v$VERSION" ]]; then
  echo "error: tag $TAG does not match apps/app/package.json version $VERSION (want v$VERSION)." >&2
  exit 1
fi
DMG="$APP_DIR/release/$ASSET"
ZIP="$APP_DIR/release/$ZIP_ASSET"
BLOCKMAP="$ZIP.blockmap"
YML="$APP_DIR/release/latest-mac.yml"
if [[ "$skip_build" == false ]]; then
  echo "==> packaging"
  ( cd "$APP_DIR" && npm run dist )
fi
for f in "$DMG" "$ZIP" "$BLOCKMAP" "$YML"; do
  [[ -f "$f" ]] || { echo "error: no $(basename "$f") in release/ — run without --skip-build" >&2; exit 1; }
done
# What a running app will read: this version, and the zip by its fixed name.
grep -q "^version: $VERSION\$" "$YML" || { echo "error: latest-mac.yml is not for $VERSION:" >&2; cat "$YML" >&2; exit 1; }
grep -q "url: $ZIP_ASSET\$" "$YML" || { echo "error: latest-mac.yml does not name $ZIP_ASSET:" >&2; cat "$YML" >&2; exit 1; }
# The app ships its own markbase CLI (README: "The markbase CLI inside the
# app"); the agents' hooks call it. A build without it would leave every
# machine that has only the app with hooks that do nothing.
BUNDLED_CLI="$APP_DIR/release/mac-arm64/Markbase.app/Contents/Resources/cli/markbase"
"$BUNDLED_CLI" --version >/dev/null || { echo "error: the app's bundled CLI does not run: $BUNDLED_CLI" >&2; exit 1; }

# electron-builder notarises the app inside; the disk image is notarised and
# stapled on its own so Gatekeeper accepts it offline too. Then check both the
# way a downloader's Mac will.
if [[ "$notarise" == true ]]; then
echo "==> signing and notarising the disk image"
# electron-builder signs the app but not the disk image; Gatekeeper's check of
# the downloaded .dmg wants it signed too, before it is notarised and stapled.
codesign --force --timestamp --sign "Developer ID Application" "$DMG"
xcrun notarytool submit "$DMG" "${notary_auth[@]}" --wait
xcrun stapler staple "$DMG"
xcrun stapler validate "$DMG"
spctl --assess --type open --context context:primary-signature -vv "$DMG"
mnt="$(mktemp -d)"
hdiutil attach -nobrowse -readonly -mountpoint "$mnt" "$DMG" >/dev/null
trap 'hdiutil detach "$mnt" >/dev/null 2>&1 || true' EXIT
spctl --assess --type execute -vv "$mnt/Markbase.app"
xcrun stapler validate "$mnt/Markbase.app"
hdiutil detach "$mnt" >/dev/null
trap - EXIT
# The zip is what updates install. electron-builder made it from the app after
# notarising and stapling it, so the app inside must pass the same checks.
# (Not re-zipped here: its sha512 is in latest-mac.yml.)
unz="$(mktemp -d)"
ditto -x -k "$ZIP" "$unz"
spctl --assess --type execute -vv "$unz/Markbase.app"
xcrun stapler validate "$unz/Markbase.app"
rm -rf "$unz"
else
  echo "==> not notarised (--unnotarised): checking the signature only"
  codesign --verify --deep --strict "$DMG" 2>/dev/null || true
  mnt="$(mktemp -d)"
  hdiutil attach -nobrowse -readonly -mountpoint "$mnt" "$DMG" >/dev/null
  trap 'hdiutil detach "$mnt" >/dev/null 2>&1 || true' EXIT
  codesign --verify --deep --strict -v "$mnt/Markbase.app"
  codesign -dvv "$mnt/Markbase.app" 2>&1 | grep -E "^Authority=Developer ID Application"
  hdiutil detach "$mnt" >/dev/null
  trap - EXIT
fi

if [[ "$dry_run" == true ]]; then
  echo "==> dry run: built and checked $ASSET, $ZIP_ASSET and latest-mac.yml for $TAG; nothing uploaded"
  exit 0
fi

echo "==> publishing $(du -h "$DMG" | cut -f1) DMG and $(du -h "$ZIP" | cut -f1) zip as $TAG"

if [[ -n "$notes_file" ]]; then
  NOTES="$(cat "$notes_file")"
elif [[ "$notarise" == true ]]; then
  NOTES="macOS, Apple silicon. Signed and notarised by Apple.

What changed: https://markbase.so/releases"
else
  NOTES="macOS, Apple silicon. Signed with a Developer ID; not notarised yet.

The first time, open the app, then allow it under **System Settings → Privacy & Security → Open Anyway**.

What changed: https://markbase.so/releases"
fi

# Retried: a ~190 MB upload over a lossy link drops often enough that a single
# attempt is not a fair test, and gh reports the drop as a bare \`EOF\`.
retry() {
  for attempt in 1 2 3; do
    "$@" && return 0
    echo "   attempt $attempt failed; retrying…" >&2
    sleep 10
  done
  echo "error: could not publish after 3 attempts: $*" >&2
  return 1
}

# A new release starts as a draft, invisible to releases/latest — the download
# button and every running app — until it is complete.
# A draft left by a run that stopped part-way is finished, not duplicated.
# --target: when the tag does not exist yet (a manual or daily run), it is made
# at the commit that was built, not at whatever the default branch is by then.
# A draft being finished is pointed at this build's commit and given this
# run's notes, since the commit may have moved on since the run that left it.
built="$(git -C "$APP_DIR" rev-parse HEAD)"
draft="$(gh release view "$TAG" --repo "$RELEASES_REPO" --json isDraft --jq .isDraft 2>/dev/null || echo missing)"
if [[ "$draft" == missing ]]; then
  retry gh release create "$TAG" --repo "$RELEASES_REPO" --draft \
    --target "$built" \
    --title "Markbase ${TAG#v} (macOS, Apple silicon)" --notes "$NOTES"
  draft=true
elif [[ "$draft" == true ]]; then
  echo "==> finishing the draft release $TAG left by an earlier run"
  retry gh release edit "$TAG" --repo "$RELEASES_REPO" --target "$built" --notes "$NOTES"
fi
retry gh release upload "$TAG" "$DMG" "$ZIP" "$BLOCKMAP" --repo "$RELEASES_REPO" --clobber
# Last: the yml is what tells running apps there is something to fetch.
retry gh release upload "$TAG" "$YML" --repo "$RELEASES_REPO" --clobber

# The upload can report success while the asset is still processing, and a
# half-published release is exactly what a download button must never point at.
for name in "$ASSET" "$ZIP_ASSET" "$ZIP_ASSET.blockmap" latest-mac.yml; do
  state="$(gh release view "$TAG" --repo "$RELEASES_REPO" --json assets \
    --jq ".assets[] | select(.name==\"$name\") | .state" 2>/dev/null || true)"
  [[ "$state" == "uploaded" ]] || { echo "error: $name state is '${state:-missing}', not 'uploaded'" >&2; exit 1; }
done
if [[ "$draft" == true ]]; then
  retry gh release edit "$TAG" --repo "$RELEASES_REPO" --draft=false --latest
fi

echo
echo "published: https://github.com/$RELEASES_REPO/releases/download/$TAG/$ASSET"
echo "permalink: https://github.com/$RELEASES_REPO/releases/latest/download/$ASSET"
