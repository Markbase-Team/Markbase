import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// A fixture: a migrations folder with three files, the first already applied.
function fixture(applied = ["20260101000000"]) {
  const root = mkdtempSync(join(tmpdir(), "destructive-migrations-"));
  const migrations = join(root, "migrations");
  mkdirSync(migrations);
  writeFileSync(join(migrations, "20260101000000_create.sql"), "create table public.a (id int);\ndrop table public.gone;\n");
  writeFileSync(join(migrations, "20260102000000_add.sql"), "alter table public.a add column name text;\n");
  writeFileSync(
    join(migrations, "20260103000000_drop.sql"),
    "-- drop table public.not_this;\nalter table public.a drop column name;\ndrop table if exists public.b, public.c cascade;\n",
  );
  writeFileSync(join(migrations, "README.md"), "not a migration");
  writeFileSync(join(migrations, "not_a_migration.sql"), "drop table public.ignored;");
  const appliedFile = join(root, "applied");
  writeFileSync(appliedFile, `${applied.join("\n")}\n\n`);
  return { root, migrations, appliedFile };
}

// The command's entry point runs when the script is the process's argument.
// Modules evaluate once, so the first import is the one with that set up.
const script = fileURLToPath(new URL("./destructive-migrations.mjs", import.meta.url));
const entry = fixture();
const entryOutput = join(entry.root, "github-output");
const savedArgv = process.argv;
process.argv = [process.argv[0], script, entry.migrations, entry.appliedFile];
process.env.GITHUB_OUTPUT = entryOutput;
const { stripSql, statements, destructiveStatements, pendingMigrations, plan, report, main } = await import(
  "./destructive-migrations.mjs"
);
process.argv = savedArgv;
delete process.env.GITHUB_OUTPUT;

describe("the command", () => {
  it("runs when the script is node's argument and writes GitHub's outputs", () => {
    expect(readFileSync(entryOutput, "utf8")).toBe("pending=2\ndestructive=true\ntables=public.a public.b public.c\n");
  });
});

describe("stripSql", () => {
  it("removes line and block comments", () => {
    expect(stripSql("drop table a; -- drop table b\n/* drop\ntable c */ truncate d;")).toBe("drop table a;  \n  truncate d;");
  });

  it("empties string literals, escaped quotes and comment markers inside them included", () => {
    expect(stripSql("comment on column a.b is 'it''s -- not a drop table';")).toBe("comment on column a.b is '';");
  });
});

describe("statements", () => {
  it("splits on semicolons, lowercases and collapses whitespace", () => {
    expect(statements("DROP   TABLE\n  a;\n\n  Truncate b ;;")).toEqual(["drop table a", "truncate b"]);
  });
});

describe("destructiveStatements", () => {
  it("finds drop table, with if exists, several tables and cascade", () => {
    expect(destructiveStatements("drop table if exists docs.steps, docs.folders cascade;")).toEqual([
      { kind: "drop table", table: "docs.steps", statement: "drop table if exists docs.steps, docs.folders cascade" },
      { kind: "drop table", table: "docs.folders", statement: "drop table if exists docs.steps, docs.folders cascade" },
    ]);
  });

  it("finds truncate, with table, only, a partition star and identity options", () => {
    expect(destructiveStatements("TRUNCATE TABLE ONLY public.events *, public.reads RESTART IDENTITY CASCADE;")).toEqual([
      { kind: "truncate", table: "public.events", statement: "truncate table only public.events *, public.reads restart identity cascade" },
      { kind: "truncate", table: "public.reads", statement: "truncate table only public.events *, public.reads restart identity cascade" },
    ]);
    expect(destructiveStatements("truncate a continue identity restrict;")).toEqual([
      { kind: "truncate", table: "a", statement: "truncate a continue identity restrict" },
    ]);
  });

  it("finds the alter table forms that lose data, once per kind", () => {
    const sql =
      "alter table only docs.documents* drop column if exists doc_json, drop column base_doc;\n" +
      "alter table if exists public.a alter column b type bigint;\n" +
      "alter table public.a alter b set data type text, alter column c set not null;";
    expect(destructiveStatements(sql)).toEqual([
      {
        kind: "drop column",
        table: "docs.documents",
        statement: "alter table only docs.documents* drop column if exists doc_json, drop column base_doc",
      },
      { kind: "alter column type", table: "public.a", statement: "alter table if exists public.a alter column b type bigint" },
      {
        kind: "alter column type",
        table: "public.a",
        statement: "alter table public.a alter b set data type text, alter column c set not null",
      },
      {
        kind: "set not null",
        table: "public.a",
        statement: "alter table public.a alter b set data type text, alter column c set not null",
      },
    ]);
  });

  it("leaves the rest alone", () => {
    const sql =
      "drop policy if exists \"public all\" on public.a;\n" +
      "drop index if exists a_idx;\n" +
      "alter table public.a add column title text, -- first message, truncated\n alter column b drop not null, alter column c set default 'drop table x';\n" +
      "alter table public.a drop constraint a_pkey;\n" +
      "create table public.b (id int);";
    expect(destructiveStatements(sql)).toEqual([]);
  });
});

describe("pendingMigrations", () => {
  it("lists the CLI's migration files in order, without the applied versions", () => {
    const { migrations } = fixture();
    expect(pendingMigrations(migrations, ["20260102000000", "20260101000000"])).toEqual(["20260103000000_drop.sql"]);
    expect(pendingMigrations(migrations, [])).toEqual([
      "20260101000000_create.sql",
      "20260102000000_add.sql",
      "20260103000000_drop.sql",
    ]);
  });
});

describe("plan and report", () => {
  it("names the pending files, the destructive statements and the tables to back up", () => {
    const { migrations } = fixture();
    const result = plan(migrations, ["20260101000000"]);
    expect(result).toEqual({
      pending: ["20260102000000_add.sql", "20260103000000_drop.sql"],
      destructive: [
        {
          file: "20260103000000_drop.sql",
          kind: "drop column",
          table: "public.a",
          statement: "alter table public.a drop column name",
        },
        {
          file: "20260103000000_drop.sql",
          kind: "drop table",
          table: "public.b",
          statement: "drop table if exists public.b, public.c cascade",
        },
        {
          file: "20260103000000_drop.sql",
          kind: "drop table",
          table: "public.c",
          statement: "drop table if exists public.b, public.c cascade",
        },
      ],
      tables: ["public.a", "public.b", "public.c"],
    });
    expect(report(result)).toEqual([
      "Pending migrations: 2",
      "  20260102000000_add.sql",
      "  20260103000000_drop.sql",
      "Statements that destroy data: 3",
      "  20260103000000_drop.sql: drop column on public.a",
      "    alter table public.a drop column name",
      "  20260103000000_drop.sql: drop table on public.b",
      "    drop table if exists public.b, public.c cascade",
      "  20260103000000_drop.sql: drop table on public.c",
      "    drop table if exists public.b, public.c cascade",
      "Tables to back up first: public.a public.b public.c",
    ]);
  });

  it("says so when nothing pending destroys data", () => {
    const { migrations } = fixture();
    const result = plan(migrations, ["20260101000000", "20260103000000"]);
    expect(result).toEqual({ pending: ["20260102000000_add.sql"], destructive: [], tables: [] });
    expect(report(result)).toEqual(["Pending migrations: 1", "  20260102000000_add.sql", "None of them destroys data."]);
  });
});

describe("main", () => {
  it("prints the report and writes nothing else without GitHub's files", () => {
    const { migrations, appliedFile } = fixture(["20260101000000", "20260103000000"]);
    let printed = "";
    const result = main([migrations, appliedFile], {}, (text) => {
      printed += text;
    });
    expect(result.pending).toEqual(["20260102000000_add.sql"]);
    expect(printed).toBe("Pending migrations: 1\n  20260102000000_add.sql\nNone of them destroys data.\n");
  });

  it("writes the outputs and the summary for a run", () => {
    const { root, migrations, appliedFile } = fixture();
    const env = { GITHUB_OUTPUT: join(root, "output"), GITHUB_STEP_SUMMARY: join(root, "summary") };
    writeFileSync(env.GITHUB_OUTPUT, "earlier=1\n");
    main([migrations, appliedFile], env, () => {});
    expect(readFileSync(env.GITHUB_OUTPUT, "utf8")).toBe(
      "earlier=1\npending=2\ndestructive=true\ntables=public.a public.b public.c\n",
    );
    expect(readFileSync(env.GITHUB_STEP_SUMMARY, "utf8")).toBe(
      "## Migrations\n\n```\n" +
        "Pending migrations: 2\n  20260102000000_add.sql\n  20260103000000_drop.sql\n" +
        "Statements that destroy data: 3\n" +
        "  20260103000000_drop.sql: drop column on public.a\n    alter table public.a drop column name\n" +
        "  20260103000000_drop.sql: drop table on public.b\n    drop table if exists public.b, public.c cascade\n" +
        "  20260103000000_drop.sql: drop table on public.c\n    drop table if exists public.b, public.c cascade\n" +
        "Tables to back up first: public.a public.b public.c\n```\n",
    );
  });

  it("refuses to run without both paths", () => {
    expect(() => main(["only-one"], {}, () => {})).toThrow(/usage/);
    expect(() => main([], {}, () => {})).toThrow(/usage/);
  });
});
