#!/usr/bin/env node
// Which of the repository's migrations the database has not applied yet, and
// whether any of them destroys data. The deploy workflow
// (.github/workflows/migrate.yml) runs this before `supabase db push`: a
// pending migration that drops a table or a column, changes a column's type,
// makes a column NOT NULL or truncates a table waits for a person's approval,
// and the tables it touches are dumped first.
//
//   node scripts/destructive-migrations.mjs <migrations-dir> <applied-versions-file>
//
// <applied-versions-file> holds one applied version per line (the 14-digit
// prefix of a migration's file name), as `psql -At` prints
// supabase_migrations.schema_migrations. Prints a report. With GITHUB_OUTPUT
// set it also writes `pending` (a count), `destructive` (true or false) and
// `tables` (space separated) for the steps after it, and with
// GITHUB_STEP_SUMMARY set, the report for the run's summary page.
//
// Comments and string literals do not count. Dollar-quoted function bodies do:
// a function that drops a table is worth a look too, and the gate only ever
// errs towards asking.

import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The SQL with its comments removed and its string literals emptied. */
export function stripSql(sql) {
  return sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'/g, (match) => (match.startsWith("'") ? "''" : " "));
}

/** Each statement of `sql`: lowercased, whitespace collapsed, without its semicolon. */
export function statements(sql) {
  return stripSql(sql)
    .split(";")
    .map((statement) => statement.replace(/\s+/g, " ").trim().toLowerCase())
    .filter(Boolean);
}

const DROP_TABLE = /^drop table (?:if exists )?(.+)$/;
const TRUNCATE = /^truncate (?:table )?(?:only )?(.+)$/;
const ALTER_TABLE = /^alter table (?:only )?(?:if exists )?(\S+) (.+)$/;
// The forms of ALTER TABLE that destroy data, by what they do to a column.
const COLUMN_CHANGES = [
  ["drop column", /\bdrop column\b/],
  ["alter column type", /\balter (?:column )?\S+ (?:set data )?type\b/],
  ["set not null", /\balter (?:column )?\S+ set not null\b/],
];

/** The table names in a DROP TABLE or TRUNCATE list, without the options after them. */
function tableNames(list) {
  return list
    .replace(/ (?:restart|continue) identity\b/g, "")
    .replace(/ (?:cascade|restrict)$/, "")
    .split(",")
    .map((table) => table.trim().replace(/\s*\*$/, ""))
    .filter(Boolean);
}

/** Every statement in `sql` that destroys data: what it does, to which table. */
export function destructiveStatements(sql) {
  const found = [];
  for (const statement of statements(sql)) {
    let match;
    if ((match = DROP_TABLE.exec(statement))) {
      for (const table of tableNames(match[1])) found.push({ kind: "drop table", table, statement });
    } else if ((match = TRUNCATE.exec(statement))) {
      for (const table of tableNames(match[1])) found.push({ kind: "truncate", table, statement });
    } else if ((match = ALTER_TABLE.exec(statement))) {
      const table = match[1].replace(/\*$/, "");
      for (const [kind, pattern] of COLUMN_CHANGES) {
        if (pattern.test(match[2])) found.push({ kind, table, statement });
      }
    }
  }
  return found;
}

/** The migration files in `dir`, in order, whose version is not in `applied`. */
export function pendingMigrations(dir, applied) {
  const done = new Set(applied);
  return readdirSync(dir)
    .filter((file) => /^\d{14}_.*\.sql$/.test(file)) // what the Supabase CLI names and applies
    .sort()
    .filter((file) => !done.has(file.slice(0, 14)));
}

/** What a push would apply, what in it destroys data, and the tables that touches. */
export function plan(dir, applied) {
  const pending = pendingMigrations(dir, applied);
  const destructive = pending.flatMap((file) =>
    destructiveStatements(readFileSync(join(dir, file), "utf8")).map((found) => ({ file, ...found })),
  );
  const tables = [...new Set(destructive.map((found) => found.table))];
  return { pending, destructive, tables };
}

/** The plan as the lines a person reads in the log and the run summary. */
export function report({ pending, destructive, tables }) {
  const lines = [`Pending migrations: ${pending.length}`, ...pending.map((file) => `  ${file}`)];
  if (destructive.length === 0) {
    lines.push("None of them destroys data.");
  } else {
    lines.push(`Statements that destroy data: ${destructive.length}`);
    for (const found of destructive) lines.push(`  ${found.file}: ${found.kind} on ${found.table}`, `    ${found.statement}`);
    lines.push(`Tables to back up first: ${tables.join(" ")}`);
  }
  return lines;
}

/** The command: `argv` is the two paths, `env` where GitHub's output files are, `write` prints. */
export function main(argv, env, write) {
  const [dir, appliedFile] = argv;
  if (!dir || !appliedFile) throw new Error("usage: destructive-migrations.mjs <migrations-dir> <applied-versions-file>");
  const applied = readFileSync(appliedFile, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const result = plan(dir, applied);
  const lines = report(result);
  write(`${lines.join("\n")}\n`);
  if (env.GITHUB_OUTPUT) {
    appendFileSync(
      env.GITHUB_OUTPUT,
      `pending=${result.pending.length}\ndestructive=${result.destructive.length > 0}\ntables=${result.tables.join(" ")}\n`,
    );
  }
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, `## Migrations\n\n\`\`\`\n${lines.join("\n")}\n\`\`\`\n`);
  }
  return result;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), process.env, (text) => process.stdout.write(text));
}
