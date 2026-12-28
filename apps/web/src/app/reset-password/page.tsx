import { redirect } from "next/navigation";
import { ResetPasswordForm } from "@/components/reset-password-form";
import { getCurrentUser } from "@/lib/supabase/server";

// Where the reset email's link ends, signed in by /auth/callback. Without a
// session there is no account to set a password on, so it starts over.
export default async function ResetPasswordPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/forgot-password");
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <ResetPasswordForm email={user.email ?? ""} />
    </main>
  );
}
