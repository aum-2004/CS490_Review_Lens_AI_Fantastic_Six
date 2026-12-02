// S3-G-003 test double for the session-scoped Supabase client. It applies the structured filters
// the routes use (eq, gt, order, limit) and the S3-G-001 rules a route can observe: RLS owner
// checks, the one-per-review key (23505), the same-target foreign key (23503), draft on insert,
// the text-change reset and database timestamps with PostgreSQL's fraction formatting. The real
// database behavior is covered by tests/db/review-responses-api.test.sql.
import { utcTimestampKey } from "@/services/review-responses/response-cursor";

type Row = Record<string, unknown>;
type Filter = { column: string; op: "eq" | "gt"; value: unknown };
export type QueryCall = {
  table: string;
  op: "select" | "insert" | "update" | "delete";
  columns: string | null;
  filters: Filter[];
  order: string[];
  limit: number | null;
};
type DatabaseError = { code: string; message: string };

export type FakeOptions = {
  /** Like PostgREST's max-rows: no select returns more rows than this. */
  maxRows?: number;
  /** Returning an error fails that call; called before it runs. */
  failWhen?: (call: QueryCall, index: number) => DatabaseError | null | undefined;
  /** Runs before an insert, update or delete (to simulate a concurrent change). */
  beforeWrite?: (call: QueryCall) => void;
};

/** PostgreSQL's JSON form of a timestamptz in UTC: trailing fraction zeros are dropped. */
export function pgTimestamp(microsecondsSinceBase: number) {
  const base = Date.UTC(2026, 11, 2, 10, 0, 0);
  const millis = Math.floor(microsecondsSinceBase / 1000);
  const iso = new Date(base + millis).toISOString().slice(0, 19);
  const micros = (microsecondsSinceBase % 1_000_000).toString().padStart(6, "0").replace(/0+$/, "");
  return `${iso}${micros ? `.${micros}` : ""}+00:00`;
}

const compareValues = (column: string, left: unknown, right: unknown) => {
  const l = column.endsWith("_at") ? utcTimestampKey(String(left)) : String(left);
  const r = column.endsWith("_at") ? utcTimestampKey(String(right)) : String(right);
  return l === r ? 0 : l! < r! ? -1 : 1;
};

export function createFakeResponseDatabase(
  userId: () => string | null,
  seed: { targets: Row[]; reviews: Row[]; responses?: Row[] },
  options: FakeOptions = {},
) {
  const tables: Record<string, Row[]> = {
    analysis_targets: seed.targets,
    reviews: seed.reviews,
    review_responses: seed.responses ?? [],
  };
  const calls: QueryCall[] = [];
  let clock = 10_000_000_000;
  let nextId = 1;

  const ownsTarget = (targetId: unknown) =>
    tables.analysis_targets.some((t) => t.id === targetId && t.owner_id === userId());
  const visible = (table: string) =>
    tables[table].filter((row) =>
      table === "analysis_targets" ? row.owner_id === userId() : ownsTarget(row.analysis_target_id),
    );
  const matches = (row: Row, filters: Filter[]) =>
    filters.every(({ column, op, value }) => {
      const cmp = compareValues(column, row[column], value);
      return op === "eq" ? cmp === 0 : cmp > 0;
    });
  const project = (row: Row, columns: string | null) =>
    columns === null || columns === "*"
      ? { ...row }
      : Object.fromEntries(columns.split(",").map((c) => [c.trim(), row[c.trim()]]));

  function execute(
    call: QueryCall,
    payload: Row | null,
  ): { data: Row[] | null; error: DatabaseError | null } {
    const failure = options.failWhen?.(call, calls.length - 1);
    if (failure) return { data: null, error: failure };
    if (call.op !== "select") options.beforeWrite?.(call);
    const table = call.table;

    if (call.op === "insert") {
      const row = payload!;
      if (!ownsTarget(row.analysis_target_id)) {
        return {
          data: null,
          error: { code: "42501", message: "new row violates row-level security policy" },
        };
      }
      if (
        !tables.reviews.some(
          (r) => r.id === row.review_id && r.analysis_target_id === row.analysis_target_id,
        )
      ) {
        return { data: null, error: { code: "23503", message: "violates foreign key constraint" } };
      }
      if (
        tables.review_responses.some(
          (r) => r.analysis_target_id === row.analysis_target_id && r.review_id === row.review_id,
        )
      ) {
        return { data: null, error: { code: "23505", message: "duplicate key value" } };
      }
      const createdAt = pgTimestamp((clock += 1_000_017));
      const stored = {
        id: `0e000000-0000-4000-8000-${String(nextId++).padStart(12, "0")}`,
        analysis_target_id: row.analysis_target_id,
        review_id: row.review_id,
        response_text: String(row.response_text).trim(),
        status: "draft",
        created_at: createdAt,
        updated_at: createdAt,
      };
      tables.review_responses.push(stored);
      return { data: [project(stored, call.columns)], error: null };
    }

    const rows = visible(table).filter((row) => matches(row, call.filters));
    if (call.op === "update") {
      const patch = payload!;
      for (const row of rows) {
        const text =
          "response_text" in patch ? String(patch.response_text).trim() : row.response_text;
        let status = "status" in patch ? patch.status : row.status;
        if (!["draft", "ready_to_post", "manually_posted"].includes(String(status))) {
          return {
            data: null,
            error: { code: "23514", message: "REVIEW_RESPONSE_STATUS_INVALID" },
          };
        }
        if (text !== row.response_text) status = "draft";
        if (text !== row.response_text || status !== row.status) {
          row.updated_at = pgTimestamp((clock += 3));
        }
        row.response_text = text;
        row.status = status;
      }
      return { data: rows.map((row) => project(row, call.columns)), error: null };
    }
    if (call.op === "delete") {
      tables[table] = tables[table].filter((row) => !rows.includes(row));
      return { data: rows.map((row) => project(row, call.columns)), error: null };
    }

    const ordered = [...rows].sort((left, right) => {
      for (const column of call.order) {
        const cmp = compareValues(column, left[column], right[column]);
        if (cmp !== 0) return cmp;
      }
      return 0;
    });
    const limit = Math.min(call.limit ?? Infinity, options.maxRows ?? Infinity);
    return { data: ordered.slice(0, limit).map((row) => project(row, call.columns)), error: null };
  }

  function from(table: string) {
    const call: QueryCall = {
      table,
      op: "select",
      columns: null,
      filters: [],
      order: [],
      limit: null,
    };
    let payload: Row | null = null;
    const run = () => {
      calls.push(structuredClone(call));
      return execute(call, payload);
    };
    const builder = {
      select(columns = "*") {
        call.columns = columns;
        return builder;
      },
      insert(row: Row) {
        call.op = "insert";
        payload = row;
        return builder;
      },
      update(patch: Row) {
        call.op = "update";
        payload = patch;
        return builder;
      },
      delete() {
        call.op = "delete";
        return builder;
      },
      eq(column: string, value: unknown) {
        call.filters.push({ column, op: "eq", value });
        return builder;
      },
      gt(column: string, value: unknown) {
        call.filters.push({ column, op: "gt", value });
        return builder;
      },
      order(column: string, opts?: { ascending?: boolean }) {
        if (opts?.ascending === false) throw new Error("The routes only order ascending.");
        call.order.push(column);
        return builder;
      },
      limit(count: number) {
        call.limit = count;
        return builder;
      },
      async maybeSingle() {
        const { data, error } = run();
        if (error) return { data: null, error };
        if (data!.length > 1)
          return { data: null, error: { code: "PGRST116", message: "multiple" } };
        return { data: data![0] ?? null, error: null };
      },
      async single() {
        const { data, error } = run();
        if (error) return { data: null, error };
        if (data!.length !== 1)
          return { data: null, error: { code: "PGRST116", message: "not one" } };
        return { data: data![0], error: null };
      },
      then<T>(resolve: (value: ReturnType<typeof run>) => T, reject?: (reason: unknown) => T) {
        try {
          return Promise.resolve(resolve(run()));
        } catch (error) {
          return reject ? Promise.resolve(reject(error)) : Promise.reject(error);
        }
      },
    };
    return builder;
  }

  return { client: { from }, tables, calls };
}
