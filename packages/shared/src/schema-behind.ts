// Is this database error the database being behind this build?
//
// The code and the schema ship apart: a merge to main deploys the web app on
// its own, while a migration in supabase/migrations reaches the database only
// when somebody runs `supabase db push`. Between the two, a column the build
// stopped writing is still required, or a table it reads is not there yet, and
// every request that touches it fails. On 2026-11-30 that was every document
// created through the connector: the build had dropped `doc_json` from its
// insert, the database had not dropped the column, and each create came back
// as a bare 500 that said nothing about why.
//
// This is the one place such an error is recognised. Two readers get two
// different sentences: the server's log gets the gap, the database's own
// words and the step that mends it, for the operator; the caller gets a short
// answer and a code, because the caller is the instance's user (a person in
// Claude, an agent), not the person who runs `db push`, and the schema is not
// theirs to see. A feature that wants to degrade instead (an optional table
// that may not exist yet) asks the same question here rather than matching
// codes of its own.

/** A database error as PostgREST and Postgres report one: a code and a message. */
export interface DbError {
  code?: string | null;
  message?: string | null;
}

/** Does this thrown value have the shape of a database error? */
export function isDbError(value: object | null | undefined): value is DbError {
  return value !== null && value !== undefined && ("code" in value || "message" in value);
}

/**
 * What the database lacks, from this build's point of view.
 *
 *   table            a table the build reads or writes does not exist
 *   column           a column the build reads or writes does not exist
 *   required_column  a column the build no longer fills is still NOT NULL
 */
export type SchemaGap = "table" | "column" | "required_column";

// Postgres (SQLSTATE) and PostgREST codes first: they are exact.
const BY_CODE: { [code: string]: SchemaGap } = {
  "42P01": "table", // postgres: undefined_table
  PGRST205: "table", // postgrest: table not in its schema cache
  "42703": "column", // postgres: undefined_column
  PGRST204: "column", // postgrest: column not in its schema cache
  "23502": "required_column", // postgres: not_null_violation
};

// The messages, for an error that arrives without its code (wrapped, or
// serialised by a client that drops it).
const BY_MESSAGE: ReadonlyArray<[RegExp, SchemaGap]> = [
  [/relation .* does not exist|find the table .* in the schema cache/i, "table"],
  [/column .* does not exist|find the .* column .* in the schema cache/i, "column"],
  [/null value in column/i, "required_column"],
];

/** The gap this error reports, or null for an error that says nothing of the kind. */
export function schemaGap(error: DbError | null | undefined): SchemaGap | null {
  if (!error) return null;
  const byCode = error.code ? BY_CODE[error.code] : undefined;
  if (byCode) return byCode;
  const message = error.message ?? "";
  return BY_MESSAGE.find(([pattern]) => pattern.test(message))?.[1] ?? null;
}

/** The step that brings the database up to the build, as the person runs it. */
export const APPLY_MIGRATIONS = "npx supabase@2 db push";

const LACKS: { [gap in SchemaGap]: string } = {
  table: "has no table this build uses",
  column: "has no column this build uses",
  required_column: "requires a column this build does not fill",
};

/**
 * The line for the server's log when the database is behind the build: the
 * gap, the database's own words, and the step that mends it. For the operator,
 * never the caller. Null for any other error.
 */
export function schemaBehindLogLine(error: DbError | null | undefined): string | null {
  if (!error) return null;
  const gap = schemaGap(error);
  if (!gap) return null;
  const said = error.message?.trim() || "no detail given";
  return `The database ${LACKS[gap]}: ${said}. A migration in supabase/migrations has not been applied to it. Run ${APPLY_MIGRATIONS} and try again.`;
}

/** The `code` an API's answer carries for this failure, so a client can tell it apart. */
export const SCHEMA_BEHIND_CODE = "schema_behind";

/**
 * What the caller is told. No table, no column, no command: the caller uses
 * this instance and did not deploy it. The operator reads the log.
 */
export const SCHEMA_BEHIND_ANSWER =
  "This Markbase instance's database does not match the code it is running. Its operator has the details in the server log. Try again later.";
