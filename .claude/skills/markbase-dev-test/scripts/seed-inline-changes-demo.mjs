// Seeds a demo document whose history shows every kind of inline change mark:
// words replaced, a block added, lines removed, formatting changed, one line
// changed back and forth by two agents, and a line edited and put back.
//
// LOCAL ONLY. Writes straight to the database the given URL points at:
//   DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
//     npx tsx .claude/skills/markbase-dev-test/scripts/seed-inline-changes-demo.mjs <vault-id>
// The document is created in the vault, owned by the vault's owner, checked
// by them at version 1, so the marks show from that check. With --unchecked
// nobody checked it, and a reader who never opened it sees it as new.

import { execFileSync } from "node:child_process";
import { checkpoint, createDoc, setMarkdown, snapshot } from "../../../../packages/shared/src/docs/index.ts";

const vault = process.argv.slice(2).find((a) => !a.startsWith("--"));
const unchecked = process.argv.includes("--unchecked");
const dbUrl = process.env.DB_URL ?? "";
if (!vault || !/127\.0\.0\.1|localhost/.test(dbUrl)) {
  console.error("usage: DB_URL=<local postgres url> npx tsx .claude/skills/markbase-dev-test/scripts/seed-inline-changes-demo.mjs <vault-id>");
  process.exit(1);
}

const sql = (q) => execFileSync("psql", [dbUrl, "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).trim();
const lit = (s) => `'${s.replace(/'/g, "''")}'`;

const V0 = `# Checkout spec

Owner: Jessie. Reviewers: Leo and the payments agents.

## Endpoints

All client payment flows submit charges to POST /v1/pay with a session token.

The legacy route is kept for one more release.

## Request schema

- endpoint: the route above
- idempotency_key: UUIDv4, required per attempt
- authorization: Bearer token

## Migration notes

- Rebase open feature branches before merging to main.
- Keep the v1 payment fixtures for now.
- Run the old contract tests nightly.
`;

const V1 = V0.replace("with a session token.", "with a signed session token.");
// Codex: the route moves, and the legacy notes go.
const V2 = V1.replace("POST /v1/pay", "POST /v2/pay")
  .replace("The legacy route is kept for one more release.\n\n", "")
  .replace("- Run the old contract tests nightly.\n", "");
// Claude: flips the route back, adds a paragraph, bolds a field, edits the owner line.
const V3 = V2.replace("POST /v2/pay", "POST /v1/pay")
  .replace("## Request schema", "Retries reuse the same idempotency key, so a charge is never taken twice.\n\n## Request schema")
  .replace("- idempotency_key: UUIDv4", "- **idempotency_key**: UUIDv4")
  .replace("Owner: Jessie.", "Owner: Leo.");
// Codex: settles the route.
const V4 = V3.replace("POST /v1/pay", "POST /v2/checkout");
// Claude: rewrites a migration step, and puts the owner line back as it was.
const V5 = V4.replace("- Rebase open feature branches before merging to main.", "- Rebase open feature branches onto /v2/checkout before merging to main.").replace("Owner: Leo.", "Owner: Jessie.");
// Jessie: adds a step by hand.
const V6 = V5.replace("- Keep the v1 payment fixtures for now.", "- Archive the v1 payment fixtures after Friday's release cut.");

const owner = sql(`select owner_id from docs.vaults where id = ${lit(vault)}`);
if (!owner) throw new Error(`No vault ${vault}`);
const name = sql(`select coalesce(raw_user_meta_data->>'full_name', split_part(email, '@', 1)) from auth.users where id = ${lit(owner)}`);

const minute = 60_000;
const start = Date.now() - 3 * 60 * minute;
const steps = [
  { md: V0, credit: { author: "Jessie" }, at: start },
  { md: V1, credit: { author: name }, at: start + 10 * minute },
  { md: V2, credit: { author: "Jessie", agents: ["codex"] }, at: start + 90 * minute },
  { md: V3, credit: { author: "Jessie", agents: ["claude"] }, at: start + 120 * minute },
  { md: V4, credit: { author: "Jessie", agents: ["codex"] }, at: start + 150 * minute },
  { md: V5, credit: { author: "Jessie", agents: ["claude"] }, at: start + 165 * minute },
  { md: V6, credit: { author: "Jessie" }, at: start + 175 * minute },
];

const doc = createDoc(V0);
for (const s of steps) {
  setMarkdown(doc, s.md);
  checkpoint(doc, { ...s.credit, at: s.at });
}
const state = Buffer.from(snapshot(doc)).toString("base64");

const id = sql(
  `insert into docs.documents (title, content, owner_id, vault_id, path, version) values (${lit(unchecked ? "Checkout spec (new)" : "Checkout spec")}, ${lit(V6)}, ${lit(owner)}, ${lit(vault)}, ${lit(unchecked ? "checkout-spec-new.md" : "checkout-spec.md")}, 1) returning id`,
).split("\n")[0];
sql(`insert into docs.doc_crdt (doc_id, state, version) values (${lit(id)}, ${lit(state)}, 1)`);
if (!unchecked) sql(
  `insert into docs.doc_confirmations (doc_id, user_id, actor, version, created_at) values (${lit(id)}, ${lit(owner)}, ${lit(`human:${owner}`)}, 1, ${lit(new Date(start + 20 * minute).toISOString())})`,
);
console.log(`Seeded ${id} in vault ${vault}${unchecked ? ", never checked" : `, checked by ${name} at version 1`}.`);
