import { cpSync } from "node:fs";
import type { Plugin } from "vite";

/**
 * The agents' logos that are their owners' own files (Codex's, VS Code's — see
 * packages/platform/ui/src/agent-logo.tsx) are served by the website from
 * apps/web/public/agent-logos and referenced as /agent-logos/<file>. The
 * desktop's pages are markbase://app, which serves dist/renderer, so the same
 * files are copied there after a build — the one source, not a second copy in
 * git. The README beside them is not a logo and stays behind. Markbase's own
 * logo, which tops the rail (app-rail.tsx), is one file and copied the same way.
 */
export function agentLogos(from: string, to: string): Plugin {
  return {
    name: "markbase-agent-logos",
    apply: "build",
    closeBundle() {
      cpSync(from, to, { recursive: true, filter: (src) => !src.endsWith(".md") });
    },
  };
}
