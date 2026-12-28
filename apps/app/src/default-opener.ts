// Being the Mac's default app for markdown files.
//
// The app registers as a handler for .md (fileAssociations in package.json),
// which only puts it in Finder's "Open With" list. Which app a double click
// opens is a LaunchServices setting, and Electron has no API for it — only for
// URL schemes. So this asks LaunchServices directly, through `osascript -l
// JavaScript`: it ships with every Mac, where a compiled helper would be one
// more binary to sign.
//
// The offer follows the onboarding's vault step (the "opener" step of the docs
// feature's OnboardingDialog, reached through the dashboard's default-opener
// port), asked until it is answered, once per machine, and only where it means
// something: a packaged app on a Mac. Where this app opens markdown already,
// the step only says so. After that it is a row in Settings.
//
// macOS has the last word. Since 26.4 it asks the person to confirm when an
// app changes what opens a file type. The call that sets it does not wait for
// them: it answers noErr as the question appears, and the old app stays the
// default until they choose (timed on 27.2). So the change is looked for until
// it shows, not once. Keeping the old app looks the same as not having
// answered yet: nothing says so.
//
// Nothing here imports electron, so the decision is unit-tested.

import { execFile } from "node:child_process";
import type { DefaultOpenerStatus } from "@markbase/docs/ui/ports";
import { LAUNCH_AGENT_LABEL } from "./launch-agent";

/** The app's bundle id (`build.appId` in package.json). */
export const APP_BUNDLE_ID = LAUNCH_AGENT_LABEL;

/** The content type macOS gives .md, .markdown and their relatives. */
export const MARKDOWN_CONTENT_TYPE = "net.daringfireball.markdown";

const READ_SCRIPT = `function run(argv) {
  ObjC.import('CoreServices');
  const ref = $.LSCopyDefaultRoleHandlerForContentType($(argv[0]), $.kLSRolesAll);
  return ObjC.unwrap(ObjC.castRefToObject(ref)) || '';
}`;

const SET_SCRIPT = `function run(argv) {
  ObjC.import('CoreServices');
  return String($.LSSetDefaultRoleHandlerForContentType($(argv[0]), $.kLSRolesAll, $(argv[1])));
}`;

/** Run a JXA script and answer what it printed, or null when it could not run. */
export type RunScript = (script: string, args: string[]) => Promise<string | null>;

/** How long, at least, the person has to answer macOS's own question. */
const CONFIRM_TIMEOUT_MS = 5 * 60_000;
const CONFIRM_POLL_MS = 1_000;

const osascript: RunScript = (script, args) =>
  new Promise((resolve) => {
    execFile(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", script, ...args],
      { timeout: 10_000 },
      (error, stdout) => resolve(error ? null : stdout.trim())
    );
  });

/** The bundle id of the app a double-clicked .md opens in; null when unknown. */
export async function defaultMarkdownOpener(run: RunScript = osascript): Promise<string | null> {
  const id = await run(READ_SCRIPT, [MARKDOWN_CONTENT_TYPE]);
  return id ? id : null;
}

function isThisApp(bundleId: string | null): boolean {
  return bundleId?.toLowerCase() === APP_BUNDLE_ID.toLowerCase();
}

/** Does a double-clicked .md open in this app? */
export async function opensMarkdown(run: RunScript = osascript): Promise<boolean> {
  return isThisApp(await defaultMarkdownOpener(run));
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Make this app the one a double-clicked .md opens in. True when macOS took it;
 * false when it refused, or the person kept the app they had. It may be
 * waiting for the person all that time, so the caller must let them move on.
 */
export async function becomeDefaultMarkdownOpener(
  run: RunScript = osascript,
  wait: (ms: number) => Promise<void> = sleep
): Promise<boolean> {
  // LaunchServices answers an OSStatus; 0 is noErr, which says the request was
  // taken, not that the person has confirmed it.
  const status = await run(SET_SCRIPT, [MARKDOWN_CONTENT_TYPE, APP_BUNDLE_ID]);
  if (await opensMarkdown(run)) return true;
  if (status !== "0") return false;
  for (let waited = 0; waited < CONFIRM_TIMEOUT_MS; waited += CONFIRM_POLL_MS) {
    await wait(CONFIRM_POLL_MS);
    if (await opensMarkdown(run)) return true;
  }
  return false;
}

export interface OfferFacts {
  platform: NodeJS.Platform;
  /** A dev build runs as Electron.app, whose bundle id is not this app's. */
  packaged: boolean;
  signedIn: boolean;
  /** The offer was answered before on this machine, whatever the answer was. */
  answeredBefore: boolean;
  /** What opens .md now; null when it could not be read. */
  currentOpener: string | null;
}

/** Should the main window offer to make this app the default for markdown? */
export function shouldOfferDefaultOpener(facts: OfferFacts): boolean {
  if (facts.platform !== "darwin" || !facts.packaged) return false;
  if (!facts.signedIn || facts.answeredBefore) return false;
  return !isThisApp(facts.currentOpener);
}

/**
 * What the onboarding's opener step has to say: "ask" when another app opens
 * markdown, "already" when this one does, "skip" where the question means
 * nothing (see DefaultOpenerStatus in @markbase/docs/ui/ports). Asked without
 * the current opener first: it is the one fact that costs a process to
 * learn, and once the step is answered it is "skip" without it.
 *
 * `shownBefore` is a Mac that saw the step in a version that counted seeing it
 * as an answer. There the change could fail while macOS was still asking, and
 * nothing offered it again; it is asked once more, unless it did work.
 */
export async function defaultOpenerStatus(
  facts: Omit<OfferFacts, "currentOpener"> & { shownBefore: boolean },
  run: RunScript = osascript
): Promise<DefaultOpenerStatus> {
  if (!shouldOfferDefaultOpener({ ...facts, currentOpener: null })) return "skip";
  const currentOpener = await defaultMarkdownOpener(run);
  if (shouldOfferDefaultOpener({ ...facts, currentOpener })) return "ask";
  return facts.shownBefore ? "skip" : "already";
}
