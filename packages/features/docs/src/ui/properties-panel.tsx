"use client";

import { useId, useState } from "react";
import { type Editor, useEditorState } from "@tiptap/react";
import { AlertTriangle, AlignLeft, ArrowRightLeft, Calendar, ChevronDown, CircleDot, FileText, Folder, Hash, type LucideIcon, Plus, Server, SlidersHorizontal, SquareCheck, Tag, User, Users, X } from "lucide-react";
import { AUDIENCES, CORE_FIELDS, DOC_STATUSES, timestampMs, type FieldWarning, type JSONValue, type VaultKnown } from "@markbase/shared/docs";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@markbase/ui/dropdown-menu";
import { submitKeys } from "@markbase/ui/keys";
import { cn } from "@markbase/ui/utils";
import { useDocStatus } from "./use-doc-status";
import { useVaultKnown } from "./use-vault-known";
import { ConnectHint } from "./connect-hint";

// The Properties panel: the document's front matter, read from and written to
// the single `frontmatter` node at the top of the document.
//
// A box: closed, one line that says how many there are and sums the document up; open, one row a
// field: Markbase's own (doc types, layer 1) in a fixed order, each with the
// input its type calls for, then the team's, typed by their values. A field is
// shown under a name a person would use (`review_by` is "Review by"); the file
// keeps the name agents read. A warning Markbase has about a field (a value of
// the wrong shape, a field that can't mean what it says) sits under its value.
// Trust and the Confirm button are the Timeline panel's.

type FM = Record<string, JSONValue>;

/** The core fields a person sets by hand, in the order they are shown. `verified` is never typed. */
const CORE: readonly string[] = ["type", "status", "owner", "audience", "covers", "review_by", "superseded_by"].filter((f) => (CORE_FIELDS as readonly string[]).includes(f));
/** What a core field holds when it is added with nothing typed yet. */
const CORE_DEFAULTS: Record<string, JSONValue> = { status: "stable", audience: "both", covers: [] };

/** What Markbase's fields are called on screen, and what the Add menu says each is for. */
const FIELDS: Record<string, { label: string; hint: string }> = {
  type: { label: "Type", hint: "Runbook, spec, meeting notes" },
  status: { label: "Status", hint: "Draft, stable or deprecated" },
  owner: { label: "Owner", hint: "Who keeps it up to date" },
  audience: { label: "Audience", hint: "People, agents or both" },
  covers: { label: "Covers", hint: "The files it is about" },
  review_by: { label: "Review by", hint: "When to check it again" },
  superseded_by: { label: "Replaced by", hint: "The newer document" },
  service: { label: "Service", hint: "The service it is about" },
};

/** `review_by` as a person reads it. A team's own `launch_date` is "Launch date". */
export function fieldLabel(field: string): string {
  const known = FIELDS[field]?.label;
  if (known) return known;
  const words = field.replace(/_+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : field;
}

/** The icon beside a field: its own, or its kind's. */
const ICONS: Record<string, LucideIcon> = { type: FileText, status: CircleDot, audience: Users, superseded_by: ArrowRightLeft };
const KIND_ICONS: Record<Kind, LucideIcon> = {
  select: CircleDot,
  service: Server,
  paths: Folder,
  tags: Tag,
  person: User,
  link: ArrowRightLeft,
  date: Calendar,
  checkbox: SquareCheck,
  number: Hash,
  text: AlignLeft,
};

/** The words for a fixed choice, where its own word is not enough. */
const CHOICES: Record<string, string> = { human: "People", agent: "Agents", both: "People & agents" };
const choiceLabel = (value: string): string => CHOICES[value] ?? fieldLabel(value);

const STATUS_DOTS: Record<string, string> = { draft: "bg-amber-400", stable: "bg-emerald-500", deprecated: "bg-muted-foreground/50" };

/** A warning names fields as the file does, in backticks, for agents too; here it uses the names on screen. */
function plainWarning(message: string): string {
  return message.replace(/`([^`]+)`/g, (_, code: string) => {
    const [field, value] = code.split(/:\s*/);
    if (!FIELDS[field]) return code;
    return value ? `${fieldLabel(field)} set to ${choiceLabel(value)}` : fieldLabel(field);
  });
}

function readFrontmatter(editor: Editor): FM {
  const first = editor.state.doc.firstChild;
  if (first?.type.name === "frontmatter") return { ...((first.attrs.data as FM) ?? {}) };
  return {};
}

function writeFrontmatter(editor: Editor, data: FM) {
  editor.commands.command(({ tr, state }) => {
    const first = state.doc.firstChild;
    const empty = Object.keys(data).length === 0;
    const type = state.schema.nodes.frontmatter;
    if (first?.type.name === "frontmatter") {
      if (empty) tr.delete(0, first.nodeSize);
      else tr.setNodeMarkup(0, undefined, { data });
    } else if (!empty) {
      tr.insert(0, type.create({ data }));
    }
    return true;
  });
}

type Kind = "select" | "service" | "paths" | "tags" | "date" | "checkbox" | "number" | "person" | "link" | "text";

/** The input a field gets: its core meaning first, else what its value is. */
export function fieldKind(key: string, value: JSONValue): Kind {
  if (key === "status" || key === "audience") return "select";
  if (key === "service") return "service";
  if (key === "covers") return "paths";
  if (key === "owner") return "person";
  if (key === "superseded_by") return "link";
  if (typeof value === "boolean") return "checkbox";
  if (typeof value === "number") return "number";
  if (Array.isArray(value)) return "tags";
  if (key === "review_by" || (typeof value === "string" && !Number.isNaN(timestampMs(value)))) return "date";
  return "text";
}

const OPTIONS: Record<string, readonly string[]> = { status: DOC_STATUSES, audience: AUDIENCES };

/** "Dec 15" for a date as written, with its year if asked; a date-only value is a day, not midnight UTC. */
function shortDate(value: string, year = false): string {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const d = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(year && { year: "numeric" }) });
}

/** Who `human:Ada` or `team:growth` is, without the scheme. */
const ownerName = (owner: string): string => owner.replace(/^(human|team):/, "");

/** What the closed line says after "Properties": the status, the type, the owner and the review date. */
export function summaryParts(data: FM): string[] {
  const parts: string[] = [];
  if (typeof data.status === "string" && DOC_STATUSES.some((v) => v === data.status)) parts.push(choiceLabel(data.status));
  if (typeof data.type === "string" && data.type) parts.push(data.type);
  if (typeof data.owner === "string" && data.owner) parts.push(ownerName(data.owner));
  if (typeof data.review_by === "string" && data.review_by) parts.push(`Review by ${shortDate(data.review_by)}`);
  return parts;
}

export function PropertiesPanel({ editor, editable, docId, vaultId }: { editor: Editor; editable: boolean; docId?: string; vaultId?: string | null }) {
  const dataJson = useEditorState({ editor, selector: ({ editor: ed }) => JSON.stringify(readFrontmatter(ed)) });
  const data: FM = JSON.parse(dataJson ?? "{}");
  const keys = Object.keys(data);
  const core = CORE.filter((k) => k in data);
  const own = keys.filter((k) => !CORE.includes(k));
  const { status } = useDocStatus(docId ?? "", docId !== undefined);
  const warnings = status?.warnings ?? [];
  const known = useVaultKnown(vaultId);
  // The fields offered with one click: Markbase's that aren't set, and
  // `service` once the vault's incidents have named one.
  const unset = [...CORE.filter((k) => !(k in data)), ...(known.services.length > 0 && !("service" in data) ? ["service"] : [])];

  // Closed until someone opens it: a document starts with its title, not with a form.
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newKey, setNewKey] = useState("");
  /** The field just added, whose input takes the caret. */
  const [fresh, setFresh] = useState<string | null>(null);

  const set = (key: string, value: JSONValue) => writeFrontmatter(editor, { ...data, [key]: value });
  const remove = (key: string) => {
    const next = { ...data };
    delete next[key];
    writeFrontmatter(editor, next);
  };
  const add = (key: string) => {
    setFresh(key);
    setOpen(true);
    set(key, CORE_DEFAULTS[key] ?? "");
  };
  const addKey = () => {
    const k = newKey.trim();
    if (k && !(k in data)) add(k);
    setNewKey("");
    setAdding(false);
  };

  if (keys.length === 0 && !editable) return null;
  const parts = summaryParts(data);
  const empty = keys.length === 0;
  const field = (key: string) => (
    <Field key={key} field={key} value={data[key]} editable={editable} autoFocus={key === fresh} warnings={warnings} known={known} onChange={(v) => set(key, v)} onRemove={() => remove(key)} />
  );
  const addMenu = (
    // Not modal: a modal menu pulls the caret back from the field it just added.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger className="-ml-1.5 flex h-7 items-center gap-2 rounded-md px-1.5 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:bg-muted data-[state=open]:bg-muted data-[state=open]:text-foreground">
        <Plus className="size-3.5" />
        Add property
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-72"
        onCloseAutoFocus={(e) => {
          // Back to this button only if nothing was added: a new field has the caret.
          if (document.activeElement !== document.body) e.preventDefault();
        }}
      >
        {unset.map((key) => (
          <DropdownMenuItem key={key} onSelect={() => add(key)} className="justify-between gap-4">
            {fieldLabel(key)}
            <span className="truncate text-xs text-muted-foreground">{FIELDS[key].hint}</span>
          </DropdownMenuItem>
        ))}
        {unset.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem
          onSelect={() => {
            setOpen(true);
            setAdding(true);
          }}
        >
          Your own…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  if (empty && !adding) {
    return (
      <div className="mb-4 pr-4 pl-6 text-[13px]" data-testid="properties-panel">
        {addMenu}
      </div>
    );
  }
  return (
    <div className="mr-4 mb-6 ml-6 overflow-hidden rounded-lg border text-[13px]" data-testid="properties-panel">
      <button
        type="button"
        onClick={() => {
          setFresh(null);
          setOpen(!open);
        }}
        aria-expanded={open}
        aria-label={open || empty ? "Properties" : [`Properties, ${keys.length}`, ...parts].join(", ")}
        className={cn("flex min-h-9 w-full items-center gap-2 px-3 text-left text-muted-foreground outline-none hover:text-foreground focus-visible:bg-muted", open && "border-b")}
      >
        <SlidersHorizontal className="size-3.5 shrink-0" />
        <span className="shrink-0 font-medium text-foreground">Properties</span>
        {!empty && <span className="-ml-0.5 shrink-0 tabular-nums">{keys.length}</span>}
        {!open && (
          // One line high: what does not fit wraps out of sight, whole.
          <span className="ml-2 flex h-5 min-w-0 flex-1 flex-wrap items-center gap-x-1.5 overflow-hidden leading-5">
            {parts.map((part, i) => (
              <span key={part} className="flex min-w-0 items-center gap-1.5">
                {i > 0 && <span aria-hidden>·</span>}
                {i === 0 && typeof data.status === "string" && STATUS_DOTS[data.status] && <span aria-hidden className={cn("size-2 shrink-0 rounded-full", STATUS_DOTS[data.status])} />}
                <span className={cn("max-w-44 truncate", status?.needs_review && part.startsWith("Review by ") && "text-amber-700 dark:text-amber-400")}>{part}</span>
              </span>
            ))}
          </span>
        )}
        {!open && warnings.length > 0 && <AlertTriangle aria-label="Needs attention" className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />}
        <ChevronDown className={cn("ml-auto size-3.5 shrink-0 opacity-60 transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div className="@container px-3 py-1.5">
          {[...core, ...own].map(field)}
          {editable &&
            (adding ? (
              <input
                autoFocus
                value={newKey}
                onChange={(e) => setNewKey(e.target.value)}
                onKeyDown={submitKeys({
                  onSubmit: addKey,
                  onEscape: () => {
                    setNewKey("");
                    setAdding(false);
                  },
                })}
                onBlur={addKey}
                placeholder="Property name"
                className="-ml-1.5 h-7 w-48 rounded-md bg-muted px-1.5 outline-none placeholder:text-muted-foreground"
              />
            ) : (
              addMenu
            ))}
          {editable && <ConnectHint vaultId={vaultId} data={data} />}
        </div>
      )}
    </div>
  );
}

/** A value looks like text until it is pointed at or typed in. */
const VALUE = "-ml-1.5 min-h-7 rounded-md bg-transparent px-1.5 leading-7 outline-none enabled:hover:bg-muted enabled:focus:bg-muted";
/** Shown when its row or chip is pointed at, and always where nothing can be. */
const ON_HOVER = "opacity-0 transition-opacity focus-visible:opacity-100 [@media(hover:none)]:opacity-100";

function Field({
  field,
  value,
  editable,
  autoFocus,
  warnings,
  known,
  onChange,
  onRemove,
}: {
  field: string;
  value: JSONValue;
  editable: boolean;
  autoFocus: boolean;
  warnings: FieldWarning[];
  known: VaultKnown;
  onChange: (value: JSONValue) => void;
  onRemove: () => void;
}) {
  const kind = fieldKind(field, value);
  const label = fieldLabel(field);
  const Icon = ICONS[field] ?? KIND_ICONS[kind];
  const own = warnings.filter((w) => w.field === field);
  return (
    <div
      className="group/row grid grid-cols-[8rem_minmax(0,1fr)_1.25rem] items-start gap-x-2 @max-[28rem]:gap-x-1.5 @max-[28rem]:grid-cols-[5.5rem_minmax(0,1fr)_1.25rem]"
      data-testid={`field-${field}`}
    >
      <span className="flex min-w-0 items-center gap-2 leading-7 text-muted-foreground" title={label === field ? undefined : `${field} in the file`}>
        <Icon className="size-3.5 shrink-0 opacity-70 @max-[28rem]:hidden" />
        <span className="truncate">{label}</span>
      </span>
      <div className="min-w-0">
        <Input field={field} kind={kind} value={value} editable={editable} autoFocus={autoFocus} known={known} onChange={onChange} />
        {own.map((w) => (
          <p key={w.message} className="flex items-start gap-1 pb-1 text-xs text-amber-700 dark:text-amber-400">
            <AlertTriangle className="mt-0.5 size-3 shrink-0" />
            {plainWarning(w.message)}
          </p>
        ))}
      </div>
      {editable && (
        <button
          type="button"
          onClick={onRemove}
          className={cn("flex h-7 items-center justify-center text-muted-foreground outline-none group-hover/row:opacity-100 hover:text-destructive", ON_HOVER)}
          aria-label={`Remove ${label}`}
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function Input({ field, kind, value, editable, autoFocus, known, onChange }: { field: string; kind: Kind; value: JSONValue; editable: boolean; autoFocus: boolean; known: VaultKnown; onChange: (value: JSONValue) => void }) {
  const text = value === null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  switch (kind) {
    case "select": {
      const options = OPTIONS[field];
      // Only Markbase's values can be chosen. A value the file holds that isn't
      // one of them (typed by hand, or by an agent) leaves the dropdown unset
      // until someone picks one; the file keeps it until then.
      const chosen = typeof value === "string" && options.includes(value) ? value : "";
      return <ChoiceSelect value={chosen} options={options} editable={editable} dot={field === "status" ? STATUS_DOTS[chosen] : undefined} label={choiceLabel} onChange={onChange} />;
    }
    case "service":
      return <ServiceSelect value={typeof value === "string" ? value : ""} known={known.services} editable={editable} onChange={onChange} />;
    case "paths":
    case "tags":
      return (
        <TagsField
          values={Array.isArray(value) ? value.map((v) => String(v)) : text ? [text] : []}
          editable={editable}
          autoFocus={autoFocus}
          mono={kind === "paths"}
          placeholder={kind === "paths" ? "Add a path" : "Add"}
          // Paths are offered only once the vault's GitHub connection names a repository: that is what they are paths in.
          suggestions={kind === "paths" && known.repository ? known.paths : []}
          onChange={onChange}
        />
      );
    case "date":
      return <DateInput value={text} editable={editable} autoFocus={autoFocus} onChange={onChange} />;
    case "checkbox":
      return (
        <div className="flex h-7 items-center">
          <input type="checkbox" className="doc-checkbox" disabled={!editable} checked={value === true} onChange={(e) => onChange(e.target.checked)} />
        </div>
      );
    case "number":
      return <TextInput value={text} editable={editable} autoFocus={autoFocus} type="number" onCommit={(v) => onChange(v === "" ? null : Number(v))} />;
    case "person": {
      // Shown without its `human:` or `team:`, which the file keeps when the name is changed.
      const name = ownerName(text);
      const scheme = text.slice(0, text.length - name.length);
      return <TextInput value={name} editable={editable} autoFocus={autoFocus} onCommit={(v) => onChange(v && ownerName(v) === v ? scheme + v : v)} />;
    }
    case "link": {
      // `[[Title]]` is read as its title, and stays a link when it is changed.
      const title = /^\[\[(.*)\]\]$/.exec(text)?.[1];
      return <TextInput value={title ?? text} editable={editable} autoFocus={autoFocus} onCommit={(v) => onChange(title !== undefined && v ? `[[${v}]]` : v)} />;
    }
    default:
      return <TextInput value={text} editable={editable} autoFocus={autoFocus} onCommit={onChange} />;
  }
}

/** A date reads "Jan 15, 2027"; the browser's own input takes its place while it is being changed. */
function DateInput({ value, editable, autoFocus, onChange }: { value: string; editable: boolean; autoFocus: boolean; onChange: (value: string) => void }) {
  return (
    <div className="relative w-fit">
      <input
        type="date"
        disabled={!editable}
        autoFocus={autoFocus}
        value={value.slice(0, 10)}
        onChange={(e) => onChange(e.target.value)}
        onClick={(e) => {
          // Not in every browser, and refused in an embedded page: typing still works.
          try {
            e.currentTarget.showPicker?.();
          } catch {}
        }}
        className={cn("peer w-36 text-transparent focus:text-foreground [&::-webkit-calendar-picker-indicator]:opacity-0", VALUE)}
      />
      <span className={cn("pointer-events-none absolute inset-y-0 left-0 leading-7 peer-focus:hidden", !value && "text-muted-foreground")}>{value ? shortDate(value, true) : "Pick a date"}</span>
    </div>
  );
}

/** A dropdown of fixed choices; unset, it reads "Pick one" until one is picked. */
function ChoiceSelect({
  value,
  options,
  editable,
  dot,
  label = (o) => o,
  onChange,
  children,
}: {
  value: string;
  options: readonly string[];
  editable: boolean;
  /** A color before the chosen value. */
  dot?: string;
  label?: (option: string) => string;
  onChange: (value: string) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="group/select relative -ml-1.5 flex w-fit max-w-full items-center">
      {dot && <span aria-hidden className={cn("pointer-events-none absolute left-1.5 size-2 rounded-full", dot)} />}
      <select
        disabled={!editable}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn("max-w-full appearance-none truncate disabled:opacity-100 [field-sizing:content]", VALUE, "ml-0 pr-6 @max-[28rem]:pr-1.5", dot && "pl-5", value === "" && "text-muted-foreground")}
      >
        {value === "" && (
          <option value="" disabled>
            Pick one
          </option>
        )}
        {options.map((o) => (
          <option key={o} value={o}>
            {label(o)}
          </option>
        ))}
        {children}
      </select>
      {editable && <ChevronDown aria-hidden className="pointer-events-none absolute @max-[28rem]:hidden right-1.5 size-3.5 text-muted-foreground opacity-0 group-focus-within/select:opacity-100 group-hover/row:opacity-100 [@media(hover:none)]:opacity-100" />}
    </div>
  );
}

/** The choice that turns the service dropdown into a text input. */
const ADD_SERVICE = "__add__";

/**
 * The service a document is about: the services the vault's incidents have
 * named, the value the file holds (even one the tools never sent), and Add…
 * to type a new one. Typing nothing leaves the field as it was.
 */
function ServiceSelect({ value, known, editable, onChange }: { value: string; known: readonly string[]; editable: boolean; onChange: (value: string) => void }) {
  const [adding, setAdding] = useState(false);
  const options = [...new Set([...known, ...(value ? [value] : [])])];
  if (adding) {
    return (
      <Draft
        value=""
        editable
        type="text"
        autoFocus
        placeholder="Service name"
        onCommit={(v) => {
          if (v.trim()) onChange(v.trim());
          setAdding(false);
        }}
        onEscape={() => setAdding(false)}
      />
    );
  }
  return (
    <ChoiceSelect value={value} options={options} editable={editable} onChange={(v) => (v === ADD_SERVICE ? setAdding(true) : onChange(v))}>
      {editable && <option value={ADD_SERVICE}>Add…</option>}
    </ChoiceSelect>
  );
}

/**
 * A text input that keeps what is typed until it is left, and takes a value
 * that changed elsewhere (an agent set the field) the moment it changes:
 * the key resets the draft.
 */
function TextInput({ value, editable, autoFocus, type = "text", onCommit }: { value: string; editable: boolean; autoFocus: boolean; type?: "text" | "number"; onCommit: (value: string) => void }) {
  return <Draft key={value} value={value} editable={editable} autoFocus={autoFocus} type={type} onCommit={onCommit} />;
}

function Draft({
  value,
  editable,
  type,
  autoFocus = false,
  placeholder = "Empty",
  onCommit,
  onEscape,
}: {
  value: string;
  editable: boolean;
  type: "text" | "number";
  autoFocus?: boolean;
  placeholder?: string;
  onCommit: (value: string) => void;
  onEscape?: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const commit = () => {
    if (draft !== value) onCommit(draft);
    else onEscape?.();
  };
  const shared = {
    disabled: !editable,
    autoFocus,
    value: draft,
    onBlur: commit,
    onKeyDown: submitKeys({ onSubmit: commit, onEscape }),
    placeholder,
    className: cn("block w-full resize-none placeholder:text-muted-foreground [field-sizing:content]", VALUE, "py-1 leading-5"),
  };
  if (type === "number") return <input type="number" {...shared} onChange={(e) => setDraft(e.target.value)} />;
  // A textarea, so a long value wraps rather than being cut off. It is still one line of the file.
  return <textarea rows={1} {...shared} onChange={(e) => setDraft(e.target.value.replace(/\n/g, " "))} />;
}

function TagsField({
  values,
  editable,
  autoFocus,
  mono,
  placeholder,
  suggestions = [],
  onChange,
}: {
  values: string[];
  editable: boolean;
  autoFocus: boolean;
  mono: boolean;
  placeholder: string;
  /** Offered as the input is typed in; the ones already chosen are left out. */
  suggestions?: readonly string[];
  onChange: (values: string[]) => void;
}) {
  const [input, setInput] = useState("");
  const listId = useId();
  const offered = suggestions.filter((s) => !values.includes(s));
  const commit = () => {
    const tag = input.trim();
    setInput("");
    if (tag) onChange([...values, tag]);
  };
  return (
    <div className="flex min-h-7 flex-wrap items-center gap-1 py-0.5">
      {values.map((tag, i) => (
        <span key={`${tag}-${i}`} className="group/tag relative inline-flex h-6 max-w-full items-center rounded-md bg-muted px-2 text-xs [@media(hover:none)]:pr-0.5">
          <span className={cn("truncate", mono && "font-mono text-[11px]")} title={tag}>
            {tag}
          </span>
          {editable && (
            <button
              type="button"
              onClick={() => onChange(values.filter((_, j) => j !== i))}
              aria-label={`Remove ${tag}`}
              className={cn("absolute inset-y-0 right-0 flex items-center rounded-r-md bg-muted px-1 text-muted-foreground outline-none group-hover/tag:opacity-100 hover:text-foreground [@media(hover:none)]:static", ON_HOVER)}
            >
              <X className="size-3" />
            </button>
          )}
        </span>
      ))}
      {editable && (
        <input
          value={input}
          autoFocus={autoFocus}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={submitKeys({ onSubmit: commit, onEscape: () => setInput("") })}
          onBlur={commit}
          aria-label={placeholder}
          placeholder={values.length > 0 ? "+" : placeholder}
          list={offered.length > 0 ? listId : undefined}
          className={cn("h-6 rounded-md bg-transparent px-1.5 text-xs outline-none placeholder:text-muted-foreground hover:bg-muted focus:w-36 focus:bg-muted", values.length > 0 ? "w-6" : "-ml-1.5 w-28")}
        />
      )}
      {editable && offered.length > 0 && (
        <datalist id={listId}>
          {offered.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
    </div>
  );
}
