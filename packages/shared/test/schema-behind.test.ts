import { describe, it, expect } from "vitest";
import { APPLY_MIGRATIONS, isDbError, schemaBehindMessage, schemaGap } from "../src/schema-behind";

// What a database error has to say before it counts as "the database is
// behind this build", and what an API then tells the caller.

const NOT_NULL = 'null value in column "doc_json" of relation "documents" violates not-null constraint';

describe("isDbError", () => {
  it("takes anything with a code or a message, and nothing else", () => {
    expect(isDbError({ code: "23502" })).toBe(true);
    expect(isDbError({ message: NOT_NULL })).toBe(true);
    expect(isDbError(new Error("boom"))).toBe(true);
    expect(isDbError({})).toBe(false);
    expect(isDbError(null)).toBe(false);
    expect(isDbError(undefined)).toBe(false);
  });
});

describe("schemaGap", () => {
  it("reads the gap off the code when there is one", () => {
    expect(schemaGap({ code: "42P01", message: "whatever" })).toBe("table");
    expect(schemaGap({ code: "PGRST205" })).toBe("table");
    expect(schemaGap({ code: "42703" })).toBe("column");
    expect(schemaGap({ code: "PGRST204" })).toBe("column");
    expect(schemaGap({ code: "23502", message: NOT_NULL })).toBe("required_column");
  });

  it("falls back to the message for an error without a code it knows", () => {
    expect(schemaGap({ message: 'relation "docs.steps" does not exist' })).toBe("table");
    expect(schemaGap({ message: "Could not find the table 'public.skill_files' in the schema cache" })).toBe("table");
    expect(schemaGap({ message: 'column "folder_id" does not exist' })).toBe("column");
    expect(schemaGap({ message: "Could not find the 'doc_json' column of 'documents' in the schema cache" })).toBe(
      "column"
    );
    expect(schemaGap({ code: "XX000", message: NOT_NULL })).toBe("required_column");
  });

  it("says nothing of any other error", () => {
    expect(schemaGap({ code: "23505", message: "duplicate key value violates unique constraint" })).toBeNull();
    expect(schemaGap({ code: "23503" })).toBeNull();
    expect(schemaGap({ message: "fetch failed" })).toBeNull();
    expect(schemaGap({})).toBeNull();
    expect(schemaGap(null)).toBeNull();
    expect(schemaGap(undefined)).toBeNull();
  });
});

describe("schemaBehindMessage", () => {
  it("names the gap, quotes the database, and says what to run", () => {
    const said = schemaBehindMessage({ code: "23502", message: NOT_NULL });
    expect(said).toBe(
      `The database requires a column this build does not fill: ${NOT_NULL}. A migration in supabase/migrations has not been applied to it. Run ${APPLY_MIGRATIONS} and try again.`
    );
    expect(schemaBehindMessage({ code: "42P01", message: 'relation "docs.webhooks" does not exist' })).toMatch(
      /^The database has no table this build uses: relation "docs.webhooks" does not exist\./
    );
    expect(schemaBehindMessage({ code: "42703", message: 'column "at" does not exist' })).toMatch(
      /^The database has no column this build uses: column "at" does not exist\./
    );
  });

  it("stands in for a database that said nothing", () => {
    expect(schemaBehindMessage({ code: "PGRST205" })).toMatch(/uses: no detail given\./);
    expect(schemaBehindMessage({ code: "PGRST204", message: "  " })).toMatch(/uses: no detail given\./);
  });

  it("is null for an error that is not the schema, and for no error", () => {
    expect(schemaBehindMessage({ code: "23505", message: "duplicate key" })).toBeNull();
    expect(schemaBehindMessage(null)).toBeNull();
    expect(schemaBehindMessage(undefined)).toBeNull();
  });
});
