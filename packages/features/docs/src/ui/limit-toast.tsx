import { toast } from "sonner";
import { LimitText } from "./limit-text";

// What the free limits (@markbase/shared/limits) say to a person who adds
// something: the server's own sentences, shown long enough to read.

const LONG_ENOUGH_MS = 12_000;

/** Something was not added: the server's reason. */
export function toastRefusal(reason: string): void {
  toast.error(<LimitText>{reason}</LimitText>, { duration: LONG_ENOUGH_MS });
}

const told = new Set<string>();

/** It was added, and an account is nearly full (`about` says of what). Said once until the page is loaded again. */
export function toastNotice(about: "documents" | "storage", notice: string | undefined): void {
  if (!notice || told.has(about)) return;
  told.add(about);
  toast(<LimitText>{notice}</LimitText>, { duration: LONG_ENOUGH_MS });
}
