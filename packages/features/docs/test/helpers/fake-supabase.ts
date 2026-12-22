// A Supabase client that answers from a table of canned results: every query
// builder method returns the builder, and awaiting it (or ending it with
// single / maybeSingle) gives the result set for that table. What each test
// checks is the rows it was given and the calls it saw, not the client.

export interface FakeResult {
  data: unknown;
  error: { message: string } | null;
}

export interface FakeCall {
  table: string;
  schema: string | null;
  ops: { op: string; args: unknown[] }[];
}

export function fakeSupabase(results: Record<string, FakeResult | ((call: FakeCall) => FakeResult)>) {
  const calls: FakeCall[] = [];
  const builder = (table: string, schema: string | null) => {
    const call: FakeCall = { table, schema, ops: [] };
    calls.push(call);
    const answer = (): FakeResult => {
      const r = results[table];
      if (!r) throw new Error(`fakeSupabase: no result for table ${table}`);
      return typeof r === "function" ? r(call) : r;
    };
    const b: Record<string, unknown> = {
      then: (resolve: (v: FakeResult) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(answer()).then(resolve, reject),
    };
    for (const op of ["select", "insert", "update", "upsert", "delete", "eq", "neq", "is", "in", "gt", "gte", "lt", "lte", "or", "textSearch", "order", "limit", "range"]) {
      b[op] = (...args: unknown[]) => {
        call.ops.push({ op, args });
        return b;
      };
    }
    for (const op of ["single", "maybeSingle"]) {
      b[op] = () => {
        call.ops.push({ op, args: [] });
        const r = answer();
        return Promise.resolve(Array.isArray(r.data) ? { ...r, data: r.data[0] ?? null } : r);
      };
    }
    return b;
  };
  const supabase = {
    from: (table: string) => builder(table, null),
    schema: (schema: string) => ({ from: (table: string) => builder(table, schema) }),
  };
  return { supabase, calls };
}
