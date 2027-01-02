// How the sync reaches the server: one page of a feed asked of Supabase, and
// one change sent to it.
import type { SupabaseClient } from "@supabase/supabase-js";

import { supabase } from "@/lib/supabase/client";
import { requestFailure, withPatience } from "@/lib/supabase/request-tools";

import { withConnectionCheck } from "./connection-check";
import { afterRow, type FetchPage } from "./pull";
import { checkPayload } from "./task-checks";
import { answerOfFailure, type SendChange } from "./push";
import { toServer } from "./tables";

// The table and its columns are only known when the app runs, which the
// generated types of the database cannot follow. The sync checks every row it
// is given, letter by letter.
const server = supabase as unknown as SupabaseClient;

export const fetchPageFromServer: FetchPage = async ({ feed, columns, start, limit }) => {
  const patience = withPatience();
  let query = server.from(feed.table).select(columns.join(", ")).eq(feed.scope.column, feed.scope.value);
  if (start.from !== "beginning") {
    // Said for both kinds of start: it tells the server where in its index to begin.
    query = query.gte("updated_at", start.updatedAt);
  }
  if (start.from === "row") {
    query = query.or(afterRow(start, feed.orderedBy));
  }
  const { data, error, status } = await query
    .order("updated_at", { ascending: true })
    .order(feed.orderedBy, { ascending: true })
    .limit(limit)
    .abortSignal(patience.signal)
    // Never sent again by itself: a screen may be waiting for the answer, and
    // the next reading starts where this one stopped.
    .retry(false);
  patience.done();

  return error ? requestFailure(status, patience.signal.aborted) : { ok: true, rows: data };
};

// One request of the push about the one row that has this key, answered with
// the row as the server then has it.
//   change  an update of the columns that were sent
//   add     an insert that writes nothing when the row is already there (the
//           API then answers with no row)
//   read    the row itself
// None is sent a second time by the library: the push does that, at its next
// run, if the answer was lost. (The library would repeat a reading by itself.)
const send: SendChange = async ({ action, table, key, values, columns, version, check }) => {
  const patience = withPatience();
  if (check) {
    try {
      const { data, error, status } = await supabase.rpc("apply_task_check", { p_check: checkPayload(check) }).abortSignal(patience.signal);
      return error ? answerOfFailure(status, error) : { ok: true, rows: [data] };
    } finally {
      patience.done();
    }
  }
  const rows = server.from(table);
  const asked = columns.join(", ");
  const request =
    action === "add"
      ? rows.upsert(toServer(table, values), { onConflict: Object.keys(key).join(","), ignoreDuplicates: true }).select(asked)
      : action === "read"
        ? rows.select(asked).match(key).retry(false)
        : rows
            .update(toServer(table, values))
            .match(version ? { ...key, updated_at: version } : key)
            .select(asked);
  const { data, error, status } = await request.abortSignal(patience.signal);
  patience.done();

  return error ? answerOfFailure(status, error) : { ok: true, rows: data };
};

export const sendChangeToServer = withConnectionCheck(send);
