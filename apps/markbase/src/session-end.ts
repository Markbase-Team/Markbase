import {
  markOffered,
  offerForSession,
  parseHookPayload,
  readHookCall,
  readLooseNotes,
  readMountedVaults,
  readOrganizeState,
  writeOffer,
  writeOrganizeState,
  type OrganizeOffer,
} from "@markbase/local/vault";
import { contextAgentOf } from "./session-context";
import { logError, readStdin } from "./audit";

// `markbase session-end --agent claude|codex|cursor`: what an agent's stop
// hook runs when its turn or session ends. If the session wrote markdown
// outside every vault (noted by write-audit), it leaves an offer for the
// desktop app, which shows the "organize these notes" window. One offer per
// session and one a day (offerForSession).
//
// A hook must never get in the agent's way: it prints nothing (a stop hook's
// output can tell the agent to keep going) and always exits 0. A failure goes
// to the audit errors log.

export interface SessionEndDeps {
  payload: () => Promise<string>;
  now: () => Date;
}

const DEFAULT_DEPS: SessionEndDeps = { payload: readStdin, now: () => new Date() };

/** The offer this run left for the app, or null. */
export async function runSessionEnd(argv: string[], deps: SessionEndDeps = DEFAULT_DEPS): Promise<OrganizeOffer | null> {
  try {
    const payload = parseHookPayload(await deps.payload());
    if (!payload) return null;
    const call = readHookCall(payload, contextAgentOf(argv), process.cwd());
    const state = readOrganizeState();
    const now = deps.now();
    const offer = offerForSession(readLooseNotes(), call, state, { vaults: readMountedVaults(), now });
    if (!offer) return null;
    writeOffer(offer);
    writeOrganizeState(markOffered(state, offer));
    return offer;
  } catch (e) {
    logError("session-end", e instanceof Error ? e : new Error(String(e)));
    return null;
  }
}
