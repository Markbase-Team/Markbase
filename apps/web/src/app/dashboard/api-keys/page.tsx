import { instanceUrl } from "@/lib/instance-url";
import { markdreamConfigured } from "@markbase/docs/server";
import { ApiKeysClient } from "./api-keys-client";

export default async function ApiKeysPage() {
  // This instance's own address: its hosted MCP for the connect buttons, its API for the guide.
  return <ApiKeysClient instance={await instanceUrl()} dream={markdreamConfigured()} />;
}
