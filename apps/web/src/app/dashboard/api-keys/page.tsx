import { instanceUrl } from "@/lib/instance-url";
import { ApiKeysClient } from "./api-keys-client";

export default async function ApiKeysPage() {
  // This instance's own address: its hosted MCP for the connect buttons.
  return <ApiKeysClient instance={await instanceUrl()} />;
}
