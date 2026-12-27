import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The dump taken before a destructive migration is uploaded where anyone can
// download it. What is checked: it is encrypted, it opens again, and without a
// usable passphrase nothing is written and nothing is migrated.

const script = fileURLToPath(new URL("./encrypt-backup.sh", import.meta.url));
const workflow = readFileSync(new URL("../.github/workflows/migrate.yml", import.meta.url), "utf8");
const PASSPHRASE = "a-test-passphrase-that-is-long-enough";
const DUMP = "COPY public.people (name) FROM stdin;\nSomebody Real\n\\.\n";

const folder = () => mkdtempSync(join(tmpdir(), "encrypt-backup-"));

function encrypt(arg, passphrase) {
  const env = { ...process.env, BACKUP_PASSPHRASE: passphrase };
  if (passphrase === undefined) delete env.BACKUP_PASSPHRASE;
  return spawnSync("bash", [script, arg], { input: DUMP, env, encoding: "utf8" });
}

function decrypt(file, passphrase) {
  return spawnSync(
    "gpg",
    ["--homedir", folder(), "--batch", "--quiet", "--pinentry-mode", "loopback", "--passphrase-fd", "0", "--decrypt", file],
    { input: `${passphrase}\n`, encoding: "utf8" },
  );
}

describe("encrypting a backup", () => {
  it("writes a file that only the passphrase opens", () => {
    const file = join(folder(), "tables.sql.gpg");
    const run = encrypt(file, PASSPHRASE);
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(readFileSync(file).includes("Somebody Real")).toBe(false);
    expect(decrypt(file, PASSPHRASE).stdout).toBe(DUMP);
    const wrong = decrypt(file, `${PASSPHRASE}-not`);
    expect(wrong.status).not.toBe(0);
    expect(wrong.stdout).toBe("");
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["short", "short"],
    ["short on its first line, the only one gpg reads", `short\n${PASSPHRASE}`],
  ])("refuses a passphrase that is %s, and writes nothing", (_what, passphrase) => {
    const file = join(folder(), "tables.sql.gpg");
    const run = encrypt(file, passphrase);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("BACKUP_PASSPHRASE");
    expect(existsSync(file)).toBe(false);
    expect(encrypt("--check", passphrase).status).toBe(1);
  });

  it("--check passes with a usable passphrase", () => {
    expect(encrypt("--check", PASSPHRASE).status).toBe(0);
  });
});

describe("migrate.yml", () => {
  const job = workflow.slice(workflow.indexOf("\n  migrate_destructive:"), workflow.indexOf("\n  ready:"));

  it("checks the passphrase, then dumps, then uploads, then migrates", () => {
    const order = ["encrypt-backup.sh --check", 'pg_dump "$SUPABASE_DB_URL"', "actions/upload-artifact", "./.github/actions/db-push"].map(
      (step) => job.indexOf(step),
    );
    expect(order.every((at) => at > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("pipes the dump into the encryption, with pipefail, and never into a file", () => {
    expect(job).toMatch(/pg_dump "\$SUPABASE_DB_URL"[^\n]*\\\n\s+\| bash scripts\/encrypt-backup\.sh "backup\/[^"\n]+\.gpg"/);
    expect(job).toContain("shell: bash");
    expect(workflow.match(/pg_dump "/g)).toHaveLength(1);
    expect(workflow.match(/actions\/upload-artifact/g)).toHaveLength(1);
  });
});
