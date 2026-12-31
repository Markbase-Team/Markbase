import { REPO_URL } from "./downloads";

// Where people talk about Markbase and follow it: shown after a download
// (/download), under the hosted sign-in and sign-up forms, in the footer, and at the end of our emails.

export type CommunityId = "discord" | "github" | "x" | "reddit";

export interface CommunityLink {
  id: CommunityId;
  name: string;
  /** What a person finds there, in one line. */
  body: string;
  /** The card's button. */
  cta: string;
  href: string;
}

/** The Discord server's invite, made to never expire. */
const DISCORD_INVITE_URL = "https://discord.gg/g4fxVbnxv";

export const COMMUNITY_LINKS: CommunityLink[] = [
  {
    id: "discord",
    name: "Discord",
    body: "Chat with the community, get help and share feedback.",
    cta: "Join our Discord",
    href: DISCORD_INVITE_URL,
  },
  {
    id: "github",
    name: "GitHub",
    body: "Star the repo, report issues and contribute.",
    cta: "View on GitHub",
    href: REPO_URL,
  },
  {
    id: "x",
    name: "X",
    body: "Updates, announcements and tips.",
    cta: "Follow on X",
    href: "https://x.com/MarkbaseSo",
  },
  {
    id: "reddit",
    name: "Reddit",
    body: "Discuss Markbase, share workflows and ask questions.",
    cta: "Join r/Markbase",
    href: "https://www.reddit.com/r/Markbase/",
  },
];
