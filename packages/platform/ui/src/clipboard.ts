import { toast } from "sonner";

/**
 * Put `text` on the clipboard: true when it got there. The one place the app
 * touches the clipboard; a button that copies a shown value is CopyButton,
 * which calls this.
 *
 * A refusal (no permission, an insecure page, a clipboard the browser does
 * not offer) is said in a toast unless `failed` is null, for a caller that
 * says it its own way. `copied` is a toast for a copy nobody can see happen.
 */
export async function copyText(text: string, say: { copied?: string; failed?: string | null } = {}): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    if (say.failed !== null) toast.error(say.failed ?? "Couldn't copy");
    return false;
  }
  if (say.copied) toast.success(say.copied);
  return true;
}
