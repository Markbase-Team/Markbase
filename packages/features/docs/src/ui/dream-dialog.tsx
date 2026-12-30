"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FilePenLine, ListTree, GitCompareArrows, Loader2, MoonStar } from "lucide-react";
import { api } from "@markbase/shared/api-client";
import { FIRST_DOC_PATHS, isPrivate, KNOWLEDGE, PRIVATE_FOLDER, inKnowledge, type DreamRunDetail, type DreamRuns, type DreamRunSummary, type VaultKind } from "@markbase/shared/docs";
import { Button } from "@markbase/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@markbase/ui/select";
import { Switch } from "@markbase/ui/switch";
import { RelativeTime } from "@markbase/ui/relative-time";
import { AllowanceCard, Bar, CreditOffer, isSpent, onMonth, type Allowance } from "./dream-credit";
import { DreamTemplates } from "./dream-templates";
import { DreamHero } from "./dream-hero";
import { refreshDocList } from "./doc-list-fetch";
import type { VaultMeta } from "./new-vault-modal";
import { dreamRunsPath, dreamSettingsPath } from "./use-has-dream";

// A vault's dream: start one, and see how it is going. A run takes minutes to
// hours and goes on with this window closed; its files are saved when it ends.
// It asks the calls anyone with a key can (handlers/dream-runs.ts).

/** Milliseconds between asks while a run is going. */
const ASK_EVERY_MS = 3000;

/** The vault's newest run. How far it is comes with the run itself, not with the list. */
type LastRun = Pick<DreamRunSummary, "id" | "status" | "error" | "ended_at"> & Partial<Pick<DreamRunDetail, "waiting" | "progress" | "documents_read" | "pages_changed" | "findings">>;

/** What the window knows of the dream. What its owner may still spend, only the list of runs says. */
export interface Dream extends Allowance {
  available: boolean;
  /** Can Markbase run it? Only the list of runs says. */
  starts?: boolean;
  /** Does it run by itself? Only the list of runs says, and only where that is offered. */
  automatic?: boolean | null;
  run: LastRun | null;
}

/** Ask how the dream is going: a run in progress by its id, which also saves one that has ended, or else the newest there is. */
export async function askDream(vaultId: string, going: string | null): Promise<Dream> {
  if (going) {
    const run = await api.json<DreamRunDetail>(dreamRunsPath(vaultId, going), { cache: "no-store" });
    // Over: the list says what is left of the credit now.
    if (run.status === "running") return { available: true, run };
  }
  const { available, starts, credit, monthly, automatic, runs } = await api.json<DreamRuns>(dreamRunsPath(vaultId), { cache: "no-store" });
  const run = runs[0] ?? null;
  return run?.status === "running" ? { ...(await askDream(vaultId, run.id)), starts, credit, monthly, automatic } : { available, starts, credit, monthly, automatic, run };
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
  return p.stage === "dream" && p.done < p.total ? `Read ${p.done} of ${p.total} changed documents` : "Writing the index";
}

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** What the last run did, when it did anything. */
export function didLine({ documents_read: read = 0, pages_changed: pages = 0, findings }: LastRun): string | null {
  if (!read && !pages) return null;
  const found = findings?.new ?? 0;
  // An older run wrote pages. One that keeps an index alone changes none.
  const did = [`Read ${count(read, "document")}`, ...(pages ? [`wrote ${count(pages, "page")}`] : []), ...(found ? [`found ${count(found, "passage")} to check`] : [])];
  return `${did.length > 1 ? `${did.slice(0, -1).join(", ")} and ${did.at(-1)}` : did[0]}.`;
}

const WHAT_IT_DOES = [
  { icon: FilePenLine, title: "Fixes what’s out of date", text: "You accept or reject each change in your document." },
  { icon: GitCompareArrows, title: "Shows you where notes disagree", text: "You choose which one stands." },
  { icon: ListTree, title: "Keeps one index", text: "It\u2019s under Dream in the sidebar, and tells your agents which file to open." },
];

/** Where only what an account arrives with could be read. */
export const NOTHING_YET = "Write or import something of your own first, so a dream has something to read.";

/**
 * What a vault's first dream is about to do. Its files were there before the
 * dream was, and nobody put them where a dream reads, so the first time it
 * says how many it will read, and how to keep one out.
 */
function FirstDream({ vaultId, kind, most, onNothing }: { vaultId: string; kind: VaultKind; /** How many documents it may read, when its owner has only so many left this month. */ most: number | null; /** Is there nothing of their own to read? What an account arrives with is ours. */ onNothing: (nothing: boolean) => void }) {
  const [paths, setPaths] = useState<(string | null)[] | null>(null);
  const tell = useRef(onNothing);
  tell.current = onNothing;
  useEffect(() => {
    let live = true;
    // Not the list from memory: files may have come from the disk since, and a person decides by these numbers.
    refreshDocList<{ docs?: { path: string | null }[] }>(`/api/v1/docs?vault=${encodeURIComponent(vaultId)}`)
      .then((list) => {
        if (!live) return;
        const all = (list.docs ?? []).map((d) => d.path);
        setPaths(all);
        tell.current(!all.some((p) => inKnowledge(p, kind) && !(p && FIRST_DOC_PATHS.includes(p))));
      })
      // Without the numbers, the words still say which files.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [vaultId, kind]);
  const reads = paths?.filter((p) => inKnowledge(p, kind)).length;
  const leaves = paths?.filter((p) => isPrivate(p, kind)).length;
  return (
    <div className="space-y-4">
      <ul className="space-y-3">
        {WHAT_IT_DOES.map(({ icon: Icon, title, text }) => (
          <li key={title} className="flex gap-3">
            <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div>
              <p className="font-medium">{title}</p>
              <p className="text-muted-foreground">{text}</p>
            </div>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground" data-testid="first-dream">
        It reads {reads === undefined ? "everything" : count(reads, "file")} in {KNOWLEDGE} and never {PRIVATE_FOLDER}
        {leaves !== undefined && ` (${count(leaves, "file")}${kind === "team" ? " of yours" : ""})`}. To keep a file out, move it to {PRIVATE_FOLDER} first.
        {most !== null && reads !== undefined && reads > most && ` You have ${count(most, "document")} left this month, so it reads that many and later dreams read the rest.`}
        {kind === "team" && " Everyone in the vault can read what it writes."}
      </p>
    </div>
  );
}

export function DreamDialog({ vault, vaults, onVault, onClose, onFiles }: { vault: VaultMeta; /** The vaults to choose from, where this was not opened from one. */ vaults?: VaultMeta[]; onVault?: (vault: VaultMeta) => void; onClose: () => void; /** A run ended: the vault's files may have changed. */ onFiles: () => void }) {
  const [dream, setDream] = useState<Dream | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Counts the asks that failed: one that fails as the last one did calls for another too. */
  const [failures, setFailures] = useState(0);
  /** Why the last start did not happen. Stays until the next one. */
  const [refused, setRefused] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  /** Is it to dream by itself after the first one? Yes, unless they say no before they start it. */
  const [keep, setKeep] = useState(true);
  const wasRunning = useRef(false);
  const [nothingYet, setNothingYet] = useState(false);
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
      // Theirs to say from the first dream on: a later start leaves it as it is.
      if (first && typeof dream.automatic === "boolean" && dream.automatic !== keep) void setAutomatic(keep);
    } catch (e) {
      // Someone else in another window may have started one: follow theirs.
      const now = await askDream(vault.id, null).catch(() => null);
      if (now?.run?.status === "running") show(now);
      else setRefused(e instanceof Error && e.message ? e.message : "Couldn't start the dream.");
    } finally {
      setStarting(false);
    }
  }

  async function stop(run: string) {
    setStopping(true);
    setRefused(null);
    try {
      await api.json(dreamRunsPath(vault.id, run), { method: "DELETE" });
    } catch (e) {
      setRefused(e instanceof Error && e.message ? e.message : "Couldn't stop the dream.");
    }
    // Stopped, or over before it could be: the list says which.
    await askDream(vault.id, null).then(show).catch(() => {});
    setStopping(false);
  }

  /** Their time zone goes with it: it runs in their night. */
  async function setAutomatic(automatic: boolean) {
    const say = (value: boolean) => setDream((known) => known && { ...known, automatic: value });
    say(automatic);
    setRefused(null);
    try {
      await api.json(dreamSettingsPath(vault.id), { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ automatic, ...(automatic && { time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone }) }) });
    } catch (e) {
      say(!automatic);
      setRefused(e instanceof Error && e.message ? e.message : "Couldn't change that. Try again.");
    }
  }

  const running = going !== null;
  const first = dream?.available === true && !dream.run;
  const run = dream?.run ?? null;
  const credit = dream?.credit ?? null;
  const monthly = dream?.monthly ?? null;
  const spent = dream !== null && isSpent(dream);
  /** Does it offer a first dream? Opened from the window that asks, it does before the answer is here, so that the one does not blink into the other. */
  const offers = dream ? first && !spent : vaults !== undefined && !error;
  /** What pays for a dream here, in the owner's words. */
  const pays = dream && monthly && (onMonth(dream) || spent) ? "monthly documents" : "credit";
  const kind = vault.kind ?? "personal";
  const teamNote = kind === "team" ? "In this vault they use yours, not your team\u2019s." : undefined;
  const runsHere = vault.role !== "member" && dream?.starts !== false;
  const did = run && !running && run.status === "completed" ? didLine(run) : null;
  const part = running && run?.progress && run.progress.stage !== "lint" && run.progress.total > 0 ? run.progress.done / run.progress.total : null;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-5" data-testid="dream-dialog">
        {offers ? (
          <DreamHero>Dream fixes what’s out of date in {vault.name}, and keeps an index so agents open the right file.</DreamHero>
        ) : (
          <DialogHeader className="border-b-0 pb-0">
            <DialogTitle className="flex items-center gap-2.5 text-lg">
              <MoonStar className="size-5" />
              Dream
            </DialogTitle>
            <DialogDescription>A dream reads the documents in {vault.name} and keeps them organized.</DialogDescription>
          </DialogHeader>
        )}
        {dream?.available === false ? (
          <p className="text-sm text-muted-foreground">The dream is not set up here.</p>
        ) : (
          <>
            {vaults && vaults.length > 1 && !running && (
              <div className="flex items-center gap-3 text-sm">
                <span className="shrink-0 font-medium">Vault</span>
                <Select value={vault.id} onValueChange={(id) => onVault?.(vaults.find((v) => v.id === id)!)}>
                  <SelectTrigger className="min-w-0 flex-1" aria-label="Vault">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {vaults.map((v) => (
                      <SelectItem key={v.id} value={v.id}>
                        {v.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1 text-sm" role="status">
              {!dream && !error && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading" />}
              {dream && (first ? !spent && <FirstDream vaultId={vault.id} kind={kind} most={dream && onMonth(dream) ? monthly!.left : null} onNothing={setNothingYet} /> : <p className="font-medium">{did ?? dreamLine(run)}</p>)}
              {part !== null && (
                <div className="my-2.5">
                  <Bar part={part} />
                </div>
              )}
              {run?.ended_at && (
                <p className="text-muted-foreground">
                  Last dream <RelativeTime value={run.ended_at} />
                </p>
              )}
              {running && <p className="text-muted-foreground">You can close this window. The dream goes on.</p>}
              {(refused ?? error) && <p className="text-destructive">{refused ?? error}</p>}
            </div>
            {first && !spent && nothingYet && <p className="text-sm font-medium">{NOTHING_YET}</p>}
            {(credit || monthly) && running && (
              <p className="text-sm text-muted-foreground">
                {pays === "credit" ? "It stops by itself before it goes past your credit. If you stop it, what it has used so far still counts." : "It reads no more than you have left this month. If you stop it, the documents it has read still count."}
              </p>
            )}
            {(credit || monthly) && !running && !(offers && credit && !monthly) && <AllowanceCard credit={credit} monthly={monthly} note={spent || monthly ? undefined : teamNote} />}
            {runsHere && (!spent || monthly) && typeof dream?.automatic === "boolean" && (
              <label className="flex items-start gap-3 text-sm" data-testid="dream-automatic">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">Keep this vault organized</span>
                  <span className="block text-muted-foreground">Dreams overnight if something changed. Uses your {pays}{kind === "team" && ", as the vault\u2019s owner"}.</span>
                </span>
                <Switch checked={first ? keep : dream.automatic} onCheckedChange={(on) => (first ? setKeep(on) : void setAutomatic(on))} aria-label="Keep this vault organized" />
              </label>
            )}
            {runsHere && dream && !running && <DreamTemplates key={vault.id} vaultId={vault.id} onFiles={onFiles} onOpened={onClose} />}
            {!runsHere ? (
              <p className="text-sm text-muted-foreground">
                {dream?.starts === false ? "The vault\u2019s owner runs it with the markdream command on their computer." : "Only the vault\u2019s owner can start a dream here. It uses their credit or plan, never yours."}
              </p>
            ) : going ? (
              <Button variant="outline" size="cta" disabled={stopping} onClick={() => void stop(going)}>
                {stopping && <Loader2 className="animate-spin" />}
                Stop this dream
              </Button>
            ) : spent ? (
              <Button variant="outline" size="cta" onClick={onClose}>
                Close
              </Button>
            ) : (
              <DialogFooter className="flex-col gap-3 border-t-0 pt-1 sm:flex-col">
                <div className="flex gap-2">
                  {first && (
                    <Button variant="outline" size="cta" className="flex-1" onClick={onClose}>
                      Not yet
                    </Button>
                  )}
                  <Button variant="accent" size="cta" className="flex-1" disabled={!dream || starting || (first && nothingYet)} onClick={() => void start()}>
                    {starting ? <Loader2 className="animate-spin" /> : first && <MoonStar />}
                    {first ? "Start dreaming" : dream?.automatic ? "Dream now" : "Dream again"}
                  </Button>
                </div>
                {offers && credit && !monthly && <CreditOffer credit={credit} note={teamNote} />}
              </DialogFooter>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
