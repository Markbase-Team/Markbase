"use client";

import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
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
  ArrowUp,
  ChevronRight,
  FilePlus2,
  FileText,
  Globe,
  Pencil,
  Search,
  Square,
  SquareTerminal,
  TriangleAlert,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { ChatBlock, ChatTurn } from "@markbase/agent";
// The deep path, not the package root: the root re-exports the session runtime,
// which imports the Agent SDK, which imports async_hooks — none of which can
// exist in a browser bundle. This module imports nothing at all.
import type { ChatAgent } from "@markbase/agent/core/agents";
import { explainFailure } from "@markbase/agent/core/explain";
import { CopyButton } from "@markbase/ui/copy-button";
import { Markdown } from "@markbase/ui/markdown";
import { cn } from "@markbase/ui/utils";
import { stepFile, stepKind, stepLine, stepsLine, type AgentStep, type StepKind, type StepState } from "./agent-steps";

// How a conversation with an agent looks: assistant-ui's thread, in Markbase's
// colours. Adapted from its shadcn thread (https://github.com/assistant-ui/assistant-ui,
// MIT — see THIRD_PARTY_NOTICES.md). What is said, when it is sent and what is
// kept belong to agent-chat-dock.tsx, which hands its turns over as messages.

type OpenFile = (path: string, opts?: { newTab: boolean }) => void;
const OpenFileContext = createContext<OpenFile | undefined>(undefined);

/** The two blocks that are neither words nor steps, as assistant-ui's own kind of data. */
const SAID_APART = { error: "data-error", notice: "data-notice" } as const;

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
    <MessagePrimitive.Root className="flex justify-end" data-role="user">
      <div className="max-w-[85%] rounded-2xl bg-muted px-3.5 py-2 wrap-break-word whitespace-pre-wrap">
        <MessagePrimitive.Parts components={{ Text: PlainText }} />
      </div>
    </MessagePrimitive.Root>
  );
}

/** What a person typed is shown as they typed it. */
function PlainText({ text }: { text: string }) {
  return <>{text}</>;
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
              return <Prose text={part.text} />;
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
      className="max-w-none text-sm break-words text-foreground prose-headings:my-2 prose-headings:text-[1em] prose-p:my-2 prose-pre:my-2 prose-pre:overflow-x-auto first:prose-p:mt-0"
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
  if (block.kind === "error") return <FailureNotice text={block.text} />;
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
export function FailureNotice({ text }: { text: string }) {
  const { title, hint, retryable } = explainFailure(text, useContext(AnsweringAgent));
  const [showRaw, setShowRaw] = useState(false);
  // Nothing to expand when the headline already IS the message — an
  // unrecognised error is quoted rather than summarised.
  const hasMore = text.trim() !== title;
  return (
    <div className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2">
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
        </div>
      </div>
    </div>
  );
}

/**
 * The message box. `above` is what goes with the message or waits before it
 * (the selected text, queued messages), `tools` the buttons on its left.
 */
export function AgentComposer({ placeholder, above, tools }: { placeholder: string; above?: ReactNode; tools?: ReactNode }) {
  const running = useAuiState((s) => s.thread.isRunning);
  return (
    <ComposerPrimitive.Root className="flex shrink-0 flex-col gap-2 rounded-2xl border bg-background p-2 shadow-xs transition focus-within:border-foreground/30">
      {above}
      <ComposerPrimitive.Input
        rows={1}
        maxRows={8}
        placeholder={placeholder}
        aria-label="Message"
        className="w-full resize-none bg-transparent px-1.5 pt-1 leading-normal outline-none placeholder:text-muted-foreground disabled:opacity-60"
      />
      <div className="flex items-center gap-0.5">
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
