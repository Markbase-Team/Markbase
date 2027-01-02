import { Loader2 } from "lucide-react";

/** In the place of a file's pages until they are here. */
export function FileOpening() {
  return (
    <div className="absolute inset-0 grid place-items-center bg-muted-foreground/20">
      <Loader2 aria-label="Opening the file" className="size-5 animate-spin text-muted-foreground" />
    </div>
  );
}

export function FileBroken() {
  return <p className="absolute inset-0 bg-muted-foreground/20 px-4 py-16 text-center text-sm text-muted-foreground">This file could not be opened. Check your connection, then open it again.</p>;
}
