// Is the server there? A phone in a field often tries to send with no
// connection at all. A change that fails then may have arrived, for all the
// phone can tell: a request that never left looks the same as one whose answer
// was lost. If someone else changes the same row before the phone is back, the
// person would be asked to settle something that never happened.
//
// So when the server has not answered for a moment, a reading of the row goes
// first. If that brings no answer the change is not sent, and the push knows
// that it certainly did not arrive.
import type { ChangeAnswer, ChangeRequest, SendChange } from "./push.ts";

// How long one answer of the server says that the next request will reach it.
const heardLately = 5_000;

// What stands on the server can settle the request already: a row that is
// there is not made again, and a change for another version of it changes
// nothing. Sent all the same, only its answer could be lost. A tick has rules
// of its own on the server, and a row that is not there is the server's to
// judge.
function changesNothing({ action, version, check }: ChangeRequest, reading: ChangeAnswer): boolean {
  if (check || !reading.ok || !Array.isArray(reading.rows) || reading.rows.length !== 1) {
    return false;
  }
  return action === "add" || (version !== undefined && reading.rows[0]?.updated_at !== version);
}

export function withConnectionCheck(send: SendChange, now: () => number = Date.now): SendChange {
  let lastHeard: number | null = null;
  const sendAndNote: SendChange = async (request) => {
    const answer = await send(request);
    lastHeard = !answer.ok && "error" in answer ? null : now();
    return answer;
  };

  return async (request) => {
    // The clock of the phone can be set back in the meantime.
    const since = lastHeard === null ? null : Math.abs(now() - lastHeard);
    if (request.action !== "read" && (since === null || since > heardLately)) {
      const { table, key, columns } = request;
      const reading = await sendAndNote({ action: "read", table, key, columns, values: {} });
      if (!reading.ok && "error" in reading) {
        return { ...reading, nothingDone: true };
      }
      if (changesNothing(request, reading)) {
        return { ok: true, rows: [] };
      }
    }
    return sendAndNote(request);
  };
}
