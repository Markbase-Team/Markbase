import { instanceUrl } from "@/lib/instance-url";
import { getCurrentUser } from "@/lib/supabase/server";
import { dreamsOnFor } from "@markbase/docs/server";
import { ApiKeysClient } from "./api-keys-client";

export default async function ApiKeysPage() {
  // This instance's own address: its hosted MCP for the connect buttons, its API for the guide.
  const user = await getCurrentUser();
  return <ApiKeysClient instance={await instanceUrl()} dream={user !== null && (await dreamsOnFor(user.id))} />;
}
