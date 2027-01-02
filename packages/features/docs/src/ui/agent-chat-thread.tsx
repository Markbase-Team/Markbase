"use client";

import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AttachmentPrimitive,
  AuiIf,
  ComposerPrimitive,
  groupPartByType,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  useScrollLock,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import {
  ArrowDown,
  ArrowDownLeft,
  ArrowUp,
  ChevronRight,
  File as FileIcon,
  FilePlus2,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  Pencil,
  Search,
  Square,
  SquareTerminal,
  TriangleAlert,
  Waypoints,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import type { ChatBlock, ChatTurn } from "@markbase/agent";
// The deep path, not the package root: the root re-exports the session runtime,
// which imports the Agent SDK, which imports async_hooks — none of which can
// exist in a browser bundle. This module imports nothing at all.
import { CHAT_AGENT_NAMES, type ChatAgent, type InstalledAgent } from "@markbase/agent/core/agents";
import type { FileKind } from "@markbase/agent/core/files";
import { explainFailure, type Fix } from "@markbase/agent/core/explain";
import { failureIn } from "@markbase/agent/core/failure";
import { Button } from "@markbase/ui/button";
import { CopyButton } from "@markbase/ui/copy-button";
import { Markdown } from "@markbase/ui/markdown";
import { cn } from "@markbase/ui/utils";
import { previewOf } from "./agent-files";
import { UpdateFailed, useAgentUpdate } from "./agent-not-ready";
import type { InstalledAgentsPort } from "./ports";
import { stepFile, stepKind, stepLine, stepsLine, type AgentStep, type StepKind, type StepState } from "./agent-steps";

// How a conversation with an agent looks: assistant-ui's thread, in Markbase's
// colours. Adapted from its shadcn thread (https://github.com/assistant-ui/assistant-ui,
// MIT — see THIRD_PARTY_NOTICES.md). What is said, when it is sent and what is
// kept belong to agent-chat-dock.tsx, which hands its turns over as messages.

type OpenFile = (path: string, opts?: { newTab: boolean }) => void;
const OpenFileContext = createContext<OpenFile | undefined>(undefined);

/** The blocks that are neither words nor steps, as assistant-ui's own kind of data. */
const SAID_APART = { error: "data-error", notice: "data-notice", file: "data-file", wake: "data-wake" } as const;

function partOf(block: ChatBlock): Exclude<ThreadMessageLike["content"], string>[number] {
  switch (block.kind) {
    case "text":
      return { type: "text", text: block.text };
    case "thinking":
      return { type: "reasoning", text: block.text };
    case "tool":
      return {
        type: "tool-call",
        toolCallId: block.id,
        toolName: block.name,
        // Not `args`: the runtime writes those out as text again for every token,
        // and a file being written is one long argument.
        artifact: block.input,
        result: block.result,
        isError: block.isError,
      };
    case "error":
    case "notice":
    case "file":
    case "wake":
      return { type: SAID_APART[block.kind], data: block };
  }
}

/** One of the dock's turns as assistant-ui's message. A stable function: the runtime converts a turn again only when it changed. */
export function messageOf(turn: ChatTurn): ThreadMessageLike {
  return { id: turn.id, role: turn.role, content: turn.blocks.map(partOf) };
}

/** Thinking and tool calls that follow each other are one run of steps. */
const byStepRun = groupPartByType({ reasoning: ["group-steps"], "tool-call": ["group-steps"] });

/**
 * The transcript. `children` stands after the last message: what is not said
 * by either side (a sign-in, an offer, a failure to start).
 */
export function AgentThread({ onOpenFile, children }: { onOpenFile?: OpenFile; children?: ReactNode }) {
  return (
    <OpenFileContext.Provider value={onOpenFile}>
      <ThreadPrimitive.Root className="relative flex min-h-0 flex-1 flex-col">
        {/* overflow-x-hidden: the panel never scrolls sideways — wide code
            scrolls inside its own block instead. */}
        <ThreadPrimitive.Viewport className="quiet-scrollbar flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto px-4 pt-3 pb-4">
          <div className="flex flex-col gap-5">
            <ThreadPrimitive.Messages>
              {({ message }) => (message.role === "user" ? <UserMessage /> : <AssistantMessage />)}
            </ThreadPrimitive.Messages>
            {children}
          </div>
          <ThreadPrimitive.ScrollToBottom asChild>
            <button
              type="button"
              aria-label="Scroll to the end"
              className="sticky bottom-0 z-10 mt-auto grid size-8 shrink-0 place-items-center self-center rounded-full border bg-background text-muted-foreground shadow-sm transition hover:text-foreground disabled:invisible"
            >
              <ArrowDown className="size-4" />
            </button>
          </ThreadPrimitive.ScrollToBottom>
        </ThreadPrimitive.Viewport>
      </ThreadPrimitive.Root>
    </OpenFileContext.Provider>
  );
}

function UserMessage() {
  return (
    <MessagePrimitive.Root className="flex flex-wrap justify-end gap-1.5" data-role="user">
      <MessagePrimitive.Parts components={{ Text: PlainText, data: { by_name: { file: GivenFile, wake: FromAnotherAgent } } }} />
    </MessagePrimitive.Root>
  );
}

/** What a person typed is shown as they typed it. */
function PlainText({ text }: { text: string }) {
  return (
    <div className="flex w-full justify-end">
      <div className="max-w-[85%] rounded-2xl bg-muted px-3.5 py-2 wrap-break-word whitespace-pre-wrap">{text}</div>
    </div>
  );
}

/**
 * What another agent said, which nobody typed here: on the left, and folded
 * into who it is from. The answer under it tells the person what it came to.
 */
function FromAnotherAgent({ data }: { data: unknown }) {
  const [open, setOpen] = useState(false);
  // The last, but for the answer to it.
  const past = useAuiState((s) => s.message.index < s.thread.messages.length - 2);
  const block = data as ChatBlock;
  if (block.kind !== "wake") return null;
  // Why it failed is for the person too: not folded, and with what to do about it.
  if (block.failed) {
    return (
      <div className="w-full space-y-1.5" data-testid="from-another-agent">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <ArrowDownLeft className="size-3.5 shrink-0" />
          {block.headline}
        </p>
        <FailureNotice text={block.text} taskOf={block.failed} past={past} />
      </div>
    );
  }
  return (
    <div className="w-full rounded-xl border px-3.5 py-2" data-testid="from-another-agent">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-1.5 text-left text-xs text-muted-foreground transition hover:text-foreground">
        <ArrowDownLeft className="size-3.5 shrink-0" />
        {block.headline}
        <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} />
      </button>
      {open && (
        <div className="mt-1.5">
          <Prose text={block.text} />
        </div>
      )}
    </div>
  );
}

/** A file they gave with it. */
function GivenFile({ data }: { data: unknown }) {
  const block = data as ChatBlock;
  return block.kind === "file" ? <FileChip name={block.name} kind={block.file} preview={block.preview} /> : null;
}

const FILE_ICON: Record<FileKind, LucideIcon> = { image: ImageIcon, video: Film, pdf: FileText, file: FileIcon };

/** One file: its picture or its kind, and its name. `children` is what can be done with it. */
function FileChip({ name, kind, preview, busy = false, failed = false, children }: { name: string; kind: FileKind; preview?: string; busy?: boolean; failed?: boolean; children?: ReactNode }) {
  const Icon = busy ? Loader2 : FILE_ICON[kind];
  return (
    <div className={cn("flex h-9 max-w-full min-w-0 items-center gap-2 rounded-lg border bg-background py-1 pr-2 pl-1 text-xs", failed && "border-destructive/40 text-destructive")}>
      {preview ? (
        // eslint-disable-next-line @next/next/no-img-element -- a data URL made on this page
        <img src={preview} alt="" className="size-7 shrink-0 rounded-md object-cover" />
      ) : (
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
          <Icon className={cn("size-3.5", busy && "animate-spin")} />
        </span>
      )}
      <span className="max-w-40 truncate" title={name}>
        {name}
      </span>
      {children}
    </div>
  );
}

/** The files that go with the message being written. */
function HeldFiles() {
  const some = useAuiState((s) => s.composer.attachments.length > 0);
  if (!some) return null;
  return (
    <div className="flex flex-wrap gap-1.5" data-testid="held-files">
      <ComposerPrimitive.Attachments>
        {({ attachment: { name, type, file, status } }) => (
          <FileChip name={name} kind={type as FileKind} preview={previewOf(file)} busy={status.type === "running"} failed={status.type === "incomplete"}>
            <AttachmentPrimitive.Remove aria-label={`Remove ${name}`} className="-mr-1 grid size-4 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground">
              <X className="size-3" />
            </AttachmentPrimitive.Remove>
          </FileChip>
        )}
      </ComposerPrimitive.Attachments>
    </div>
  );
}

/** The whole panel takes files dropped on it, and says so while one is held over it. */
export function FileDrop({ className, disabled, children }: { className?: string; disabled?: boolean; children: ReactNode }) {
  return (
    <ComposerPrimitive.AttachmentDropzone disabled={disabled} className={cn("group/drop relative", className)} data-testid="file-drop">
      {children}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-2 z-20 hidden place-items-center rounded-2xl border-2 border-dashed border-foreground/30 bg-background/90 group-data-[dragging=true]/drop:grid"
      >
        <span className="flex items-center gap-2 font-medium">
          <Paperclip className="size-4" />
          Drop to add to your message
        </span>
      </div>
    </ComposerPrimitive.AttachmentDropzone>
  );
}

function AssistantMessage() {
  const running = useAuiState((s) => s.message.status?.type === "running");
  return (
    <MessagePrimitive.Root className="group/reply space-y-2.5 leading-relaxed" data-role="assistant">
      <MessagePrimitive.GroupedParts groupBy={byStepRun} indicator="always">
        {({ part, children }) => {
          switch (part.type) {
            case "group-steps":
              return <StepRun indices={part.indices}>{children}</StepRun>;
            case "text":
              // Claude says some of its failures as if they were its answer.
              return failureIn({ type: "text", content: part.text }) ? <SaidApart block={{ kind: "error", text: part.text }} /> : <Prose text={part.text} />;
            case "reasoning":
              return <Thought text={part.text} />;
            case "tool-call":
              return (
                <StepRow
                  step={{ name: part.toolName, input: inputOf(part.artifact), state: stateOf(part, running) }}
                  result={typeof part.result === "string" ? part.result : undefined}
                />
              );
            case "data":
              return <SaidApart block={part.data as ChatBlock} />;
            case "indicator":
              return <Working />;
            default:
              return null;
          }
        }}
      </MessagePrimitive.GroupedParts>
      {!running && <CopyReply />}
    </MessagePrimitive.Root>
  );
}

const inputOf = (artifact: unknown): Record<string, unknown> => (artifact ?? {}) as Record<string, unknown>;

/** A step with no result is going on while its answer is, and was cut short after. */
function stateOf(part: { result?: unknown; isError?: boolean }, running: boolean): StepState {
  if (part.isError) return "failed";
  if (part.result !== undefined) return "done";
  return running ? "running" : "stopped";
}

/** Agent replies are markdown. A file path in inline code opens that file. */
const Prose = memo(function Prose({ text }: { text: string }) {
  return (
    <Markdown
      content={text}
      onOpenFile={useContext(OpenFileContext)}
      // The size has to sit HERE: Markdown carries `prose-sm`, which sets one of its own.
      className="max-w-none text-sm break-words text-foreground prose-headings:my-2 prose-headings:text-[1em] prose-p:my-2 prose-ol:my-2 prose-ul:my-2 prose-pre:my-2 prose-pre:overflow-x-auto first:prose-p:mt-0"
    />
  );
});

const Thought = memo(function Thought({ text }: { text: string }) {
  return <p className="py-0.5 pl-6 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">{text}</p>;
});

/** How long the scroll is held while a fold opens, so the page does not jump to its end. */
const FOLD_MS = 200;

/**
 * A run of steps, folded into one line: what the agent is doing now, or what
 * the run came to. The answer is what a person came for; how it got there is a
 * click away.
 */
function StepRun({ indices, children }: { indices: readonly number[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const fold = useRef<HTMLDivElement>(null);
  const hold = useScrollLock(fold, FOLD_MS);
  const parts = useAuiState((s) => s.message.parts);
  const running = useAuiState((s) => s.message.status?.type === "running");
  const steps = useMemo<AgentStep[]>(
    () =>
      indices.flatMap((i) => {
        const part = parts[i];
        return part?.type === "tool-call" ? [{ name: part.toolName, input: inputOf(part.artifact), state: stateOf(part, running) }] : [];
      }),
    [indices, parts, running]
  );
  const busy = steps.some((s) => s.state === "running");
  return (
    <div ref={fold}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          hold();
          setOpen((o) => !o);
        }}
        className="flex max-w-full items-center gap-1.5 text-left text-xs text-muted-foreground transition hover:text-foreground"
      >
        <span className={cn("truncate", busy && "animate-pulse motion-reduce:animate-none")}>{stepsLine(steps)}</span>
        <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} />
      </button>
      {open && <div className="mt-1.5 space-y-0.5 border-l pl-2">{children}</div>}
    </div>
  );
}

const STEP_ICON: Record<StepKind, LucideIcon> = {
  read: FileText,
  edit: Pencil,
  write: FilePlus2,
  search: Search,
  web: Globe,
  command: SquareTerminal,
  agent: Waypoints,
  other: Wrench,
};

/** One step. Its file opens the document; the rest of the line shows what went in and what came out. */
function StepRow({ step, result }: { step: AgentStep; result?: string }) {
  const [open, setOpen] = useState(false);
  const onOpenFile = useContext(OpenFileContext);
  const row = useRef<HTMLDivElement>(null);
  const hold = useScrollLock(row, FOLD_MS);
  const { verb, what, ending } = stepLine(step);
  const file = stepFile(step);
  const Icon = STEP_ICON[stepKind(step.name)];
  const failed = step.state === "failed";
  const toggle = () => {
    hold();
    setOpen((o) => !o);
  };
  return (
    <div ref={row} className="text-xs text-muted-foreground">
      <div className="flex items-center gap-1 rounded-md px-1 py-1 hover:bg-muted">
        <Icon className={cn("mr-0.5 size-3.5 shrink-0", failed && "text-destructive")} />
        {file && onOpenFile ? (
          <>
            <span className="shrink-0">{verb}</span>
            <button
              type="button"
              onClick={(e) => onOpenFile(file, { newTab: e.metaKey || e.ctrlKey })}
              title={`Open ${what}`}
              className="min-w-0 truncate text-left text-foreground underline-offset-2 hover:underline"
            >
              {what}
            </button>
          </>
        ) : (
          <span className="min-w-0 truncate">
            {verb} {what}
          </span>
        )}
        {ending && <span className={cn("shrink-0", failed && "text-destructive")}>{ending}</span>}
        <button type="button" onClick={toggle} aria-expanded={open} aria-label={`Details: ${verb} ${what}`} className="flex min-w-6 flex-1 justify-end self-stretch hover:text-foreground">
          <ChevronRight className={cn("size-3.5 self-center transition-transform", open && "rotate-90")} />
        </button>
      </div>
      {open && (
        <div className="my-1 space-y-1.5 rounded-md bg-muted/60 p-2 font-mono text-[11px]">
          <pre className="max-h-40 overflow-auto break-words whitespace-pre-wrap">{JSON.stringify(step.input, null, 2)}</pre>
          {result !== undefined && (
            <pre className={cn("max-h-64 overflow-auto border-t pt-1.5 break-words whitespace-pre-wrap", failed && "text-destructive")}>{result}</pre>
          )}
        </div>
      )}
    </div>
  );
}

/** The agent is at it, and for how long. */
function Working() {
  const [secs, setSecs] = useState(0);
  // The clock is read where clocks belong — in the effect, after mounting — so
  // the render itself stays pure.
  useEffect(() => {
    const started = Date.now();
    const t = setInterval(() => setSecs(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
      <span className="size-2 shrink-0 animate-pulse rounded-full bg-foreground motion-reduce:animate-none" />
      Working
      {secs > 0 && <span className="tabular-nums opacity-70">{secs}s</span>}
    </div>
  );
}

/** Copy what was answered, without the steps. Quiet until pointed at. */
function CopyReply() {
  const text = useAuiState((s) => s.message.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n\n"));
  if (!text) return null;
  return (
    <div className="-mb-4 -ml-1.5 opacity-0 transition-opacity group-focus-within/reply:opacity-100 group-hover/reply:opacity-100">
      <CopyButton text={text} label="Copy reply" iconOnly />
    </div>
  );
}

function SaidApart({ block }: { block: ChatBlock }) {
  // What to do is offered for the last thing said, not for what was got past.
  const past = useAuiState((s) => !s.message.isLast);
  if (block.kind === "error") return <FailureNotice text={block.text} past={past} />;
  if (block.kind !== "notice") return null;
  return (
    <div
      className={cn(
        "rounded-lg px-3 py-1.5 text-xs",
        block.level === "warning" ? "bg-amber-500/10 text-amber-600 dark:text-amber-400" : "bg-muted text-muted-foreground"
      )}
    >
      {block.text}
    </div>
  );
}

/** What the panel can do about a failure. One that is missing has no button. */
export interface FailureFixes {
  /** Send the message that failed again. */
  retry?: () => void;
  /** Have the task that agent was given sent to it again. */
  resend?: (agent: ChatAgent) => void;
  signIn?: (agent: ChatAgent) => void;
  update?: InstalledAgentsPort["update"];
  /** Open that agent in the panel. */
  setUp?: (agent: ChatAgent) => void;
}
export const Fixes = createContext<FailureFixes>({});

const FIX_LABEL: Record<Fix, (name: string) => string> = {
  retry: () => "Try again",
  "sign-in": (name) => `Sign in to ${name}`,
  update: (name) => `Update ${name}`,
  "set-up": (name) => `Open ${name}`,
};

/** The one thing to press about a failure, and once that is done, sending it again. */
function FixButton({ fix, agent, ofTask }: { fix: Fix; agent: ChatAgent; ofTask: boolean }) {
  const { retry, resend, signIn, update, setUp } = useContext(Fixes);
  const [done, setDone] = useState(false);
  const now = done ? "retry" : fix;
  if (now === "update") return agent !== "claude" && update ? <UpdateButton agent={agent} update={update} onUpdated={() => setDone(true)} /> : null;
  const press = {
    retry: ofTask ? resend && (() => resend(agent)) : retry,
    "sign-in": signIn && (() => (signIn(agent), setDone(true))),
    "set-up": setUp && (() => setUp(agent)),
  }[now];
  return press ? <Fixing onClick={press}>{FIX_LABEL[now](CHAT_AGENT_NAMES[agent])}</Fixing> : null;
}

function UpdateButton({ agent, update, onUpdated }: { agent: InstalledAgent; update: InstalledAgentsPort["update"]; onUpdated: () => void }) {
  const { busy, error, run } = useAgentUpdate(agent, update, onUpdated);
  const name = CHAT_AGENT_NAMES[agent];
  return (
    <div className="mt-1 space-y-1">
      {error && <UpdateFailed agent={agent} error={error} />}
      <Fixing disabled={busy} onClick={run}>
        {busy ? `Updating ${name}…` : FIX_LABEL.update(name)}
      </Fixing>
    </div>
  );
}

const Fixing = (props: { onClick: () => void; disabled?: boolean; children: ReactNode }) => <Button type="button" variant="outline" size="sm" className="mt-2 flex" {...props} />;

/** Whose answers these are, which a failure is said of. */
export const AnsweringAgent = createContext<ChatAgent>("claude");

/**
 * A failure, said in words.
 *
 * What arrives is written for a terminal — `API Error: 500 {"type":"error",…}` —
 * and printed as-is it answers none of the three questions a person has: what
 * happened, whose fault it is, and whether trying again is worth anything. So
 * the panel leads with that, and keeps the original a click away rather than
 * throwing it out: an error we have not seen before is exactly the one somebody
 * will need to read in full.
 */
export function FailureNotice({ text, taskOf, past = false }: { text: string; taskOf?: ChatAgent; past?: boolean }) {
  const answering = useContext(AnsweringAgent);
  const agent = taskOf ?? answering;
  const { title, hint, retryable, fix } = explainFailure(text, agent);
  const [showRaw, setShowRaw] = useState(false);
  // Nothing to expand when the headline already IS the message — an
  // unrecognised error is quoted rather than summarised.
  const hasMore = text.trim() !== title;
  return (
    <div role="alert" className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2">
      <div className="flex items-start gap-2">
        <TriangleAlert className="mt-[3px] size-3.5 shrink-0 text-destructive" />
        <div className="min-w-0 flex-1">
          <div className="font-medium text-destructive">{title}</div>
          {hint && <div className="mt-0.5 text-muted-foreground">{hint}</div>}
          {!hint && retryable && (
            <div className="mt-0.5 text-muted-foreground">Sending it again is safe.</div>
          )}
          {hasMore && (
            <button
              type="button"
              onClick={() => setShowRaw((v) => !v)}
              className="mt-1 text-[11px] text-muted-foreground underline-offset-2 hover:underline"
            >
              {showRaw ? "Hide details" : "Details"}
            </button>
          )}
          {showRaw && (
            <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words text-[11px] text-muted-foreground">
              {text}
            </pre>
          )}
          {fix && !past && <FixButton fix={fix} agent={agent} ofTask={taskOf !== undefined} />}
        </div>
      </div>
    </div>
  );
}

/** A quiet button under the message. */
export const composerButtonCls =
  "grid size-7 place-items-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40";

/**
 * The message box. `above` is what goes with the message or waits before it
 * (the selected text, queued messages), `tools` the buttons on its left.
 */
export function AgentComposer({ placeholder, above, tools }: { placeholder: string; above?: ReactNode; tools?: ReactNode }) {
  const running = useAuiState((s) => s.thread.isRunning);
  return (
    <ComposerPrimitive.Root className="flex shrink-0 flex-col gap-2 rounded-2xl border bg-background p-2 shadow-xs transition focus-within:border-foreground/30">
      {above}
      <HeldFiles />
      <ComposerPrimitive.Input
        rows={1}
        maxRows={8}
        placeholder={placeholder}
        aria-label="Message"
        className="w-full resize-none bg-transparent px-1.5 pt-1 leading-normal outline-none placeholder:text-muted-foreground disabled:opacity-60"
      />
      <div className="flex items-center gap-0.5">
        <ComposerPrimitive.AddAttachment asChild>
          <button type="button" className={composerButtonCls} aria-label="Add files" title="Add files: images, videos, PDFs">
            <Paperclip className="size-4" />
          </button>
        </ComposerPrimitive.AddAttachment>
        {tools}
        <div className="flex-1" />
        {running && (
          <ComposerPrimitive.Cancel asChild>
            <button
              type="button"
              className="grid size-7 shrink-0 place-items-center rounded-full bg-foreground text-background transition hover:opacity-90"
              aria-label="Stop (Esc)"
              title="Stop (Esc)"
            >
              <Square className="size-3 fill-current" />
            </button>
          </ComposerPrimitive.Cancel>
        )}
        {/* Kept visible while running: the placeholder that explains queueing
            disappears the moment you type, so the button has to be the thing
            that says a reply can be sent now. */}
        <AuiIf condition={(s) => !s.thread.isRunning || !s.composer.isEmpty}>
          <ComposerPrimitive.Send asChild>
            <button
              type="submit"
              className="ml-1 grid size-7 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground transition hover:brightness-95 disabled:opacity-40"
              aria-label={running ? "Queue reply" : "Send"}
              title={running ? "Sends when the agent finishes" : "Send"}
            >
              <ArrowUp className="size-4" />
            </button>
          </ComposerPrimitive.Send>
        </AuiIf>
      </div>
    </ComposerPrimitive.Root>
  );
}
