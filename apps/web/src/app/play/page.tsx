import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { emptyDocJson } from "@markbase/shared/docs";
import { createLink, getDocument, grantMember, listLinks, turfWarDoc } from "@markbase/docs/server";
import { TurfWar } from "@markbase/docs/ui/turf-war";
import { getCurrentUser } from "@/lib/supabase/server";
import { instanceUrl } from "@/lib/instance-url";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  path: "/play",
  title: "Infinite Turf War | Markbase",
  description: "Five teams, one live page, no start time. Take a square, leave a line, come back and see what survived.",
});

export const dynamic = "force-dynamic";

/** The view-only link that people who have not signed in watch through. */
async function watchToken(docId: string, ownerId: string): Promise<string> {
  const links = await listLinks(docId);
  const open = links.find((l) => l.mode === "guest" && l.capability === "viewer");
  return (open ?? (await createLink({ docId, mode: "guest", capability: "viewer", createdBy: ownerId }))).token;
}

// Infinite Turf War (@markbase/shared/docs/turf-war): the game's page, for anyone. The
// address does not change, so it is the one to put in an email.
export default async function PlayPage() {
  const docId = turfWarDoc();
  const [doc, user] = await Promise.all([docId ? getDocument(docId) : null, getCurrentUser()]);
  if (!doc) notFound();
  // Someone signed in reads it as themselves, which is what makes it live for
  // them, and what lets their agent read it.
  if (user && user.id !== doc.owner_id) await grantMember({ docId: doc.id, userId: user.id, capability: "viewer" });

  return (
    <div className="flex h-svh flex-col">
      <header className="flex h-12 shrink-0 items-center justify-between border-b px-4">
        <Link href="/" className="flex items-center gap-2 text-sm font-semibold">
          <Image src="/markbase-logo.png" alt="" width={22} height={22} className="size-5 object-contain" />
          Markbase
        </Link>
        <Link href={user ? "/dashboard/documents" : "/signup?next=/play"} className="text-sm text-muted-foreground hover:text-foreground">
          {user ? "Your documents" : "Create an account"}
        </Link>
      </header>
      <div className="min-h-0 flex-1">
        <TurfWar
          tabDoc={{ id: doc.id, title: doc.title, doc_json: emptyDocJson(), version: doc.version, seedMarkdown: doc.content }}
          shareToken={user ? undefined : await watchToken(doc.id, doc.owner_id)}
          signInUrl="/login?next=/play"
          site={await instanceUrl()}
        />
      </div>
    </div>
  );
}
