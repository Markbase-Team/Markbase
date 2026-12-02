import { notFound } from "next/navigation";
import { ConnectionsPage } from "@markbase/docs/ui";
import { flagOn } from "@markbase/server/flags";
import { getCurrentUser } from "@/lib/supabase/server";

export const metadata = { title: "Connections" };

// The Connections page (see ConnectionsPage). Behind the `connections` flag:
// for someone it is off for, the page is not there.
export default async function Page() {
  const user = await getCurrentUser();
  if (!user || !(await flagOn("connections", user.id))) notFound();
  return <ConnectionsPage />;
}
