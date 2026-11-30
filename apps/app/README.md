# Markbase — Mac app

A native macOS shell (Electron) around the hosted web app, so it reuses the
entire web/TypeScript codebase. The desktop app just loads the web app in a
native window.

## Run (dev)

Point it at your local web server (start `apps/web` first with `npm run dev`):

```bash
cd apps/app
npm install          # installs Electron (large, one-time)
APP_URL=http://localhost:3000 npm start
```

Without `APP_URL` it loads production (`https://markbase.so`).

## Build a .dmg

```bash
npm run dist
```

This writes, in `release/`:

- `Markbase-arm64.dmg` — what people download (the site links to
  `releases/latest/download/Markbase-arm64.dmg`, so the name never changes);
- `Markbase-arm64.zip` and `Markbase-arm64.zip.blockmap` — what the
  auto-updater installs (Squirrel.Mac needs a zip, not a DMG);
- `latest-mac.yml` — the version and sha512 of that zip, which running apps
  read to see whether there is something newer;
- `mac-arm64/Markbase.app`, with `Contents/Resources/app-update.yml` telling
  the updater where to look (GitHub Releases of `Markbase-Team/Markbase`).

`dist` never uploads anything (`--publish never`); publishing is the release
script's job, below.

## Auto-update

`src/updater.ts` (electron-updater). A packaged app looks for a new release
15 s after launch and every 4 hours after that, and downloads it in the
background. When it has finished it says so once with a notification, and
the app menu and the menu bar icon keep a **Restart to Update to X** item.
Clicking either asks "Restart Now" or "Later". Nothing restarts by itself: an
update put off is installed the next time the person quits, and is there on
the next launch. (It is deliberately not a pop-up dialog: one with no window
takes the keyboard, so pressing Return mid-sentence would restart the app.) **Markbase → Check for
Updates…** looks right away. Development runs (`npm start`) have no updater.

The updater follows the *latest* release (drafts and pre-releases are
ignored) and compares the `version` inside its `latest-mac.yml` with its own.
So each release must be tagged `v<version>` from `package.json` as it was
built; the release script refuses otherwise. The new build must be signed with the same
Developer ID as the installed one, or Squirrel refuses to install it.

Its log lines go to `~/Library/Application Support/Markbase/vault.log`, prefixed `updater:`.

## Releasing

### Every day, by itself

`.github/workflows/release-desktop-daily.yml` runs once a day (10:23 UTC).
`scripts/plan-release.sh` compares `main` with the last `v*` tag over the
files the app is built from: `apps/app`, `packages/shared`,
`packages/platform/{local,ui,agent,registry}`, `packages/features/{docs,terms}`,
every feature's `markbase.json`, and the root `package.json` and
`package-lock.json` (READMEs and tests left out). If none of them changed, the
run does nothing and its summary says so. If something did, it releases the
next patch (2.2.0 → 2.2.1) through `release-desktop.yml`, the same job as a
manual release, with the titles and links of the PRs that touched those files
as the GitHub release's notes.

The patch version is **not committed**. The run writes it into this
`package.json` on the runner before building, and the tag is the record of
it. `"version"` on `main` is the version line and the floor: leave it at
`2.2.0` and the daily runs ship 2.2.1, 2.2.2, …; merge a PR that sets it to
`2.3.0` and the next run ships 2.3.0, then 2.3.1. (A bot commit per release
would need a token that can push past `main`'s protection, and each bump
would be a change on `main` of its own.)

To see what tomorrow's run would do, without touching anything:

```bash
./scripts/plan-release.sh --head origin/main            # release=…, tag=…, notes
./scripts/plan-release.sh --head origin/main --since v2.1.0
```

- **Skip it:** set the repository variable `DESKTOP_DAILY_RELEASE` to `off`
  (Settings → Secrets and variables → Actions → Variables), or disable the
  workflow in the Actions tab. Delete the variable to resume.
- **Force it:** Actions → Release desktop (daily) → Run workflow with
  **force**: the next patch even when nothing changed. Its **dry run**
  builds, signs and notarises the planned version and uploads nothing.
- **A failed run:** re-run it (or wait a day). The tag is made only when the
  release goes public, so the plan comes out the same and the draft the
  failed run left is finished, not a second version started.
- A daily run and any other desktop release never build at once (one
  `release-desktop` concurrency group), and a version that is already
  published is never rebuilt over.

The site's [/releases](https://markbase.so/releases) page is written by hand
(`apps/web/src/app/releases/page.tsx`) and does not change with a patch: the
daily patches carry their PR list on GitHub Releases, which the page links
to, and the download buttons follow GitHub's latest release by themselves.
Give a version its words on the page when it is worth a heading, usually in
the PR that bumps the minor.

### By hand

1. Bump `"version"` in `apps/app/package.json` (and add the notes to the
   site's releases page) in a PR, and merge it. The next daily run releases
   it; to release it now instead:
2. Tag the merge and push the tag:

   ```bash
   git fetch origin && git tag v2.3.0 origin/main && git push origin v2.3.0
   ```

   `.github/workflows/release-desktop.yml` then builds on a macOS arm64
   runner, signs, notarises, and publishes. Or run the workflow by hand from
   the Actions tab on `main`; it tags `v<version>` itself. Its **Dry run**
   option does everything except upload, and keeps the build as a workflow
   artifact — use it to check the secrets. A version that is already
   published is refused (except as a dry run): once the daily release has
   shipped 2.2.3, a manual run with `package.json` still at 2.2.0 fails
   rather than rebuild 2.2.0.

A new release is created as a draft, the DMG, zip and blockmap go up, then
`latest-mac.yml`, and only then is the release made public. So neither the
download button nor a running app ever sees a half-published release.

The workflow runs the same script you can run from a Mac with the Developer
ID certificate in the login keychain and the `markbase-notary` notarytool
profile:

```bash
./scripts/publish-dmg.sh v2.3.0              # build, notarise, publish
./scripts/publish-dmg.sh v2.3.0 --dry-run    # everything but the upload
./scripts/publish-dmg.sh v2.3.0 --notes-file notes.md   # the release's text
```

### Secrets the workflow needs

Repository → Settings → Secrets and variables → Actions:

| Secret | What it is |
| --- | --- |
| `CSC_LINK` | The "Developer ID Application" certificate **with its private key**, exported from Keychain Access as `.p12`, then base64: `base64 -i DeveloperID.p12 \| pbcopy` |
| `CSC_KEY_PASSWORD` | The password chosen for that `.p12` export |
| `APPLE_API_KEY` | The full text of an App Store Connect API key's `.p8` file (App Store Connect → Users and Access → Integrations → App Store Connect API; role Developer is enough) |
| `APPLE_API_KEY_ID` | That key's Key ID |
| `APPLE_API_ISSUER` | The Issuer ID shown above the keys list |

The daily workflow uses the same five (`secrets: inherit`); nothing new is
needed for it. No GitHub token is needed either; both workflows use their own
(`contents: write`, and `pull-requests: read` for the PR titles). The only
other setting is the optional `DESKTOP_DAILY_RELEASE` variable above.
Scheduled workflows run from the default branch, so the daily run starts once
its file is on `main`, and GitHub pauses a schedule after 60 days without
activity in the repository.

### Testing the update path

Without publishing anything: build two versions, install the older one,
and point it at a folder holding the newer one's release files.
`MARKBASE_UPDATE_URL` replaces the GitHub feed with any http(s) folder that
has a `latest-mac.yml` and the zip it names.

Both builds must be signed with the Developer ID (Squirrel checks that the
update's signature matches the running app). Notarising is not needed for a
local test.

```bash
# 1. The newer build: bump package.json to e.g. 2.3.0, build, keep its files
npm run dist
mkdir -p /tmp/markbase-feed && cp release/Markbase-arm64.zip* release/latest-mac.yml /tmp/markbase-feed/

# 2. The older build: put the version back (e.g. 2.2.9), build, install it
npm run dist
rm -rf /Applications/Markbase.app && cp -R release/mac-arm64/Markbase.app /Applications/

# 3. Serve the feed and launch the installed app against it
npx http-server /tmp/markbase-feed -p 8090
MARKBASE_UPDATE_URL=http://127.0.0.1:8090 /Applications/Markbase.app/Contents/MacOS/Markbase
```

About 15 s after launch the menu shows "Downloading Markbase 2.3.0…", then a
"Markbase 2.3.0 is ready" notification. Click it (or **Restart to Update**
in the menu), then **Restart Now**: the app should quit and come back as
2.3.0 (Markbase → About). Try **Later** too, then quit: the next launch
should be 2.3.0. The app's log lines starting `updater:` show each step,
ending in `nativeUpdater.update-downloaded` once Squirrel has accepted the
update (if it refuses, e.g. a signature mismatch, the reason is logged as
`updater:` too). Squirrel's own log is
`~/Library/Caches/com.markbase-jia.ticketing.ShipIt/ShipIt_stderr.log`.

Use a copy outside `/Applications` with a throwaway `HOME` and
`MARKBASE_USER_DATA` (as `scripts/sync-smoke.mjs` does) if the real app is
running: the two share a bundle id. A relaunch after the update starts the
app without those variables, so it then finds the real app running and hands
over to it.

To test against GitHub itself instead, publish to a test repository: change
`build.publish` owner/repo and `RELEASES_REPO` in the script, both locally,
never committed.

## Smoke test: sync with nothing but the app

`scripts/sync-smoke.mjs` runs a packaged build as a fresh user — a fake `HOME`
plus `MARKBASE_USER_DATA` for Electron's own folder, so no CLI config, no
settings, no shared locks — and checks that a file in a vault folder reaches
the cloud and that an API edit comes back down to disk. It needs a TEST
account's API key: it creates a vault named "smoke …" there and deletes it
afterwards. Tickets are off unless `MARKBASE_TICKETS=on`.

```bash
npm run dist
MARKBASE_SMOKE_API_KEY=jsk_… node scripts/sync-smoke.mjs
```

Add `--keep` to leave the temp directories and the vault for a look. The
engine's own scenario tests live in `packages/platform/local/test/vault`; this is the
one check that the app hosting it works end to end.

## How it works / next steps

- `src/main.ts` is the whole app: one `BrowserWindow` that `loadURL`s the web
  app; external links open in the default browser.
- The dashboard UI is bundled into the app (`markbase://app/…`), so desktop
  changes reach people through a release and the auto-updater, not on merge.
- This is the **fastest** desktop path — a thin wrapper. It needs the network +
  the hosted backend (Supabase), exactly like the website.
- To make it more native later: add app menus, a custom title bar, deep links,
  offline handling, or migrate the shell to **Tauri** for a ~10 MB binary.

## Test coverage

Every change ships with tests that cover all of its changed lines and
branches. Unit tests cover the modules (`npx vitest run --coverage`).
`src/main.ts` only runs inside Electron, so it is covered end to end:

```bash
MARKBASE_COVERAGE=1 npm run build
APP_URL=http://localhost:3002 SUPABASE_URL=http://127.0.0.1:54321 \
  SUPABASE_SERVICE_ROLE_KEY=<local service key> node scripts/e2e-main-coverage.mjs
```

That runs the real app three times in throwaway folders against the local
stack and dev server, drives the onboarding, the vault picker, the menus and
every link route, and fails if any native message box appears. Then, from the
repo root, check the changed lines against the branch's base:

```bash
node scripts/changed-coverage.mjs origin/main apps/app/coverage/coverage-final.json \
  apps/app/coverage-e2e/coverage-final.json packages/features/docs/coverage/coverage-final.json
```
