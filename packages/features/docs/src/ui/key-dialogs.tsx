"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ACCESS_WORDS, type AccountKey } from "@markbase/shared/account-keys";
import { isKeyCapability, type KeyCapability } from "@markbase/shared/auth";
import { Button } from "@markbase/ui/button";
import { CopyField } from "@markbase/ui/copy-field";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@markbase/ui/dialog";
import { Input } from "@markbase/ui/input";
import { Label } from "@markbase/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@markbase/ui/select";
import { createKey, removeKey } from "./account-keys";

/** Name a key and say what it may do; then the key, to copy, once. */
export function CreateKeyDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [access, setAccess] = useState<KeyCapability>("owner");
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      setToken(await createKey(name.trim(), access));
    } catch {
      toast.error("Couldn't create the key. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent data-testid="create-key">
        {token ? (
          <>
            <DialogHeader className="border-b-0 pb-0">
              <DialogTitle>Copy your key</DialogTitle>
              <DialogDescription>You won&apos;t see it again after you close this.</DialogDescription>
            </DialogHeader>
            <CopyField value={token} copyLabel="Copy key" testId="new-key" />
            <DialogFooter>
              <Button type="button" onClick={onClose}>
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={create} className="contents">
            <DialogHeader className="border-b-0 pb-0">
              <DialogTitle>Create an API key</DialogTitle>
              <DialogDescription>Name it after the program that will use it.</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="key-name">Name</Label>
                <Input id="key-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Nightly import" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="key-access">Access to your documents</Label>
                <Select value={access} onValueChange={(v) => isKeyCapability(v) && setAccess(v)}>
                  <SelectTrigger id="key-access" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(ACCESS_WORDS).map(([value, words]) => (
                      <SelectItem key={value} value={value}>
                        {words}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" variant="accent" disabled={busy || !name.trim()}>
                Create key
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Asks first, since whatever uses the key stops working at once. */
export function RemoveKeyDialog({ apiKey, onClose }: { apiKey: AccountKey; onClose: () => void }) {
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    try {
      await removeKey(apiKey.id);
      toast.success(`${apiKey.name} removed.`);
      onClose();
    } catch {
      toast.error(`Couldn't remove ${apiKey.name}. Try again.`);
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent data-testid="remove-key">
        <DialogHeader className="border-b-0 pb-0">
          <DialogTitle>Remove {apiKey.name}?</DialogTitle>
          <DialogDescription>Anything that uses this key loses access right away. You can&apos;t undo this.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" onClick={() => void remove()} disabled={busy}>
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
