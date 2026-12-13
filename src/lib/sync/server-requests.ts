// How the sync reaches the server: one page of a feed asked of Supabase, and
// one change sent to it.
import type { SupabaseClient } from "@supabase/supabase-js";

import { supabase } from "@/lib/supabase/client";
import { requestFailure, withPatience } from "@/lib/supabase/request-tools";

import { afterRow, type FetchPage } from "./pull";
import { answerOfFailure, type SendChange } from "./push";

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

  return error ? requestFailure(status) : { ok: true, rows: data };
};

// An update of the one row that has this key, answered with the row as the
// server then has it. The library never sends a change a second time by
// itself: the push does, at its next run, if the answer was lost.
export const sendChangeToServer: SendChange = async ({ table, key, values, columns }) => {
  const patience = withPatience();
  const { data, error, status } = await server.from(table).update(values).match(key).select(columns.join(", ")).abortSignal(patience.signal);
  patience.done();

  return error ? answerOfFailure(status, error) : { ok: true, rows: data };
};
