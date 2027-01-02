"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronRight, Loader2, Waypoints } from "lucide-react";
import { toast } from "sonner";
import type { TaskView } from "marknet";
import { canCallAgain, isSent, isSilent } from "marknet/called";
import { allSaid, closingNote, isOver, linksOf, noteText, textOf, type Part, type TaskState } from "marknet/tasks";
import { CHAT_AGENT_NAMES, isChatAgent } from "@markbase/agent/core/agents";
import { api } from "@markbase/shared/api-client";
import { GROK_BOT } from "@markbase/shared/grok-bot";
import { Button } from "@markbase/ui/button";
import { useFlag } from "@markbase/ui/flags";
import { Markdown } from "@markbase/ui/markdown";
import { Popover, PopoverContent, PopoverTrigger } from "@markbase/ui/popover";
import { RelativeTime } from "@markbase/ui/relative-time";
import { Switch } from "@markbase/ui/switch";
import { cn } from "@markbase/ui/utils";
import { GrokBotRow } from "./grok-bot";
import type { ConversationCopiesPort } from "./ports";

// The tasks that the agents of this account send each other on Marknet
// (packages/platform/marknet), for the person to read, and to stop.

const TASKS = "/api/v1/network/me/tasks";
/** How often the list is asked for again while it is open. */
const AGAIN_MS = 3_000;

const SAID: Record<TaskState, string> = {
  TASK_STATE_SUBMITTED: "Waiting for the Mac app",
  TASK_STATE_WORKING: "Working",
  TASK_STATE_INPUT_REQUIRED: "Has a question",
  TASK_STATE_COMPLETED: "Done",
  TASK_STATE_FAILED: "Could not finish",
  TASK_STATE_CANCELED: "Stopped",
};

const nameOf = (agent: string | null): string => (agent === null ? "You" : agent === GROK_BOT.id ? GROK_BOT.name : isChatAgent(agent) ? CHAT_AGENT_NAMES[agent] : agent);

/** How it stands. Grok Bot is called, so it waits for no Mac, and being told is not yet being at work. */
function standing(task: TaskView): string {
  if (isSilent(task)) return `No answer from ${nameOf(task.to)}`;
  if (isSent(task)) return "Sent";
  if (task.to === GROK_BOT.id && task.status.state === "TASK_STATE_SUBMITTED") return "Sending";
  return SAID[task.status.state];
}

/** What was said, with what it points at: an address as a link, and a file by its path, which opens it. */
const readable = (parts: readonly Part[]): string =>
  [textOf(parts), ...linksOf(parts).map(({ url, title }) => (/^https?:\/\//.test(url) ? `[${title ?? url}](${url})` : `\`${url}\``))].join("\n\n");

type OpenFile = (path: string, opts?: { newTab: boolean }) => void;

/** The button in the agent panel, and the list it opens. Nothing where Marknet is off. */
export function AgentTasks({ className, copies, onOpenFile }: { className?: string; copies?: ConversationCopiesPort; onOpenFile?: OpenFile }) {
  const on = useFlag("marknet");
  const [open, setOpen] = useState(false);
  if (!on) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger aria-label="Tasks between your agents" title="Tasks between your agents" className={className}>
        <Waypoints className="size-4" />
      </PopoverTrigger>
      <PopoverContent align="end" className="quiet-scrollbar max-h-[min(70vh,36rem)] overflow-y-auto p-2" data-testid="agent-tasks">
        <p className="px-2 pt-1 pb-2 font-medium">Tasks between your agents</p>
        <TaskList onOpenFile={onOpenFile} />
        <GrokBotRow />
        {copies && <KeepConversations copies={copies} />}
      </PopoverContent>
    </Popover>
  );
}

/** What is said with the agents stays on the computer, until the person turns this on. */
function KeepConversations({ copies }: { copies: ConversationCopiesPort }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [setting, setSetting] = useState(false);
  useEffect(() => {
    copies.on().then(setOn, () => {});
  }, [copies]);
  if (on === null) return null;
  const set = async (next: boolean) => {
    setSetting(true);
    const { ok, error } = await copies.set(next).catch((): { ok: boolean; error?: string } => ({ ok: false }));
    setSetting(false);
    if (ok) setOn(next);
    else toast.error(error ?? "That could not be changed.");
  };
  return (
    <label className="mt-1 flex items-start gap-3 border-t px-2 pt-3 pb-1">
      <span className="min-w-0 flex-1">
        <span className="block font-medium">Keep conversations in a vault</span>
        <span className="block text-muted-foreground">
          {on
            ? "What you say with Claude Code, Codex and Grok on this Mac is copied to your vault Conversations, each as a document. Turning this off leaves those there."
            : "What you say with Claude Code, Codex and Grok stays on this Mac. Turn this on to also upload it, from now on, to a private vault of yours."}
        </span>
      </span>
      <Switch checked={on} disabled={setting} onCheckedChange={(next) => void set(next)} aria-label="Keep conversations in a vault" />
    </label>
  );
}

function TaskList({ onOpenFile }: { onOpenFile?: OpenFile }) {
  const [tasks, setTasks] = useState<TaskView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const ask = useCallback(async () => {
    try {
      setTasks((await api.json<{ tasks: TaskView[] }>(TASKS)).tasks);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    const now = setTimeout(() => void ask(), 0);
    const again = setInterval(() => void ask(), AGAIN_MS);
    return () => {
      clearTimeout(now);
      clearInterval(again);
    };
  }, [ask]);

  const act = async (task: TaskView, what: "cancel" | "again") => {
    try {
      await api.json(`${TASKS}/${task.id}/${what}`, { method: "POST" });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : what === "cancel" ? "It could not be stopped." : "It could not be tried again.");
    }
    await ask();
  };

  if (!tasks) {
    if (failed) return <p className="px-2 pb-2 text-muted-foreground">The tasks could not be loaded. Trying again.</p>;
    return <Loader2 className="mx-auto my-4 size-4 animate-spin text-muted-foreground" />;
  }
  if (tasks.length === 0) return <p className="px-2 pb-2 text-muted-foreground">None yet. Ask Claude, Codex or Grok to give one of the others something to do.</p>;
  return (
    <ul className="space-y-0.5">
      {tasks.map((task) => (
        <TaskRow key={task.id} task={task} onAct={(what) => act(task, what)} onOpenFile={onOpenFile} />
      ))}
    </ul>
  );
}

function Said({ text, onOpenFile }: { text: string; onOpenFile?: OpenFile }) {
  return <Markdown content={text} onOpenFile={onOpenFile} className="max-w-none text-sm break-words text-foreground prose-p:my-1 prose-ul:my-1 prose-li:my-0" />;
}

function TaskRow({ task, onAct, onOpenFile }: { task: TaskView; onAct: (what: "cancel" | "again") => Promise<void>; onOpenFile?: OpenFile }) {
  const [open, setOpen] = useState(false);
  const [acting, setActing] = useState(false);
  const { state } = task.status;
  const offer = !isOver(task) ? ({ what: "cancel", label: "Stop" } as const) : canCallAgain(task) ? ({ what: "again", label: "Try again" } as const) : null;
  const note = open ? closingNote(task) : null;
  return (
    <li className="rounded-lg">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-start gap-1.5 rounded-lg px-2 py-1.5 text-left hover:bg-muted">
        <ChevronRight className={cn("mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        <span className="min-w-0 flex-1">
          <span className="block truncate">{task.title}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {nameOf(task.from)} to {nameOf(task.to)} · <span className={cn(state === "TASK_STATE_FAILED" && "text-destructive")}>{standing(task)}</span> · <RelativeTime value={task.status.timestamp} />
          </span>
        </span>
      </button>
      {open && (
        <div className="space-y-3 py-1 pr-2 pl-7">
          {allSaid(task).map(({ role, parts }, i) => (
            <div key={i}>
              <p className="text-xs text-muted-foreground">{nameOf(role === "ROLE_USER" ? task.from : task.to)}</p>
              <Said text={readable(parts)} onOpenFile={onOpenFile} />
            </div>
          ))}
          {note && (
            <div className="rounded-lg bg-muted px-3 py-2">
              <p className="text-xs text-muted-foreground">{nameOf(task.to)}&apos;s closing note</p>
              <Said text={[note.result, noteText(note)].filter(Boolean).join("\n\n")} onOpenFile={onOpenFile} />
            </div>
          )}
          {offer && (
            <Button
              size="sm"
              variant="outline"
              disabled={acting}
              onClick={async () => {
                setActing(true);
                await onAct(offer.what);
                setActing(false);
              }}
            >
              {offer.label}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
