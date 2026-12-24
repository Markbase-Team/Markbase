"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, MoonStar } from "lucide-react";
import { AGENT_NAMES, SIGN_IN_COMMANDS, type LocalAgentId } from "@markbase/shared/agents";
import { api } from "@markbase/shared/api-client";
import { inKnowledge, isPrivate, KNOWLEDGE, PRIVATE_FOLDER, type DreamRunners, type VaultDream, type VaultKind } from "@markbase/shared/docs";
import { AgentLogo } from "@markbase/ui/agent-logo";
import { Button } from "@markbase/ui/button";
import { CopyField } from "@markbase/ui/copy-field";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { RelativeTime } from "@markbase/ui/relative-time";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@markbase/ui/select";
import { refreshDocList } from "./doc-list-fetch";
import type { VaultMeta } from "./new-vault-modal";
import { vaultDreamPath } from "./use-has-dream";

// A vault's dream: start one, and see how it is going. A run takes minutes to
// hours and goes on with this window closed; its files are saved the next
// time anyone asks how it went, which this window does while it is open.

/** Milliseconds between asks while a run is going. */
const ASK_EVERY_MS = 3000;
/** Asks after the window opens: the computers were asked which agents they have, and take some seconds to say. */
const LOOKS = 6;
/** Asks while the person signs an agent in, about five minutes of them. The button asks again after that. */
const SIGN_IN_LOOKS = 100;

/** A computer takes about this long to look at its agents again and say. */
const CHECK_MS = 6000;

/** What a dream runs on: an agent, or the server's own model. */
type Runner = LocalAgentId | "server";

/** What the window says about the dream, in one line. */
export function dreamLine(dream: Extract<VaultDream, { available: true }>): string {
  if (dream.state === "never") return "Nothing has been read yet.";
  if (dream.state === "idle") return dream.error ?? "The dream files are up to date with the last run.";
  const p = dream.progress;
  if (!p) return "Getting ready";
  if (p.stage === "check") return p.done < p.total ? `Compared ${p.done} of ${p.total} changed documents` : "Saving what it found";
  return p.stage === "dream" && p.done < p.total ? `Read ${p.done} of ${p.total} changed documents` : "Tidying the dream files";
}

/**
 * What a vault's first dream is about to do. Its files were there before the
 * dream was, and nobody put them where a dream reads, so the first time it
 * says how many it will read, and how to keep one out.
 */
function FirstDream({ vaultId, kind }: { vaultId: string; kind: VaultKind }) {
  const [paths, setPaths] = useState<(string | null)[] | null>(null);
  useEffect(() => {
    let live = true;
    // Not the list from memory: files may have come from the disk since, and a person decides by these numbers.
    refreshDocList<{ docs?: { path: string | null }[] }>(`/api/v1/docs?vault=${encodeURIComponent(vaultId)}`)
      .then((list) => live && setPaths((list.docs ?? []).map((d) => d.path)))
      // Without the numbers, the words still say which files.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [vaultId]);
  const files = (n: number) => `${n.toLocaleString()} ${n === 1 ? "file" : "files"}`;
  return (
    <ul className="list-disc space-y-1.5 pl-5 text-sm" data-testid="first-dream">
      <li>
        It reads everything in {KNOWLEDGE}
        {paths && <>: {files(paths.filter((p) => inKnowledge(p, kind)).length)}</>}. {kind === "team" ? "Everyone in the vault can read what it writes." : "New files go there too."}
      </li>
      <li>
        It never reads {PRIVATE_FOLDER}
        {paths && <>: {files(paths.filter((p) => isPrivate(p, kind)).length)}{kind === "team" && " of yours"}</>}.
      </li>
      <li>To keep a file out, move it to {PRIVATE_FOLDER} before you start.</li>
    </ul>
  );
}

/** What the next dream runs on unless the person picks: the same as the last one, else the first agent that works. One that only has to be signed in is asked for when nothing else is there. */
export function usualRunner(dream: Extract<VaultDream, { available: true }>): Runner | null {
  if (!dream.runners) return null;
  const { server, agents } = dream.runners;
  const works = agents.filter((a) => !a.problem).map((a) => a.agent);
  const signedOut = agents.filter((a) => a.signIn).map((a) => a.agent);
  const own: Runner | null = server ? "server" : null;
  if (dream.state !== "never") {
    if (dream.agent === null && own) return own;
    if (dream.agent && [...works, ...signedOut].includes(dream.agent)) return dream.agent;
  }
  return works[0] ?? own ?? signedOut[0] ?? null;
}

function RunsOn({ runners, value, onPick }: { runners: DreamRunners; value: Runner | null; onPick: (runner: Runner) => void }) {
  return (
    <div className="flex items-center justify-between gap-4 text-sm">
      <span className="text-muted-foreground">Runs on</span>
      <Select value={value ?? ""} onValueChange={(v) => onPick(v as Runner)}>
        <SelectTrigger aria-label="Runs on" data-testid="dream-runs-on">
          <SelectValue placeholder="Pick an agent" />
        </SelectTrigger>
        <SelectContent position="popper" align="end">
          {runners.agents.map(({ agent, problem, signIn }) => (
            <SelectItem key={agent} value={agent} disabled={problem !== null && !signIn}>
              <AgentLogo agent={agent} className="size-4" />
              {AGENT_NAMES[agent]}
              {problem && runners.computer && <span className="text-xs text-muted-foreground">{problem}</span>}
            </SelectItem>
          ))}
          {runners.server && (
            <SelectItem value="server">
              <MoonStar className="size-4" />
              Markbase
            </SelectItem>
          )}
        </SelectContent>
      </Select>
    </div>
  );
}

export function DreamDialog({ vault, onClose, onFiles }: { vault: VaultMeta; onClose: () => void; /** A run ended: the vault's files may have changed. */ onFiles: () => void }) {
  const url = vaultDreamPath(vault.id);
  const [dream, setDream] = useState<VaultDream | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Why the last start did not happen. Stays until the next one. */
  const [refused, setRefused] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [picked, setPicked] = useState<Runner | null>(null);
  const looks = useRef(0);
  /** Counts what calls for another ask though the dream did not change: an ask that failed as the last one did, a person who says they signed in. */
  const [again, setAgain] = useState(0);
  /** The person said they signed in, and the computer is looking. */
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    if (!checking) return;
    const timer = setTimeout(() => setChecking(false), CHECK_MS);
    return () => clearTimeout(timer);
  }, [checking]);
  const wasRunning = useRef(false);
  const files = useRef(onFiles);
  files.current = onFiles;

  const show = useCallback((next: VaultDream) => {
    const running = next.available && next.state === "running";
    if (wasRunning.current && !running) files.current();
    wasRunning.current = running;
    setDream(next);
    setError(null);
  }, []);

  const running = dream?.available === true && dream.state === "running";
  const first = dream?.available === true && dream.state === "never";
  const runners = dream?.available ? dream.runners : null;
  // A pick that has stopped working since falls back to the usual one.
  const runner = picked && (picked === "server" || runners?.agents.some((a) => a.agent === picked && (!a.problem || a.signIn))) ? picked : dream?.available ? usualRunner(dream) : null;
  /** The agent that is picked, when the person has to sign it in first. */
  const signingIn = runners?.agents.find((a) => a.agent === runner && a.signIn)?.agent ?? null;

  // Each answer sets the next ask: while a run is going, after a failed ask, and
  // a few times when the window opens, while the computers say what they have,
  // and for longer while an agent is being signed in.
  useEffect(() => {
    looks.current = 0;
  }, [signingIn]);
  useEffect(() => {
    if (dream && !error && !(dream.available && (dream.state === "running" || (dream.runners && looks.current < (signingIn ? SIGN_IN_LOOKS : LOOKS))))) return;
    let live = true;
    const ask = () =>
      api
        .json<VaultDream>(looks.current++ && !signingIn ? url : `${url}?agents=ask`, { cache: "no-store" })
        .then((next) => live && show(next))
        .catch((e: Error) => {
          if (!live) return;
          setError(e.message || "Couldn't ask how the dream is going.");
          setAgain((n) => n + 1);
        });
    const timer = setTimeout(() => void ask(), (dream && !(signingIn && looks.current === 0)) || error ? ASK_EVERY_MS : 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [url, dream, error, show, signingIn, again]);

  /** Ask at once whether the sign-in is there. */
  function checkSignIn() {
    looks.current = 0;
    setChecking(true);
    setAgain((n) => n + 1);
  }

  async function start() {
    setStarting(true);
    setRefused(null);
    try {
      show(await api.json<VaultDream>(url, { method: "POST", body: JSON.stringify({ agent: runner === "server" ? null : runner }) }));
    } catch (e) {
      setRefused(e instanceof Error && e.message ? e.message : "Couldn't start the dream.");
    } finally {
      setStarting(false);
    }
  }

  const by = running && dream.agent ? AGENT_NAMES[dream.agent] : null;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-5" data-testid="dream-dialog">
        <DialogHeader className="border-b-0 pb-0">
          <DialogTitle className="flex items-center gap-2.5 text-lg">
            <MoonStar className="size-5" />
            Dream
          </DialogTitle>
          <DialogDescription>
            Reads {KNOWLEDGE} in {vault.name} and keeps short pages about it in the dream folder, each line with its source. {PRIVATE_FOLDER} is not read. Outdated text in your documents is corrected as a tracked change you can reject.
          </DialogDescription>
        </DialogHeader>
        {dream?.available === false ? (
          <p className="text-sm text-muted-foreground">The dream is not set up here.</p>
        ) : (
          <>
            <div className="text-sm" role="status">
              {!dream && !error && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading" />}
              {dream && (first ? <FirstDream vaultId={vault.id} kind={vault.kind ?? "personal"} /> : <p>{dreamLine(dream)}</p>)}
              {dream?.state === "idle" && dream.finishedAt && (
                <p className="text-muted-foreground">
                  Last run <RelativeTime value={dream.finishedAt} />
                </p>
              )}
              {running && <p className="text-muted-foreground">{by ? `Runs on ${by}. Keep Markbase open on your computer.` : "You can close this window. The dream goes on."}</p>}
              {(refused ?? error) && <p className="text-destructive">{refused ?? error}</p>}
            </div>
            {runners && <RunsOn runners={runners} value={runner} onPick={setPicked} />}
            {runners && !runners.computer && <p className="text-sm text-muted-foreground">Open Markbase on your computer to use its agents.</p>}
            {signingIn && (
              <div className="space-y-2 text-sm" data-testid="dream-sign-in">
                <p className="text-muted-foreground">Sign in to {AGENT_NAMES[signingIn]} with your plan. Run this in Terminal:</p>
                <CopyField value={SIGN_IN_COMMANDS[signingIn]} copyLabel="Copy the command" />
              </div>
            )}
            {vault.role === "member" ? <p className="text-sm text-muted-foreground">The vault&rsquo;s owner starts its dreams.</p> : <div className="flex gap-2">
              {first && (
                <Button variant="outline" size="cta" className="flex-1" onClick={onClose}>
                  Not yet
                </Button>
              )}
              <Button variant="accent" size="cta" className="flex-1" disabled={!runner || running || starting || (signingIn !== null && checking)} onClick={() => (signingIn ? checkSignIn() : void start())}>
                {(running || starting || (signingIn && checking)) && <Loader2 className="animate-spin" />}
                {signingIn ? (checking ? "Checking" : "I've signed in") : running ? "Dreaming" : first ? "Start the first dream" : "Dream now"}
              </Button>
            </div>}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
