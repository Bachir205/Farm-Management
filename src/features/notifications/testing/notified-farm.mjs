// For the tests of what the server tells people: a farm with its owner and a worker,
// their phones, and a clock that the test moves. The database is a real Postgres in
// memory with the migrations. Nothing is ever sent: what would go to Expo is read, or
// answered by the test.
import { asRole, asUser, userA, userB } from "../../../../supabase/tests/server-database.mjs";
import { createFarm, done, join, newServer } from "../../../lib/sync/testing/phone-and-server.mjs";

export const owner = userA;
export const worker = userB;

export async function notifiedFarm({ from = "2026-12-14T08:00:00Z", server = null, name = "Keur Samba" } = {}) {
  const database = server ?? (await newServer());
  const farm = await createFarm(database, owner, name);
  await join(database, owner, farm, worker, "Moussa");

  const as = (person, sql, values = []) => asUser(database, person, () => database.query(sql, values));
  // As the API answers: every day and every moment as text.
  const sender = async (sql, values = []) =>
    (
      await done(
        await asRole(database, "service_role", null, () =>
          database.query(`select coalesce(json_agg(answer), '[]'::json) as rows from (${sql}) answer`, values),
        ),
      )
    ).rows[0].rows;
  const all = async (sql, values = []) => (await database.query(sql, values)).rows;

  // The clock of the test: the last moment at which something was done.
  let clock = from;

  // As if everybody had been looked at last at this moment.
  const startAt = (moment) => {
    clock = moment;
    return database.query("update private.notification_people set looked_at = $1, next_at = $1, slot = null", [moment]);
  };

  // Whoever joined or chose something else since is waiting to be looked at, from the moment
  // they did: that is by the database's own clock, which is not the one of the test.
  const tick = async (moment) => {
    await database.query(
      `update private.notification_people set next_at = least($1::timestamptz, $2::timestamptz), looked_at = least(looked_at, $1::timestamptz)
       where slot is null`,
      [moment, clock],
    );
    clock = moment;
    await database.query("select private.notifications_tick($1::timestamptz, '1 hour')", [moment]);
  };
  // Every minute between two moments would take long: the tests name the ones that matter.
  const ticks = async (...moments) => {
    for (const moment of moments) await tick(moment);
  };

  // A phone of a person, registered in this farm. Gives its registration.
  const phone = async (person, { device = "phone", language = "en", farmId = farm, ...values } = {}) => {
    const row = {
      user_id: person,
      farm_id: farmId,
      device_id: device,
      token: `token-${person.slice(0, 1)}-${device}`,
      platform: "android",
      language,
      app_level: 2,
      ...values,
    };
    const columns = Object.keys(row);
    const added = await done(
      await as(
        person,
        `insert into public.push_tokens (${columns.join(", ")}) values (${columns.map((_, index) => `$${index + 1}`).join(", ")}) returning id`,
        Object.values(row),
      ),
    );
    return added.rows[0].id;
  };

  // `moment` is when they choose, where nothing else was done at it yet.
  const prefer = async (person, values, farmId = farm, moment = clock) => {
    clock = moment;
    const row = { farm_id: farmId, user_id: person, ...values };
    const columns = Object.keys(row);
    await done(
      await as(
        person,
        `insert into public.notification_preferences (${columns.join(", ")}) values (${columns.map((_, index) => `$${index + 1}`).join(", ")})
         on conflict (farm_id, user_id) do update set ${columns.map((column) => `${column} = excluded.${column}`).join(", ")}`,
        Object.values(row),
      ),
    );
  };

  // What a person was told, in a few words: "critical feed empty", with what became of it.
  const told = async (person, where = "true") =>
    (
      await all(
        `select kind, stage, priority, day::text as day, details::jsonb as details, read_at, resolved_at, item_key from public.notifications
         where user_id = $1 and farm_id = $2 and ${where} order by created_at, item_key, stage`,
        [person, farm],
      )
    ).map((row) => ({ ...row, words: `${row.priority} ${row.kind} ${row.stage}${row.resolved_at ? ", over" : ""}${row.read_at ? ", read" : ""}` }));
  const toldWords = async (person, where) => (await told(person, where)).map((row) => row.words);

  // What goes out at a moment, as the function that sends is handed it: "owner critical feed empty".
  const claim = async (moment, most = 500) => {
    clock = moment;
    return sender("select * from public.claim_notification_deliveries($1, $2)", [most, moment]);
  };
  const settle = (results, moment) => sender("select public.settle_notification_deliveries($1::jsonb, $2)", [JSON.stringify(results), moment]);
  const names = { [owner]: "owner", [worker]: "worker" };
  const goesOut = async (moment) => {
    const jobs = await claim(moment);
    await settle(
      jobs.map((job) => ({ delivery: job.delivery, ticket: `ticket-${job.delivery}` })),
      moment,
    );
    return jobs.map((job) => `${names[job.person] ?? job.person} ${job.priority} ${job.kind} ${job.stage}`);
  };
  const deliveries = (where = "true") => all(`select * from private.notification_deliveries where ${where} order by id`);

  return {
    server: database,
    farm,
    as,
    sender,
    all,
    startAt: () => startAt(from),
    startFrom: startAt,
    tick,
    ticks,
    phone,
    prefer,
    told,
    toldWords,
    claim,
    settle,
    goesOut,
    deliveries,
  };
}
