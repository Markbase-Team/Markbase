"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Check, ChevronDown, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@markbase/shared/api-client";
import { ACCESS_WORDS } from "@markbase/shared/account-keys";
import { inKnowledge, KNOWLEDGE, VAULT_ACCESS, type VaultAccess, type VaultKind } from "@markbase/shared/docs";
import { Avatar } from "@markbase/ui/avatar";
import { Button } from "@markbase/ui/button";
import { copyText } from "@markbase/ui/clipboard";
import { CopyButton } from "@markbase/ui/copy-button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@markbase/ui/dropdown-menu";
import { Input } from "@markbase/ui/input";
import { cn } from "@markbase/ui/utils";
import { documentPath } from "@markbase/shared/document-url";
import { fetchDocList } from "./doc-list-fetch";
import type { VaultMeta } from "./new-vault-modal";

// Who is in a vault: invite someone, take someone out, leave. The first
// invite makes a person's vault a team's, which changes who can read their
// files, so it stops to say so and asks which files to share before anything
// goes out (FirstInvite).

interface People {
  kind: VaultKind;
  role: "owner" | "member";
  me: string;
  people: { id: string; name: string; email: string | null; role: "owner" | "member"; capability: "owner" | VaultAccess }[];
  invites: { id: string; email: string; expires_at: string; url: string; capability: VaultAccess }[];
}

/** What a waiting invite is for, at the right of its row. */
const INVITED: Record<VaultAccess, string> = { editor: "Invited to edit", commenter: "Invited to comment", viewer: "Invited to view" };

type Doc = { id: string; title: string; path: string | null };

/** Send, and say what the server said when it refused. */
async function send(path: string, method: "POST" | "PATCH" | "DELETE", body?: object): Promise<Response> {
  const res = await api.request(path, { method, ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  if (res.ok) return res;
  const { error } = (await res.json().catch(() => ({}))) as { error?: string };
  throw new Error(error ?? "That didn't work. Try again.");
}

export function VaultPeopleDialog({
  vault,
  onClose,
  onChanged,
  onLeft,
}: {
  vault: VaultMeta;
  onClose: () => void;
  /** The vault became a team's or a person's, or its files moved. */
  onChanged: () => void;
  /** The person left this vault. */
  onLeft: () => void;
}) {
  const url = `/api/v1/vaults/${encodeURIComponent(vault.id)}`;
  const [people, setPeople] = useState<People | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  /** What the next invite lets a person do with what the vault shares. */
  const [access, setAccess] = useState<VaultAccess>("editor");
  /** The address of a first invite, while its owner is asked what to share. */
  const [first, setFirst] = useState<string | null>(null);

  /** Taking someone out or leaving, while they are asked whether they mean it. */
  const [asking, setAsking] = useState<{ title: string; text: string; yes: string; go: () => void } | null>(null);
  /** After someone was taken out: the files they had opened to people outside the vault, which still are. */
  const [open, setOpen] = useState<{ name: string; docs: { id: string; title: string }[] } | null>(null);

  const load = useCallback(async () => {
    try {
      setPeople(await api.json<People>(`${url}/people`, { cache: "no-store" }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load who is in this vault.");
    }
  }, [url]);
  useEffect(() => void load(), [load]);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const invite = (to: string, share?: Doc[]) =>
    run(async () => {
      const res = await send(`${url}/invites`, "POST", { email: to, capability: access, ...(share && { share: share.map(({ id, path }) => ({ id, path })) }) });
      const { invite, emailed } = (await res.json()) as { invite: { url: string }; emailed: boolean };
      if (emailed) toast.success(`Invite emailed to ${to}`);
      else {
        const copied = await copyText(invite.url, { failed: null });
        toast.success(copied ? "Invite link copied. Send it to them." : "Invite made. Copy the link below and send it to them.");
      }
      setEmail("");
      setFirst(null);
      if (share) onChanged();
      await load();
    });

  function submit(e: FormEvent) {
    e.preventDefault();
    const to = email.trim();
    if (!to || busy) return;
    if (people?.kind === "personal") {
      setError(null);
      setFirst(to);
    } else void invite(to);
  }

  const remove = (id: string, name: string) =>
    setAsking({
      title: `Remove ${name}?`,
      text: `What they shared in ${KNOWLEDGE} stays, as yours. Their private files go with them.`,
      yes: "Remove",
      go: () =>
        void run(async () => {
          const res = await send(`${url}/people/${id}`, "DELETE");
          const { still_shared: docs = [] } = (await res.json()) as { still_shared?: { id: string; title: string }[] };
          setOpen(docs.length > 0 ? { name, docs } : null);
          setAsking(null);
          onChanged();
          await load();
        }),
    });
  const leave = (me: string) =>
    setAsking({
      title: `Leave ${vault.name}?`,
      text: `What you shared in ${KNOWLEDGE} stays. Your private files move to a vault of your own.`,
      yes: "Leave",
      go: () =>
        void run(async () => {
          await send(`${url}/people/${me}`, "DELETE");
          onLeft();
          onClose();
        }),
    });
  const allow = (id: string, capability: VaultAccess) =>
    void run(async () => {
      await send(`${url}/people/${id}`, "PATCH", { capability });
      await load();
    });
  const takeBack = (id: string) =>
    void run(async () => {
      await send(`${url}/invites/${id}`, "DELETE");
      await load();
    });

  const owner = people?.role === "owner";
  const alone = people !== null && people.people.length === 1;

  if (first !== null || asking) {
    const back = () => (setError(null), setFirst(null), setAsking(null));
    return (
      <Dialog open onOpenChange={(open) => !open && !busy && back()}>
        <DialogContent className="p-5 sm:max-w-sm">
          {asking ? (
            <Ask title={asking.title} text={asking.text} yes={asking.yes} busy={busy} error={error} destructive onYes={asking.go} onNo={back} />
          ) : (
            first !== null && <FirstInvite vault={vault} email={first} busy={busy} error={error} onBack={back} onShare={(docs) => void invite(first, docs)} />
          )}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader className="border-b-0 pb-0">
          <DialogTitle>People in {vault.name}</DialogTitle>
          <DialogDescription className="sr-only">Who can open this vault, and inviting someone to it.</DialogDescription>
        </DialogHeader>
        {owner && (
          <form onSubmit={submit} className="flex gap-2">
            <Input type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email address" aria-label="Email address to invite" />
            <RowMenu label="What they can do" text={ACCESS_WORDS[access]} disabled={busy}>
              <AccessItems value={access} onChoose={setAccess} />
            </RowMenu>
            <Button type="submit" variant="accent" className="px-3.5" disabled={busy || !email.trim()}>
              {busy && <Loader2 className="animate-spin" />}
              Invite
            </Button>
          </form>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!people && !error && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading" />}
        {people && (
          <ul className="-mx-2" data-testid="vault-people">
            {people.people.map((p) => (
              <Row key={p.id} name={p.name} you={p.id === people.me} under={p.email}>
                {owner && p.role === "member" ? (
                  <RowMenu label={`What ${p.name} can do`} text={ACCESS_WORDS[p.capability]} disabled={busy}>
                    <AccessItems value={p.capability} onChoose={(to) => allow(p.id, to)} />
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => remove(p.id, p.name)}>Remove</DropdownMenuItem>
                  </RowMenu>
                ) : p.role === "member" && p.id === people.me ? (
                  <RowMenu label="Your place in this vault" text={ACCESS_WORDS[p.capability]} disabled={busy}>
                    <DropdownMenuItem variant="destructive" onSelect={() => leave(p.id)}>Leave vault</DropdownMenuItem>
                  </RowMenu>
                ) : (
                  <span className="px-2 text-sm text-muted-foreground">{p.role === "owner" ? "Owner" : ACCESS_WORDS[p.capability]}</span>
                )}
              </Row>
            ))}
            {people.invites.map((i) => {
              // One that has run out lets nobody in: inviting them again makes a new link.
              const expired = new Date(i.expires_at) < new Date();
              return (
                <Row key={i.id} name={i.email} under={expired ? null : i.url}>
                  {!expired && <CopyButton text={i.url} label={`Copy the invite link for ${i.email}`} iconOnly />}
                  <RowMenu label={`Invite for ${i.email}`} text={expired ? "Expired" : INVITED[i.capability]} disabled={busy}>
                    <DropdownMenuItem variant="destructive" onSelect={() => takeBack(i.id)}>Cancel invite</DropdownMenuItem>
                  </RowMenu>
                </Row>
              );
            })}
          </ul>
        )}
        {open && (
          <div role="status" className="rounded-lg bg-muted/60 px-3 py-2.5" data-testid="still-shared">
            <p className="text-xs text-muted-foreground">{open.name} shared these outside the vault. They still are.</p>
            <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto">
              {open.docs.map((d) => (
                <li key={d.id}>
                  <a className="flex items-center gap-2 hover:underline" href={documentPath(d.id)} target="_blank" rel="noreferrer">
                    <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">{d.title || "Untitled"}</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
        {owner && alone && people.kind === "team" && people.invites.length === 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="-mx-0.5 self-start text-muted-foreground"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await send(`${url}/personal`, "POST");
                onChanged();
                await load();
              })
            }
          >
            Make it a personal vault again
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** One person or one invite: who, and at the right what they are here. */
function Row({ name, you, under, children }: { name: string; you?: boolean; under?: string | null; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
      <Avatar name={name} />
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate font-medium">
          {name}
          {you && <span className="font-normal text-muted-foreground"> (you)</span>}
        </p>
        {under && under !== name && <p className="mt-0.5 truncate text-xs text-muted-foreground">{under}</p>}
      </div>
      {children}
    </li>
  );
}

/** The access a person can have, the one they have marked. */
function AccessItems({ value, onChoose }: { value: "owner" | VaultAccess; onChoose: (access: VaultAccess) => void }) {
  return VAULT_ACCESS.map((access) => (
    <DropdownMenuItem key={access} onSelect={() => access !== value && onChoose(access)}>
      {ACCESS_WORDS[access]}
      {access === value && <Check className="ml-auto size-4" />}
    </DropdownMenuItem>
  ));
}

function RowMenu({ label, text, disabled, children }: { label: string; text: string; disabled: boolean; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="px-2 text-sm font-normal text-muted-foreground" disabled={disabled} aria-label={label}>
          {text}
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A question in the middle of the window: a title, a line, and the two answers under each other. */
function Ask({ title, text, yes, busy, error, disabled, destructive, onYes, onNo, children }: { title: string; text: string; yes: string; busy: boolean; error: string | null; disabled?: boolean; destructive?: boolean; onYes: () => void; onNo: () => void; children?: ReactNode }) {
  return (
    <>
      <div className="space-y-1.5 text-center">
        <DialogTitle className="leading-snug font-semibold text-balance">{title}</DialogTitle>
        <DialogDescription className="text-balance">{text}</DialogDescription>
      </div>
      {children}
      {error && <p role="alert" className="text-center text-sm text-destructive">{error}</p>}
      <div className="flex flex-col gap-1.5">
        <Button variant={destructive ? "destructive" : "accent"} size="lg" disabled={busy || disabled} onClick={onYes}>
          {busy && <Loader2 className="animate-spin" />}
          {yes}
        </Button>
        <Button variant="ghost" size="lg" className="font-normal text-muted-foreground" disabled={busy} onClick={onNo}>
          Cancel
        </Button>
      </div>
    </>
  );
}

const nameOf = (d: Doc) => d.path?.replace(/\.md$/i, "") ?? (d.title || "Untitled");

/** What the first invite changes, and which files it shares. Nothing has happened until the button is pressed. */
function FirstInvite({ vault, email, busy, error, onBack, onShare }: { vault: VaultMeta; email: string; busy: boolean; error: string | null; onBack: () => void; onShare: (docs: Doc[]) => void }) {
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [failed, setFailed] = useState(false);
  // Neither to begin with: which files another person reads is not a default.
  const [choice, setChoice] = useState<"all" | "some" | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let live = true;
    fetchDocList<{ docs?: Doc[] }>(`/api/v1/docs?vault=${encodeURIComponent(vault.id)}`)
      .then((list) => live && setDocs((list.docs ?? []).filter((d) => inKnowledge(d.path, "personal")).sort((a, b) => nameOf(a).localeCompare(nameOf(b)))))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [vault.id]);

  const toggle = (id: string) =>
    setPicked((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const share = choice === "all" ? (docs ?? []) : (docs ?? []).filter((d) => picked.has(d.id));
  const files = (n: number) => `${n.toLocaleString()} ${n === 1 ? "file" : "files"}`;

  return (
    <Ask
      title={`Make ${vault.name} a team vault?`}
      text={`${email} sees only what you share. New files start private until you move them to ${KNOWLEDGE}.`}
      yes={choice === null ? "Share and invite" : `Share ${files(share.length)} and invite`}
      busy={busy}
      error={failed ? "Couldn't load your files. Close this and try again." : error}
      disabled={docs === null || choice === null}
      onYes={() => onShare(share)}
      onNo={onBack}
    >
      <fieldset className="overflow-hidden rounded-lg border" disabled={busy || docs === null}>
        <legend className="sr-only">What to share</legend>
        <Option type="radio" checked={choice === "all"} onChange={() => setChoice("all")} note={docs && files(docs.length)}>
          Everything in {KNOWLEDGE}
        </Option>
        <Option type="radio" checked={choice === "some"} onChange={() => setChoice("some")} className="border-t">
          Only files I pick
        </Option>
        {choice === "some" && docs && (
          <ul className="max-h-52 overflow-y-auto border-t bg-muted/40 py-1" data-testid="share-files">
            {docs.map((d) => (
              <li key={d.id}>
                <Option type="checkbox" checked={picked.has(d.id)} onChange={() => toggle(d.id)} className="py-1.5">
                  {nameOf(d)}
                </Option>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
    </Ask>
  );
}

/** A row to choose: the whole of it is the control, and its mark is drawn here. */
function Option({ type, checked, onChange, note, className, children }: { type: "radio" | "checkbox"; checked: boolean; onChange: () => void; note?: string | null; className?: string; children: ReactNode }) {
  return (
    <label className={cn("relative flex items-center gap-2.5 px-3 py-2.5 hover:bg-muted/60 has-focus-visible:bg-muted", className)}>
      <input type={type} name={type === "radio" ? "share" : undefined} className="absolute inset-0 cursor-pointer opacity-0" checked={checked} onChange={onChange} />
      <span className={cn("flex size-4 shrink-0 items-center justify-center border", type === "radio" ? "rounded-full" : "rounded", checked ? "border-foreground bg-foreground text-background" : "border-foreground/25 bg-background")}>
        {checked && (type === "radio" ? <span className="size-1.5 rounded-full bg-current" /> : <Check className="size-3" strokeWidth={3} />)}
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </label>
  );
}
