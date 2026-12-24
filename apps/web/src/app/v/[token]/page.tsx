import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { documentPath, vaultInvitePath } from "@markbase/shared/document-url";
import { acceptVaultInvite, ownerDisplayName, readVaultInvite } from "@markbase/docs/server";
import { AuthForm } from "@/components/auth-form";
import { authProviders } from "@/lib/supabase/auth-providers";
import { getCurrentUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

// Open an invite to a team's vault. It is for one email address, so the link
// alone lets nobody in: signed in as anyone else, it says whose it is.
export default async function VaultInvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const user = await getCurrentUser();
  const joined = user && (await acceptVaultInvite(token, user.id));
  if (joined) redirect(documentPath(null, joined));

  const invite = await readVaultInvite(token);
  if (!invite) notFound();
  if (!user) {
    const [inviter, providers] = await Promise.all([ownerDisplayName(invite.invitedBy), authProviders()]);
    return (
      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <AuthForm
          mode="login"
          next={vaultInvitePath(token)}
          googleEnabled={providers.google}
          title={`${inviter} invited you to a vault`}
          subtitle={
            <>
              Sign in with the email address the invite was made for to open{" "}
              <span className="rounded-md bg-primary px-2 py-0.5 text-primary-foreground">{invite.vault.name}</span>
            </>
          }
        />
      </main>
    );
  }

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <div className="max-w-md space-y-3 text-center">
        <h1 className="text-xl font-semibold">This invite is for another address</h1>
        <p className="text-sm text-muted-foreground">
          You are signed in as {user.email}. Sign in with the address you were invited at, or ask for an invite to this one.
        </p>
        <Link href={documentPath(null)} className="text-sm underline">
          Go to your documents
        </Link>
      </div>
    </main>
  );
}
