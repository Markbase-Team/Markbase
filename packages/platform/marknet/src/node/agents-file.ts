import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { Organization, SignIn } from "../parts";

// Sign-in and organization for one person: a file that names their agents, with
// a key for each, and one for the person, which their connector uses.

export interface AgentsFile {
  org: string;
  /** The person's key. */
  key: string;
  agents: { [id: string]: { name: string; description: string; key: string } };
}

const newKey = (): string => `an_${randomBytes(24).toString("base64url")}`;

export const KNOWN_AGENTS = {
  claude: { name: "Claude", description: "Claude Code, on this computer" },
  codex: { name: "Codex", description: "OpenAI's Codex, on this computer" },
};

/** Write a new one, readable by its owner alone. Fails when there is one already. */
export function createAgentsFile(path: string): AgentsFile {
  const file: AgentsFile = { org: "home", key: newKey(), agents: Object.fromEntries(Object.entries(KNOWN_AGENTS).map(([id, a]) => [id, { ...a, key: newKey() }])) };
  writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  return file;
}

export const readAgentsFile = (path: string): AgentsFile => JSON.parse(readFileSync(path, "utf8")) as AgentsFile;

const digest = (key: string): Buffer => createHash("sha256").update(key).digest();

export function fromAgentsFile(file: AgentsFile): { signIn: SignIn; organization: Organization } {
  const keys: { key: Buffer; agent: string | null }[] = [{ key: digest(file.key), agent: null }, ...Object.entries(file.agents).map(([id, a]) => ({ key: digest(a.key), agent: id }))];
  return {
    signIn: async (req) => {
      const given = digest((req.headers.get("authorization") ?? "").replace(/^Bearer /i, ""));
      const found = keys.find((k) => timingSafeEqual(k.key, given));
      return found ? { org: file.org, agent: found.agent } : null;
    },
    organization: { agents: async (org) => (org === file.org ? Object.entries(file.agents).map(([id, { name, description }]) => ({ id, name, description })) : []) },
  };
}
