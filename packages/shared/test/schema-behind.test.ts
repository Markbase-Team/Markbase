import { describe, it, expect } from "vitest";
import { APPLY_MIGRATIONS, schemaBehindLogLine, schemaGap } from "../src/schema-behind";

// What a thrown value has to say before it counts as "the database is behind
// this build", and the line the operator then reads.

const NOT_NULL = 'null value in column "doc_json" of relation "documents" violates not-null constraint';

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
    expect(schemaGap(new Error('relation "docs.webhooks" does not exist'))).toBe("table");
  });

  it("says nothing of any other error, or of anything that is not one", () => {
    expect(schemaGap({ code: "23505", message: "duplicate key value violates unique constraint" })).toBeNull();
    expect(schemaGap({ code: "23503" })).toBeNull();
    expect(schemaGap({ message: "fetch failed" })).toBeNull();
    expect(schemaGap({ code: 42, message: 7 })).toBeNull();
    expect(schemaGap({})).toBeNull();
    expect(schemaGap("a string")).toBeNull();
    expect(schemaGap(null)).toBeNull();
    expect(schemaGap(undefined)).toBeNull();
  });
});

describe("schemaBehindLogLine", () => {
  it("names the gap, quotes the database, and says what to run", () => {
    expect(schemaBehindLogLine({ code: "23502", message: NOT_NULL })).toBe(
      `The database requires a column this build does not fill: ${NOT_NULL}. A migration in supabase/migrations has not been applied to it. Run ${APPLY_MIGRATIONS} and try again.`
    );
    expect(schemaBehindLogLine({ code: "42P01", message: 'relation "docs.webhooks" does not exist' })).toMatch(
      /^The database has no table this build uses: relation "docs.webhooks" does not exist\./
    );
    expect(schemaBehindLogLine({ code: "42703", message: 'column "at" does not exist' })).toMatch(
      /^The database has no column this build uses: column "at" does not exist\./
    );
  });

  it("stands in for a database that said nothing", () => {
    expect(schemaBehindLogLine({ code: "PGRST205" })).toMatch(/uses: no detail given\./);
    expect(schemaBehindLogLine({ code: "PGRST204", message: "  " })).toMatch(/uses: no detail given\./);
  });

  it("is null for anything that is not the schema", () => {
    expect(schemaBehindLogLine({ code: "23505", message: "duplicate key" })).toBeNull();
    expect(schemaBehindLogLine(new Error("boom"))).toBeNull();
    expect(schemaBehindLogLine(null)).toBeNull();
    expect(schemaBehindLogLine(undefined)).toBeNull();
  });
});
