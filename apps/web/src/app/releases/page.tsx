import { Markdown } from "@markbase/ui/markdown";
import { MAC_DOWNLOAD_URL, MAC_FIRST_OPEN_NOTE } from "@markbase/shared/downloads";
import { SiteHeader } from "@/components/site-header";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  path: "/releases",
  title: "Releases — Markbase",
  description: "What changed in each release of the Markbase desktop app, newest first.",
});

// The desktop app's releases, newest first. The download button everywhere on
// the site follows GitHub's "latest" release (see @markbase/shared/downloads),
// so it needs no edit when a version ships — this page is where the version
// gets a name and a list of what changed. Add the new one at the top when
// apps/app/scripts/publish-dmg.sh publishes it. The daily patch releases
// (.github/workflows/release-desktop-daily.yml) are not listed one by one:
// they commit nothing, and each carries its PR list on GitHub Releases,
// linked at the bottom. Give a version a heading here when it is worth one.
const CONTENT = `# Releases

The Markbase desktop app for macOS (Apple silicon).
[Download the latest](${MAC_DOWNLOAD_URL}).${MAC_FIRST_OPEN_NOTE ? ` ${MAC_FIRST_OPEN_NOTE}` : ""}

## 2.2.0

_November 30, 2026_

**Sync**

- The app hears about a change the moment it is made, in the browser, by an
  agent or on another Mac, instead of asking the cloud every few seconds.
  It still checks in now and then, so nothing is missed if a notice is.

**Agents**

- The Claude button opens Markbase's listing in Claude's connectors directory.
- The Cursor and VS Code buttons say what to do when the editor did not open,
  and VS Code's steps cover starting the server, signing in and a first try.
- Codex users are told to approve the audit hooks under Review hooks.

**Documents**

- The sidebar highlights the open document, and the highlight and dividers
  span the whole row.
- Analytics no longer counts the app's own syncing as agent reads.
- "Open in Markbase" links open in the desktop app when it is installed.

**Usage**

- The app tells Markbase once a day that it was opened, so we can see whether
  people come back. Nothing about your documents is sent.

## 2.1.0

_November 19, 2026_

**The sidebar**

- Each document in the sidebar shows its title, the first lines of what it
  says, and when it last changed ("44 minutes ago", "yesterday").

**Agents**

- After your first vault is made, the app offers to connect an agent: one
  button each for Claude, Claude Code, Cursor, Codex and VS Code, connected to
  the hosted MCP server.
- An agent given the server's address signs in through the browser, and its
  config never holds a key.
- The audit hooks come with the app, so what an agent reads and writes in a
  vault is recorded without a separate install.

**Documents**

- An **Analytics** panel shows who read a document and who wrote each line.
- Agents are credited by name ("Jessie's Claude"), never as "Someone", and a
  document's history says which agent wrote each version.
- The app offers, once, to become the default app for markdown files.
- Cmd+A selects the whole document and Cmd+B is bold again.

**Sync**

- The app asks the cloud what changed once for all your vaults, instead of
  once per vault.

## 2.0.0

_November 12, 2026_

- Signed and notarised by Apple: the app opens with a double-click.
- Settings has a **Display name** field. It is the name shown on your
  versions, invitations and published pages, instead of the one your sign-in
  brought along.

## 0.0.7

_November 9, 2026_

**Teams on their own instance**

- A self-hosted instance is invite-only. The first account created on a fresh
  instance is its admin; after that, anyone signed in adds a teammate's address
  under Settings → Invite your team and sends them the join link.
- Opening a join link points the app at the team's instance and opens the
  sign-up right in the app's window, so the invited person creates their
  account there and is in.
- The sign-in, sign-up and join pages inside the app have an instance switcher
  in the top-right corner: back to markbase.so, or to another instance by
  address.
- Settings shows which instance the app is on, and the invite list with the
  link to copy or rotate.

**Vaults**

- A folder that already belongs to another vault is refused the moment it is
  picked, and the default folder is checked before the vault is created, so a
  refusal no longer leaves a vault behind without a folder.
- When a file and the cloud changed the same lines, the document keeps the
  cloud's text and your version is saved in a \`.conflicts\` folder inside the
  vault. Conflict markers are never written into a document any more.

## 0.0.6

_November 4, 2026_

- One build for the hosted app and every self-hosted instance: the app asks
  the instance which project it runs on, and nothing about an instance is
  baked into the download.
- A team's join page can hand the app its instance with **Open in desktop
  app**.

Every build is on
[GitHub](https://github.com/Markbase-Team/Markbase/releases); the ones before
0.0.7 are on [the old downloads page](https://github.com/Jarxi/markbase-releases/releases).
`;

export default function ReleasesPage() {
  return (
    <div className="min-h-svh bg-white text-zinc-900">
      <SiteHeader />
      <main className="mx-auto w-full max-w-6xl px-6 py-12">
        <div className="max-w-3xl">
          <Markdown content={CONTENT} />
        </div>
      </main>
    </div>
  );
}
