// Tabs that show something other than a document.
//
// A workspace tab shows one thing at a time and keeps its own history; most of
// those things are documents. A few are the vault's own views, and they ride
// in the same history under a reserved id, so they open in the tab you are in,
// sit in the tab strip, survive a reload and step Back like a document does.
// The ids cannot collide with a document's, which is always a UUID.

/** The agents connected to the account. */
export const CONNECTIONS_TAB = "connections";

/** The vault's webhooks: its GitHub and Grafana OnCall. */
export const WEBHOOKS_TAB = "webhooks";

/** The account's API keys and what its dreams cost, for people who write their own programs. */
export const DEVELOPER_TAB = "developer";

/** What each agent may reach on this Mac. */
export const PERMISSIONS_TAB = "permissions";

const TITLES: Record<string, string> = {
  [CONNECTIONS_TAB]: "Connections",
  [WEBHOOKS_TAB]: "Webhooks",
  [DEVELOPER_TAB]: "Developer",
  [PERMISSIONS_TAB]: "Permissions",
};

/** Whether a tab id names one of these views rather than a document. */
export function isSpecialTab(id: string | null | undefined): id is string {
  return !!id && id in TITLES;
}

/** The tab strip's title for a special tab; empty for a document. */
export function specialTitle(id: string): string {
  return TITLES[id] ?? "";
}
