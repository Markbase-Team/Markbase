"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, MoonStar } from "lucide-react";
import { api } from "@markbase/shared/api-client";
import { inKnowledge, isPrivate, KNOWLEDGE, PRIVATE_FOLDER, type DreamCredit, type DreamRunDetail, type DreamRuns, type DreamRunSummary, type VaultKind } from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { RelativeTime } from "@markbase/ui/relative-time";
import { refreshDocList } from "./doc-list-fetch";
import type { VaultMeta } from "./new-vault-modal";
import { dreamRunsPath } from "./use-has-dream";

// A vault's dream: start one, and see how it is going. A run takes minutes to
// hours and goes on with this window closed; its files are saved when it ends.
// It asks the calls anyone with a key can (handlers/dream-runs.ts).

/** Milliseconds between asks while a run is going. */
const ASK_EVERY_MS = 3000;

/** The vault's newest run. How far it is comes with the run itself, not with the list. */
type LastRun = Pick<DreamRunSummary, "id" | "status" | "error" | "ended_at"> & Partial<Pick<DreamRunDetail, "waiting" | "progress">>;

/** What the window knows of the dream. */
interface Dream {
  available: boolean;
  /** Can Markbase run it? Only the list of runs says. */
  starts?: boolean;
  /** What the owner may still spend. Only the list of runs says. */
  credit?: DreamCredit | null;
  run: LastRun | null;
}

/** Ask how the dream is going: a run in progress by its id, which also saves one that has ended, or else the newest there is. */
async function askDream(vaultId: string, going: string | null): Promise<Dream> {
  if (going) {
    const run = await api.json<DreamRunDetail>(dreamRunsPath(vaultId, going), { cache: "no-store" });
    // Over: the list says what is left of the credit now.
    if (run.status === "running") return { available: true, run };
  }
  const { available, starts, credit, runs } = await api.json<DreamRuns>(dreamRunsPath(vaultId), { cache: "no-store" });
  const run = runs[0] ?? null;
  return run?.status === "running" ? { ...(await askDream(vaultId, run.id)), starts, credit } : { available, starts, credit, run };
}

/** What the window says about the dream, in one line. */
export function dreamLine(run: LastRun | null): string {
  if (!run) return "Nothing has been read yet.";
  if (run.status === "stopped") return "The last run was stopped.";
  if (run.status !== "running") return run.error ?? "The dream files are up to date with the last run.";
  if (run.waiting) return "Waiting in line. It starts by itself.";
  const p = run.progress;
  if (!p) return "Getting ready";
  if (p.stage === "check") return p.done < p.total ? `Compared ${p.done} of ${p.total} changed documents` : "Saving what it found";
  return p.stage === "dream" && p.done < p.total ? `Read ${p.done} of ${p.total} changed documents` : "Tidying the dream files";
}

/** What the window says about the owner's credit. */
export function creditLine({ state, left, total, ends_at }: DreamCredit): string {
  const money = (dollars: number) => `$${dollars.toFixed(2)}`;
  if (state === "used") return `Your free dream credit is used up${left >= 0.01 ? `: the ${money(left)} left is too little for another dream` : ""}. Contact us to run more.`;
  const day = new Date(ends_at).toLocaleDateString(undefined, { month: "long", day: "numeric" });
  if (state === "over") return `Your free dream credit expired on ${day}. Contact us to run more.`;
  return `You have ${money(left)} of your ${money(total)} free dream credit left, until ${day}. It's given once and doesn't refill.`;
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

export function DreamDialog({ vault, onClose, onFiles }: { vault: VaultMeta; onClose: () => void; /** A run ended: the vault's files may have changed. */ onFiles: () => void }) {
  const [dream, setDream] = useState<Dream | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Counts the asks that failed: one that fails as the last one did calls for another too. */
  const [failures, setFailures] = useState(0);
  /** Why the last start did not happen. Stays until the next one. */
  const [refused, setRefused] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const wasRunning = useRef(false);
  const files = useRef(onFiles);
  files.current = onFiles;

  const show = useCallback((next: Dream) => {
    const running = next.run?.status === "running";
    if (wasRunning.current && !running) files.current();
    wasRunning.current = running;
    setDream((known) => ({ ...known, ...next }));
    setError(null);
  }, []);

  const going = dream?.run?.status === "running" ? dream.run.id : null;
  // Each answer sets the next ask: only while a run is going, or after a failed ask.
  useEffect(() => {
    if (dream && !error && !going) return;
    let live = true;
    const ask = () =>
      askDream(vault.id, going)
        .then((next) => live && show(next))
        .catch((e: Error) => {
          if (!live) return;
          setError(e.message || "Couldn't ask how the dream is going.");
          setFailures((n) => n + 1);
        });
    const timer = setTimeout(() => void ask(), dream || error ? ASK_EVERY_MS : 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [vault.id, going, dream, error, show, failures]);

  async function start() {
    setStarting(true);
    setRefused(null);
    try {
      const { id, status } = await api.json<Pick<DreamRunSummary, "id" | "status">>(dreamRunsPath(vault.id), { method: "POST" });
      show({ available: true, run: { id, status, error: null, ended_at: null } });
    } catch (e) {
      // Someone else in another window may have started one: follow theirs.
      const now = await askDream(vault.id, null).catch(() => null);
      if (now?.run?.status === "running") show(now);
      else setRefused(e instanceof Error && e.message ? e.message : "Couldn't start the dream.");
    } finally {
      setStarting(false);
    }
  }

  const running = going !== null;
  const first = dream?.available === true && !dream.run;
  const spent = !!dream?.credit && dream.credit.state !== "open";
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
              {dream && (first && !spent ? <FirstDream vaultId={vault.id} kind={vault.kind ?? "personal"} /> : <p>{dreamLine(dream.run)}</p>)}
              {dream?.run?.ended_at && (
                <p className="text-muted-foreground">
                  Last run <RelativeTime value={dream.run.ended_at} />
                </p>
              )}
              {running && <p className="text-muted-foreground">You can close this window. The dream goes on.</p>}
              {dream?.credit && !running && <p className="mt-2 text-muted-foreground" data-testid="dream-credit">{creditLine(dream.credit)}</p>}
              {(refused ?? error) && <p className="text-destructive">{refused ?? error}</p>}
            </div>
            {vault.role === "member" || dream?.starts === false ? <p className="text-sm text-muted-foreground">{dream?.starts === false ? "The vault\u2019s owner runs it with the markdream command on their computer." : "The vault\u2019s owner starts its dreams."}</p> : <div className="flex gap-2">
              {first && (
                <Button variant="outline" size="cta" className="flex-1" onClick={onClose}>
                  Not yet
                </Button>
              )}
              <Button variant="accent" size="cta" className="flex-1" disabled={!dream || running || starting || spent} onClick={() => void start()}>
                {(running || starting) && <Loader2 className="animate-spin" />}
                {running ? (dream?.run?.waiting ? "Waiting" : "Dreaming") : first ? "Start the first dream" : "Dream now"}
              </Button>
            </div>}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
