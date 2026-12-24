import { headers } from "next/headers";
import { instanceUrlOf } from "@markbase/server/instance-url";

/**
 * This instance's own address: what the join page tells the app to join, and
 * what Settings shows an admin to share. For a page or a route of this app;
 * code that holds the request asks `instanceUrlOf` itself.
 */
export async function instanceUrl(): Promise<string> {
  return instanceUrlOf(await headers());
}
