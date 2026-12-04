import { afterEach, describe, expect, it, vi } from "vitest";

// The CLI hands `markbase session-end …` to the command with the rest of its
// arguments. Moving the settings folder is stubbed so the test never touches
// the real home.

const ran = vi.fn(async (_argv: string[]) => null);
vi.mock("../src/session-end", () => ({ runSessionEnd: ran }));
// The skill command bundles a markdown file the build loads and the tests do not.
vi.mock("../src/integration/skill", () => ({ runSkillInstall: vi.fn() }));
vi.mock("@markbase/local/vault", async (original) => ({
  ...(await original<typeof import("@markbase/local/vault")>()),
  migrateHome: () => ({ migrated: false, moved: [], error: null }),
}));

const argv = process.argv;
afterEach(() => {
  process.argv = argv;
});

describe("markbase session-end", () => {
  it("runs the command with the arguments after it", async () => {
    process.argv = ["node", "markbase", "session-end", "--agent", "cursor"];
    await import("../src/cli");
    await vi.waitFor(() => expect(ran).toHaveBeenCalledWith(["--agent", "cursor"]));
    // Loading the whole CLI takes seconds on a busy machine.
  }, 30_000);
});
