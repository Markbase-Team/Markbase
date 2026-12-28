"use client";

import { useId, useState } from "react";
import { type Editor, useEditorState } from "@tiptap/react";
import { AlertTriangle, Calendar, ChevronDown, ChevronRight, CheckSquare, Hash, Link2, List, Plus, Type, UserRound, X } from "lucide-react";
import { AUDIENCES, CORE_FIELDS, DOC_STATUSES, timestampMs, type FieldWarning, type JSONValue, type VaultKnown } from "@markbase/shared/docs";
import { submitKeys } from "@markbase/ui/keys";
import { cn } from "@markbase/ui/utils";
import { useDocStatus } from "./use-doc-status";
import { useVaultKnown } from "./use-vault-known";
import { ConnectHint } from "./connect-hint";

// The Properties panel: the document's front matter, read from and written to
// the single `frontmatter` node at the top of the document.
//
// Two groups. First Markbase's own fields (doc types, layer 1), in a fixed
// order, each with the input its type calls for: `status` and `audience` are
// choices, so a dropdown of Markbase's values and nothing else; `covers` is
// path chips; `review_by` is a date. Then the team's own fields, typed by
// their values. A warning Markbase has about a field (a value of the wrong
// shape, a field that can't mean what it says) sits beside that field.
// Collapsed, the header sums the document up in a few chips. Trust and the
// Confirm button are the Timeline panel's.

type FM = Record<string, JSONValue>;

/** The core fields a person sets by hand, in the order they are shown. `verified` is never typed. */
const CORE: readonly string[] = ["type", "status", "owner", "audience", "covers", "review_by", "superseded_by"].filter((f) => (CORE_FIELDS as readonly string[]).includes(f));
/** What a core field holds when it is added with nothing typed yet. */
const CORE_DEFAULTS: Record<string, JSONValue> = { status: "stable", audience: "both", covers: [] };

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

const ICONS: Record<Kind, typeof Type> = {
  select: List,
  service: List,
  paths: Hash,
  tags: List,
  date: Calendar,
  checkbox: CheckSquare,
  number: Hash,
  person: UserRound,
  link: Link2,
  text: Type,
};

const OPTIONS: Record<string, readonly string[]> = { status: DOC_STATUSES, audience: AUDIENCES };

/** "Dec 15" for a date as written; a date-only value is a day, not midnight UTC. */
function shortDate(value: string): string {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const d = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** What the collapsed header says: the type, a status worth a word, the review date, the owner, and how many more. */
export function summaryChips(data: FM): string[] {
  const chips: string[] = [];
  if (typeof data.type === "string" && data.type) chips.push(data.type);
  if (data.status === "draft" || data.status === "deprecated") chips.push(String(data.status));
  if (typeof data.review_by === "string" && data.review_by) chips.push(`review ${shortDate(data.review_by)}`);
  if (typeof data.owner === "string" && data.owner) chips.push(data.owner.replace(/^(human|team):/, ""));
  const more = Object.keys(data).filter((k) => !CORE.includes(k)).length;
  if (more > 0) chips.push(`+${more}`);
  return chips;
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

  // Until someone opens or closes it, it is open when there is something to
  // show: a document with no properties starts with its text, not with a form.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? keys.length > 0;
  const bare = keys.length === 0 && !open;
  const [adding, setAdding] = useState(false);
  const [newKey, setNewKey] = useState("");

  const set = (key: string, value: JSONValue) => writeFrontmatter(editor, { ...data, [key]: value });
  const remove = (key: string) => {
    const next = { ...data };
    delete next[key];
    writeFrontmatter(editor, next);
  };
  const addKey = () => {
    const k = newKey.trim();
    if (k && !(k in data)) writeFrontmatter(editor, { ...data, [k]: CORE_DEFAULTS[k] ?? "" });
    setNewKey("");
    setAdding(false);
  };

  if (keys.length === 0 && !editable) return null;
  const chips = summaryChips(data);

  return (
    <div className="mb-5 pr-4 pl-6" data-testid="properties-panel">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setChosen(!open)} aria-expanded={open} className="-ml-5 flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground">
          {bare ? <Plus className="size-4" /> : open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          {bare ? "Add properties" : "Properties"}
        </button>
        {!open &&
          chips.map((chip) => (
            <span key={chip} className="rounded-full border px-2 py-0.5 text-xs">
              {chip}
            </span>
          ))}
      </div>

      {open && (
        <div className="mt-2 space-y-1.5 text-sm">
          {core.map((key) => (
            <Field key={key} field={key} value={data[key]} editable={editable} warnings={warnings} known={known} onChange={(v) => set(key, v)} onRemove={() => remove(key)} />
          ))}
          {editable && unset.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {unset.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => set(key, CORE_DEFAULTS[key] ?? "")}
                  className="rounded-full border border-dashed px-2 py-0.5 text-xs text-muted-foreground hover:border-solid hover:text-foreground"
                >
                  + {key}
                </button>
              ))}
            </div>
          )}

          {(own.length > 0 || editable) && (
            <div className={cn("space-y-1.5", core.length + unset.length > 0 && "mt-3 border-t pt-2.5")}>
              {own.length > 0 && <div className="text-[11px] font-medium text-muted-foreground">Yours</div>}
              {own.map((key) => (
                <Field key={key} field={key} value={data[key]} editable={editable} warnings={warnings} known={known} onChange={(v) => set(key, v)} onRemove={() => remove(key)} />
              ))}
              {editable &&
                (adding ? (
                  <input
                    autoFocus
                    value={newKey}
                    onChange={(e) => setNewKey(e.target.value)}
                    onKeyDown={submitKeys({ onSubmit: addKey, onEscape: () => setAdding(false) })}
                    onBlur={addKey}
                    placeholder="Property name"
                    className="bg-transparent text-muted-foreground outline-none"
                  />
                ) : (
                  <button type="button" onClick={() => setAdding(true)} className="flex items-center gap-1 text-muted-foreground hover:text-foreground">
                    <Plus className="size-3.5" />
                    Add
                  </button>
                ))}
            </div>
          )}
          {editable && <ConnectHint vaultId={vaultId} data={data} />}
        </div>
      )}
    </div>
  );
}

function Field({
  field,
  value,
  editable,
  warnings,
  known,
  onChange,
  onRemove,
}: {
  field: string;
  value: JSONValue;
  editable: boolean;
  warnings: FieldWarning[];
  known: VaultKnown;
  onChange: (value: JSONValue) => void;
  onRemove: () => void;
}) {
  const kind = fieldKind(field, value);
  const Icon = ICONS[kind];
  const own = warnings.filter((w) => w.field === field);
  return (
    <div className="group" data-testid={`field-${field}`}>
      <div className="flex items-start gap-3">
        <Icon className="mt-1 size-3.5 shrink-0 text-muted-foreground" />
        <span className="mt-0.5 w-32 shrink-0 truncate text-muted-foreground">{field}</span>
        <div className="min-w-0 flex-1">
          <Input field={field} kind={kind} value={value} editable={editable} known={known} onChange={onChange} />
        </div>
        {editable && (
          <button
            type="button"
            onClick={onRemove}
            className="text-muted-foreground opacity-0 transition group-hover:opacity-100 hover:text-destructive"
            aria-label={`Remove ${field}`}
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
      {own.map((w) => (
        <div key={w.message} className="ml-[6.5rem] mt-0.5 flex items-start gap-1 text-xs text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 size-3 shrink-0" />
          {w.message}
        </div>
      ))}
    </div>
  );
}

function Input({ field, kind, value, editable, known, onChange }: { field: string; kind: Kind; value: JSONValue; editable: boolean; known: VaultKnown; onChange: (value: JSONValue) => void }) {
  const text = value === null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  switch (kind) {
    case "select": {
      const options = OPTIONS[field];
      // Only Markbase's values can be chosen. A value the file holds that isn't
      // one of them (typed by hand, or by an agent) leaves the dropdown unset
      // until someone picks one; the file keeps it until then.
      const chosen = typeof value === "string" && options.includes(value) ? value : "";
      return <ChoiceSelect value={chosen} options={options} editable={editable} onChange={onChange} />;
    }
    case "service":
      return <ServiceSelect value={typeof value === "string" ? value : ""} known={known.services} editable={editable} onChange={onChange} />;
    case "paths":
    case "tags":
      return (
        <TagsField
          values={Array.isArray(value) ? value.map((v) => String(v)) : text ? [text] : []}
          editable={editable}
          mono={kind === "paths"}
          placeholder={kind === "paths" ? "Add a path" : "Add"}
          // Paths are offered only once the vault's GitHub connection names a repository: that is what they are paths in.
          suggestions={kind === "paths" && known.repository ? known.paths : []}
          onChange={onChange}
        />
      );
    case "date":
      return <input type="date" disabled={!editable} value={text.slice(0, 10)} onChange={(e) => onChange(e.target.value)} className="bg-transparent outline-none" />;
    case "checkbox":
      return <input type="checkbox" disabled={!editable} checked={value === true} onChange={(e) => onChange(e.target.checked)} />;
    case "number":
      return <TextInput value={text} editable={editable} type="number" onCommit={(v) => onChange(v === "" ? null : Number(v))} />;
    default:
      return <TextInput value={text} editable={editable} onCommit={onChange} />;
  }
}

/** A dropdown of fixed choices; unset, it reads "Pick one" until one is picked. */
function ChoiceSelect({ value, options, editable, onChange, children }: { value: string; options: readonly string[]; editable: boolean; onChange: (value: string) => void; children?: React.ReactNode }) {
  return (
    <select disabled={!editable} value={value} onChange={(e) => onChange(e.target.value)} className="w-32 bg-transparent outline-none">
      {value === "" && (
        <option value="" disabled>
          Pick one
        </option>
      )}
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
      {children}
    </select>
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
function TextInput({ value, editable, type = "text", onCommit }: { value: string; editable: boolean; type?: "text" | "number"; onCommit: (value: string) => void }) {
  return <Draft key={value} value={value} editable={editable} type={type} onCommit={onCommit} />;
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
  return (
    <input
      type={type}
      disabled={!editable}
      autoFocus={autoFocus}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={submitKeys({ onSubmit: commit, onEscape })}
      placeholder={placeholder}
      className="w-full bg-transparent outline-none placeholder:text-muted-foreground"
    />
  );
}

function TagsField({
  values,
  editable,
  mono,
  placeholder,
  suggestions = [],
  onChange,
}: {
  values: string[];
  editable: boolean;
  mono: boolean;
  placeholder: string;
  /** Offered as the input is typed in; the ones already chosen are left out. */
  suggestions?: readonly string[];
  onChange: (values: string[]) => void;
}) {
  const [input, setInput] = useState("");
  const listId = useId();
  const offered = suggestions.filter((s) => !values.includes(s));
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {values.map((tag, i) => (
        <span key={`${tag}-${i}`} className={cn("inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs", mono ? "font-mono" : "text-blue-600 dark:text-blue-400")}>
          {mono ? tag : `#${tag}`}
          {editable && (
            <button type="button" onClick={() => onChange(values.filter((_, j) => j !== i))} aria-label={`Remove ${tag}`}>
              <X className="size-3" />
            </button>
          )}
        </span>
      ))}
      {editable && (
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={submitKeys({
            onSubmit: () => {
              if (!input.trim()) return;
              onChange([...values, input.trim()]);
              setInput("");
            },
          })}
          placeholder={placeholder}
          list={offered.length > 0 ? listId : undefined}
          className="w-24 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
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
