// Where the desktop app is published.
//
// One constant, because two places offer it — the marketing landing and the New
// Vault modal, where "local folder" is a dead end without it. Published by
// apps/app/scripts/publish-dmg.sh.
//
// `releases/latest/download/…` is resolved by GitHub to the newest release, so
// this never needs updating and nothing linking to it goes stale.
/**
 * The repository the desktop builds are released on — this one, now that it is
 * public. Builds up to 0.0.7 were also published on Jarxi/markbase-releases,
 * and stay there for links that point at it.
 */
export const RELEASES_REPO = "Markbase-Team/Markbase";

/** The source repository, linked from the site and named in its structured data. */
export const REPO_URL = `https://github.com/${RELEASES_REPO}`;

export const MAC_DOWNLOAD_URL =
  `https://github.com/${RELEASES_REPO}/releases/latest/download/Markbase-arm64.dmg`;

/**
 * The website's page that starts that download and shows the community links.
 * The site's own buttons lead here; the app, and pages a person is in the
 * middle of (joining a team), link to MAC_DOWNLOAD_URL and stay where they are.
 */
export const DOWNLOAD_PAGE = "/download";

/**
 * What to do the first time the app is opened, shown wherever it is offered;
 * null when there is nothing to do. The latest build is signed and notarised,
 * so it opens with a double-click. A build published with
 * `publish-dmg.sh --unnotarised` needs the Sequoia step instead:
 * "Not notarised yet: the first time, open the app, then allow it under
 * System Settings → Privacy & Security → Open Anyway."
 */
export const MAC_FIRST_OPEN_NOTE: string | null = null;
