// Checks the database migrations against a throwaway in-memory Postgres (PGlite):
// privileges, constraints, row level security, invitations and the names of
// members, prices that only the owner sees, a migration that arrives on a
// project with rows, the sync push/pull path, the family tree query, the feed
// with its costs that only the owner sees, the equipment, the cleaning, the
// supplies and the washing of the sheep, who did what, the health events, the
// money of the farm that is the owner's alone, the matings, and what each person
// is told and chooses to be told.
// Run with: node supabase/tests/migrations.test.mjs
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  applyMigration,
  asRole,
  asUser,
  createDatabase,
  listMigrationFiles,
  migrationsFolder,
  projectDefaults,
  splitStatements,
  userA,
  userB,
  userC,
  userD,
} from "./server-database.mjs";

let failures = 0;
function check(label, condition, detail = "") {
  if (!condition) {
    failures += 1;
  }
  console.log(`${condition ? "PASS" : "FAIL"}  ${label}${detail ? `  [${detail}]` : ""}`);
}
function expectOk(label, outcome) {
  check(label, outcome.ok, outcome.ok ? "" : outcome.error);
  return outcome.result;
}
function expectError(label, outcome, messagePart) {
  const matches = !outcome.ok && outcome.error.toLowerCase().includes(messagePart.toLowerCase());
  check(label, matches, outcome.ok ? "unexpectedly succeeded" : outcome.error);
}

async function insertSheep(db, row) {
  const columns = Object.keys(row);
  const placeholders = columns.map((_, index) => `$${index + 1}`);
  const inserted = await db.query(`insert into public.sheep (${columns.join(", ")}) values (${placeholders.join(", ")}) returning *`, Object.values(row));
  return inserted.rows[0];
}

// Access ---------------------------------------------------------------------
const apiRoles = ["anon", "authenticated", "service_role"];
// The schemas the migrations own. The API only exposes the first one.
const apiSchema = "public";
const privateSchema = "private";
const ownSchemas = [apiSchema, privateSchema];

// What each API role may do on each table once the migrations have run. Row
// Level Security then decides on which rows. A role that is not listed has no
// access, and a table that is not listed fails: every new table states its access.
const expectedTableAccess = {
  "private.care_reviews": {},
  "private.care_reports": {},
  "private.sale_decisions": {},
  "private.pedigree_revisions": {},
  "private.withdrawn_sales": {},
  "public.push_tokens": { authenticated: ["delete", "insert", "select", "update"] },
  "public.farms": { authenticated: ["insert", "select", "update"] },
  "public.farm_members": { authenticated: ["select"] },
  "public.farm_invites": { authenticated: ["delete", "insert", "select"] },
  "public.sheep": { authenticated: ["insert", "select", "update"] },
  "public.sheep_weight_records": { authenticated: ["insert", "select", "update"] },
  "public.sheep_prices": { authenticated: ["insert", "select", "update"] },
  "public.feed_items": { authenticated: ["insert", "select", "update"] },
  "public.feed_movements": { authenticated: ["insert", "select", "update"] },
  "public.feed_purchase_costs": { authenticated: ["insert", "select", "update"] },
  "public.feed_rounds": { authenticated: ["insert", "select", "update"] },
  "public.feed_round_items": { authenticated: ["insert", "select", "update"] },
  "public.sheep_health_records": { authenticated: ["insert", "select", "update"] },
  "public.sheep_matings": { authenticated: ["insert", "select", "update"] },
  "public.farm_tasks": { authenticated: ["insert", "select", "update"] },
  "public.farm_task_animals": { authenticated: ["insert", "select", "update"] },
  "public.upkeep_items": { authenticated: ["insert", "select", "update"] },
  "public.upkeep_records": { authenticated: ["insert", "select", "update"] },
  "public.upkeep_item_animals": { authenticated: ["insert", "select", "update"] },
  "public.sheep_washes": { authenticated: ["insert", "select", "update"] },
  "public.finance_entries": { authenticated: ["insert", "select", "update"] },
  "public.notification_preferences": { authenticated: ["insert", "select", "update"] },
  "public.notifications": { authenticated: ["select"] },
  "private.notification_people": {},
  "private.farm_changes": {},
  "private.notification_alerts": {},
  "private.notification_deliveries": {},
  "private.notification_failures": {},
  "private.notification_state": {},
  // A view of the feedings and the supplies together, for the functions of the farm alone.
  "private.stock_movements": {},
};
// Single columns a role may write without having the whole table.
const expectedColumnAccess = [
  "authenticated may update public.farm_members.deleted_at",
  "authenticated may update public.farm_members.name",
  "authenticated may update public.notifications.dismissed_at",
  "authenticated may update public.notifications.opened_at",
  "authenticated may update public.notifications.read_at",
];
// What 0041 to 0047 add to rows that were there before: it says nothing else of them.
const addedSince0041 = ["on_hand", "happened_at", "animals", "planned_item_id", "planned_act", "plan_id", "asked_by", "planned_after", "notes_by"];
// Roles that may call each function. Nobody calls a trigger function directly.
const expectedFunctionCallers = {
  "private.identify_sale()": [],
  "private.register_sale()": [],
  "private.check_price_decision()": [],
  "private.keep_checked_care()": [],
  "private.hear_care_report()": [],
  "private.keep_review_dates()": [],
  "private.care_plan(date, date, date)": [],
  "private.reconcile_checklist()": [],
  "public.apply_task_check(jsonb)": ["authenticated"],
  "private.check_pedigree()": [],
  "private.require_sale()": [],
  "private.withdraw_sale()": [],
  "private.release_push_token()": [],
  "private.reminder_items(uuid, date, integer)": [],
  "public.daily_reminders()": ["service_role"],
  "public.retire_push_token(uuid, text)": ["service_role"],
  "public.set_updated_at()": [],
  "public.add_owner_as_member()": [],
  "private.is_farm_member(uuid)": ["authenticated"],
  "private.is_farm_owner(uuid)": ["authenticated"],
  "public.accept_farm_invite(text)": ["authenticated"],
  "public.check_sheep_parents()": [],
  "public.sheep_ancestors(uuid, integer)": ["authenticated"],
  "public.check_sheep_mating()": [],
  "private.sign_work()": [],
  "private.sign_feeding()": [],
  "private.notes_of(uuid, uuid, text)": [],
  "private.with_note(uuid, uuid, text, uuid, text)": [],
  "private.without_note(uuid, uuid, text, uuid, text)": [],
  "private.with_ids(text, text)": [],
  "private.word_in(text)": [],
  "private.carry_washes()": [],
  "private.turned_urgent(text, jsonb, jsonb)": [],
  "private.made_urgent(uuid, uuid)": [],
  "private.summary_of(text, jsonb)": [],
  "private.things_in(uuid[])": [],
  "private.follow_tasks(uuid, timestamp with time zone, uuid)": [],
  "private.check_again(uuid, uuid, timestamp with time zone, boolean, jsonb)": [],
  "private.call_off(uuid, boolean, timestamp with time zone)": [],
  "private.comes_at(notifications, boolean, text, text, text)": [],
  "private.is_out(uuid, timestamp with time zone)": [],
  "private.summary_moment(date, text, text)": [],
  "private.takes_the_place()": [],
  "private.sum_up_lists()": [],
  "private.with_amounts(uuid, text, date)": [],
  "private.seen_then(uuid, date, numeric, numeric)": [],
  "private.count_as_seen()": [],
  "private.bought_after_all()": [],
  "private.stock_left(uuid, uuid, jsonb)": [],
  "private.with_animals(text, text)": [],
  "private.with_entries(text, text)": [],
  "private.planned_once()": [],
  "private.turn_of(uuid, uuid, date, integer, date, date)": [],
  "private.turn_ended(uuid)": [],
  "private.is_undone(farm_tasks)": [],
  "private.end_plan()": [],
  "private.was_done()": [],
  "private.not_done()": [],
  "private.notes_text(jsonb)": [],
  "private.notes_in(text, text, uuid)": [],
  "private.add_notes(jsonb, jsonb)": [],
  "private.sign_notes()": [],
  "private.mating_day_said()": [],
  "private.counted_anew()": [],
  "private.check_noted_day()": [],
  "private.check_birth()": [],
  "private.are_standing_terms(uuid, uuid, uuid)": [],
  "private.settle_payment()": [],
  "private.keep_due()": [],
  "private.following_id(uuid)": [],
  "private.following_day(date, integer, date)": [],
  "private.follow_on()": [],
  "private.known_zone(text)": [],
  "private.after_quiet(timestamp with time zone, text, text, text)": [],
  "private.people_to_tell(uuid, uuid)": [],
  "private.money_owed(uuid, date)": [],
  "private.is_task_of(farm_tasks, uuid)": [],
  "private.reminder_key(farm_tasks)": [],
  "private.notice_stage(text, text, date, date, boolean)": [],
  "private.notice_priority(text, text, date, date, boolean)": [],
  "private.notice_category(text)": [],
  "private.items_of(uuid, date)": [],
  "private.things_to_tell(uuid, uuid, date, boolean, jsonb)": [],
  "private.send_out(uuid, timestamp with time zone, integer)": [],
  "private.note_told(uuid[], timestamp with time zone)": [],
  "private.alert(uuid, uuid, uuid[], timestamp with time zone)": [],
  "private.write_down(uuid, uuid, jsonb, boolean, timestamp with time zone)": [],
  "private.tell(uuid, uuid, text, date, timestamp with time zone, jsonb)": [],
  "private.look_again(uuid, jsonb, timestamp with time zone)": [],
  "private.remind_of_tasks(timestamp with time zone)": [],
  "private.note_failure(text, uuid, text)": [],
  "private.next_summary(uuid, uuid, timestamp with time zone)": [],
  "private.call_sender()": [],
  "private.notifications_tick(timestamp with time zone, interval)": [],
  "private.notifications_clean(timestamp with time zone)": [],
  "private.settle_failed_deliveries(jsonb, text, timestamp with time zone)": [],
  "private.note_change()": [],
  "private.plan_again()": [],
  "public.release_phone(text)": ["authenticated"],
  "public.claim_notification_deliveries(integer, timestamp with time zone)": ["service_role"],
  "public.settle_notification_deliveries(jsonb, timestamp with time zone)": ["service_role"],
  "public.claim_notification_receipts(integer, timestamp with time zone)": ["service_role"],
  "public.settle_notification_receipts(jsonb, timestamp with time zone)": ["service_role"],
  "public.notification_health(timestamp with time zone)": ["service_role"],
};
// Functions that run with the rights of their owner and that the app itself
// calls, so they stay in the schema the API exposes. Any other function of
// that kind belongs in the private schema.
const ownerRightsFunctionsInTheApi = [
  "public.accept_farm_invite(text)",
  "public.claim_notification_deliveries(integer, timestamp with time zone)",
  "public.claim_notification_receipts(integer, timestamp with time zone)",
  "public.daily_reminders()",
  "public.notification_health(timestamp with time zone)",
  "public.release_phone(text)",
  "public.retire_push_token(uuid, text)",
  "public.settle_notification_deliveries(jsonb, timestamp with time zone)",
  "public.settle_notification_receipts(jsonb, timestamp with time zone)",
];

const sameList = (first, second) => first.length === second.length && first.every((item, index) => item === second[index]);

// Compares the privileges the database really holds with the lists above.
async function checkAccess(db, projectKind) {
  const version = await db.query("select current_setting('server_version_num')::int as number");
  // MAINTAIN exists since Postgres 17.
  const tablePrivileges = ["select", "insert", "update", "delete", "truncate", "references", "trigger"];
  if (version.rows[0].number >= 170000) {
    tablePrivileges.push("maintain");
  }

  const tables = await db.query(
    `select n.nspname || '.' || c.relname as table_name, c.relrowsecurity as row_security, c.relkind as kind, r.role_name,
            array(
              select p.privilege from unnest($2::text[]) as p(privilege)
              where has_table_privilege(r.role_name, c.oid, p.privilege)
              order by p.privilege
            ) as privileges
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
     cross join unnest($1::text[]) as r(role_name)
     where n.nspname = any($3::text[]) and c.relkind in ('r', 'p', 'v', 'm')
     order by 1, r.role_name`,
    [apiRoles, tablePrivileges, ownSchemas],
  );
  const tableNames = [...new Set(tables.rows.map((row) => row.table_name))];
  for (const tableName of tableNames) {
    const expected = expectedTableAccess[tableName];
    const rows = tables.rows.filter((row) => row.table_name === tableName);
    const differences = rows
      .filter((row) => !sameList(row.privileges, expected?.[row.role_name] ?? []))
      .map((row) => `${row.role_name} has [${row.privileges.join(", ")}], expected [${(expected?.[row.role_name] ?? []).join(", ")}]`);
    check(
      `${projectKind} project: access to ${tableName} is exactly what the app uses`,
      expected !== undefined && differences.length === 0,
      expected === undefined ? "this table is missing from expectedTableAccess" : differences.join(" ; "),
    );
  }
  const missingTables = Object.keys(expectedTableAccess).filter((tableName) => !tableNames.includes(tableName));
  check(`${projectKind} project: every expected table exists`, missingTables.length === 0, missingTables.join(", "));
  // A view has no rows of its own, and nobody may read one: that is checked above.
  const isView = (row) => row.kind === "v" && row.table_name.startsWith("private.");
  const unprotected = [...new Set(tables.rows.filter((row) => !row.row_security && !isView(row)).map((row) => row.table_name))];
  check(`${projectKind} project: every table has row level security`, unprotected.length === 0, unprotected.join(", "));

  const columns = await db.query(
    `select r.role_name || ' may ' || p.privilege || ' ' || n.nspname || '.' || c.relname || '.' || a.attname as rule
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
     join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
     cross join unnest($1::text[]) as r(role_name)
     cross join unnest(array['select', 'insert', 'update', 'references']) as p(privilege)
     where n.nspname = any($2::text[]) and c.relkind in ('r', 'p', 'v', 'm')
       and has_column_privilege(r.role_name, c.oid, a.attnum, p.privilege)
       and not has_table_privilege(r.role_name, c.oid, p.privilege)
     order by 1`,
    [apiRoles, ownSchemas],
  );
  const columnRules = columns.rows.map((row) => row.rule);
  check(
    `${projectKind} project: single-column access is exactly what the app uses`,
    sameList(columnRules, [...expectedColumnAccess].sort()),
    columnRules.join(" ; ") || "none",
  );

  const functions = await db.query(
    `select n.nspname as schema_name,
            n.nspname || '.' || p.proname || '(' || oidvectortypes(p.proargtypes) || ')' as signature,
            p.prosecdef as runs_with_owner_rights,
            exists (
              select 1 from unnest(coalesce(p.proconfig, '{}')) as setting where setting like 'search_path=%'
            ) as sets_search_path,
            array(
              select r.role_name from unnest($1::text[]) as r(role_name)
              where has_function_privilege(r.role_name, p.oid, 'execute')
              order by r.role_name
            ) as callers,
            p.prosrc as source
     from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = any($2::text[])
     order by 2`,
    [apiRoles, ownSchemas],
  );
  for (const row of functions.rows) {
    const expected = expectedFunctionCallers[row.signature];
    check(
      `${projectKind} project: ${row.signature} can be called by the right roles only`,
      expected !== undefined && sameList(row.callers, expected),
      expected === undefined
        ? "this function is missing from expectedFunctionCallers"
        : `callers [${row.callers.join(", ")}], expected [${expected.join(", ")}]`,
    );
  }
  const signatures = functions.rows.map((row) => row.signature);
  const missingFunctions = Object.keys(expectedFunctionCallers).filter((signature) => !signatures.includes(signature));
  check(`${projectKind} project: every expected function exists`, missingFunctions.length === 0, missingFunctions.join(", "));

  // Supabase refuses a change or a removal without a WHERE to whoever comes through its API
  // (safeupdate), also inside a function. The Postgres in memory does not.
  const changesEveryRow = functions.rows.flatMap(({ signature, source }) =>
    source
      .replace(/--.*$/gm, "")
      .split(";")
      .flatMap((statement) =>
        [...statement.matchAll(/(?<!\b(?:for|do)\s)\b(?:update\s+(?!set\b)|delete\s+from\s+)[\w."]+/gi)]
          .filter(({ index }) => !/\bwhere\b/i.test(statement.slice(index)))
          .map(([what]) => `${signature}: ${what}`),
      ),
  );
  check(`${projectKind} project: no function changes or removes every row of a table`, changesEveryRow.length === 0, changesEveryRow.join(" ; "));

  // The two rules the Supabase Security Advisor checks on functions.
  const withoutSearchPath = functions.rows.filter((row) => !row.sets_search_path).map((row) => row.signature);
  check(`${projectKind} project: every function sets its search_path`, withoutSearchPath.length === 0, withoutSearchPath.join(", "));
  const ownerRightsInTheApi = functions.rows
    .filter((row) => row.schema_name === apiSchema && row.runs_with_owner_rights && row.callers.length > 0)
    .map((row) => row.signature);
  check(
    `${projectKind} project: the API only offers the intended functions that run with their owner's rights`,
    sameList(ownerRightsInTheApi, [...ownerRightsFunctionsInTheApi].sort()),
    ownerRightsInTheApi.join(", ") || "none",
  );

  const privateSchemaAccess = await db.query(
    `select r.role_name || ' has ' || p.privilege as rule
     from unnest($1::text[]) as r(role_name)
     cross join unnest(array['usage', 'create']) as p(privilege)
     where has_schema_privilege(r.role_name, $2, p.privilege)
     order by 1`,
    [apiRoles, privateSchema],
  );
  check(
    `${projectKind} project: no API role can use the private schema`,
    privateSchemaAccess.rows.length === 0,
    privateSchemaAccess.rows.map((row) => row.rule).join(" ; "),
  );
}

// ---------------------------------------------------------------------------
const migrationFiles = listMigrationFiles();
console.log(`Applying ${migrationFiles.length} migrations from ${migrationsFolder}\n`);

// The migrations must leave the same access whatever the project grants by default.
for (const projectKind of ["older", "bare"]) {
  const otherDatabase = await createDatabase(migrationFiles, projectDefaults[projectKind]);
  await checkAccess(otherDatabase, projectKind);
  await otherDatabase.close();
}

// The hosted project already had the first three migrations, and maybe rows,
// when the fourth one arrived. It must apply on top of them and keep them.
{
  const firstLater = migrationFiles.findIndex((file) => path.basename(file).startsWith("0004_"));
  const earlier = await createDatabase(migrationFiles.slice(0, firstLater), projectDefaults.current);
  const oldInviteSql = "insert into public.farm_invites (farm_id) values ($1) returning code";
  const oldFarm = await asUser(earlier, userA, async () => (await earlier.query("insert into public.farms (name) values ('Ferme A') returning id")).rows[0]);
  const usedCode = await asUser(earlier, userA, async () => (await earlier.query(oldInviteSql, [oldFarm.result?.id])).rows[0]);
  const joinedBefore = await asUser(earlier, userB, () => earlier.query("select public.accept_farm_invite($1)", [usedCode.result?.code]));
  const waitingCode = await asUser(earlier, userA, async () => (await earlier.query(oldInviteSql, [oldFarm.result?.id])).rows[0]);
  // Animals as they were before 0005, with their prices among their own columns: one bought and
  // sold, one without a price, one bought and then marked as deleted.
  const oldSheepSql =
    "insert into public.sheep (farm_id, tag_number, sex, purchase_price, sale_price, deleted_at) values ($1, $2, 'female', $3, $4, $5) returning id";
  const oldSheep = (tag, purchasePrice, salePrice, deletedAt) =>
    asUser(earlier, userA, async () => (await earlier.query(oldSheepSql, [oldFarm.result?.id, tag, purchasePrice, salePrice, deletedAt])).rows[0]);
  const soldSheep = await oldSheep("P-1", 150000, 210000.5, null);
  await earlier.query("update public.sheep set status='sold',sale_date=current_date where id=$1", [soldSheep.result.id]);
  const sheepWithoutPrice = await oldSheep("P-2", null, null, null);
  const deletedSheep = await oldSheep("P-3", 90000, null, new Date().toISOString());
  const rowsBefore = [oldFarm, usedCode, joinedBefore, waitingCode, soldSheep, sheepWithoutPrice, deletedSheep];
  check(
    "before the later migrations: a farm, a worker, a code that waits and animals with prices",
    rowsBefore.every((outcome) => outcome.ok),
    rowsBefore
      .map((outcome) => outcome.error)
      .filter(Boolean)
      .join(" ; "),
  );

  let applied = { ok: true };
  try {
    for (const migrationFile of migrationFiles.slice(firstLater)) {
      await applyMigration(earlier, migrationFile);
    }
  } catch (error) {
    applied = { ok: false, error: error.message };
  }
  expectOk("the later migrations apply on a project that already has rows", applied);

  // A migration that failed leaves nothing to look at.
  if (applied.ok) {
    const oldInvites = await earlier.query("select member_name from public.farm_invites");
    check(
      "codes made before get a plain name",
      oldInvites.rows.length === 2 && oldInvites.rows.every((row) => row.member_name === "Worker"),
      JSON.stringify(oldInvites.rows.map((row) => row.member_name)),
    );
    const oldMembers = await earlier.query("select role, name from public.farm_members order by role");
    check(
      "the owner and the worker who joined before are kept, without a name",
      oldMembers.rows.length === 2 && oldMembers.rows.every((row) => row.name === null),
      JSON.stringify(oldMembers.rows.map((row) => `${row.role}:${row.name}`)),
    );
    expectOk(
      "a code made before still lets someone join",
      await asUser(earlier, userC, () => earlier.query("select public.accept_farm_invite($1)", [waitingCode.result?.code])),
    );
    const lateJoiner = await earlier.query("select name from public.farm_members where user_id = $1", [userC]);
    check("under that plain name", lateJoiner.rows[0]?.name === "Worker", String(lateJoiner.rows[0]?.name));

    // 0005: the prices leave the animals for a table of the owner.
    const movedPrices = await earlier.query(
      "select sheep_id, purchase_price::float8 as purchase_price, sale_price::float8 as sale_price from public.sheep_prices order by purchase_price desc",
    );
    const [firstMoved, secondMoved] = movedPrices.rows;
    check(
      "the prices entered before are kept, also the one of an animal marked as deleted",
      movedPrices.rows.length === 2 &&
        firstMoved.sheep_id === soldSheep.result?.id &&
        firstMoved.purchase_price === 150000 &&
        firstMoved.sale_price === 210000.5 &&
        secondMoved.sheep_id === deletedSheep.result?.id &&
        secondMoved.purchase_price === 90000 &&
        secondMoved.sale_price === null,
      JSON.stringify(movedPrices.rows.map((row) => `${row.purchase_price}/${row.sale_price}`)),
    );
    check("an animal without a price gets no row", !movedPrices.rows.some((row) => row.sheep_id === sheepWithoutPrice.result?.id));
    const moneyAndDates = await earlier.query(
      `select column_name from information_schema.columns
       where table_schema = 'public' and table_name = 'sheep'
         and column_name in ('purchase_price', 'sale_price', 'purchase_date', 'sale_date')
       order by 1`,
    );
    check(
      "the animals keep their dates and no longer carry a price",
      moneyAndDates.rows.map((row) => row.column_name).join(",") === "purchase_date,sale_date",
      moneyAndDates.rows.map((row) => row.column_name).join(","),
    );
    const pricesForTheOwner = await asUser(earlier, userA, () => earlier.query("select sheep_id from public.sheep_prices"));
    const pricesForTheWorker = await asUser(earlier, userB, () => earlier.query("select sheep_id from public.sheep_prices"));
    check(
      "the owner reads them, the worker who was already there reads none",
      pricesForTheOwner.result?.rows.length === 2 && pricesForTheWorker.result?.rows.length === 0,
      `owner ${pricesForTheOwner.result?.rows.length ?? pricesForTheOwner.error}, worker ${pricesForTheWorker.result?.rows.length ?? pricesForTheWorker.error}`,
    );
  }
  await earlier.close();
}

// Everything below runs on a project with the current Supabase defaults.
const db = await createDatabase(migrationFiles, projectDefaults.current);
await checkAccess(db, "current");

expectError(
  "a visitor who is not signed in cannot even query farms",
  await asRole(db, "anon", null, () => db.query("select * from public.farms")),
  "permission denied",
);
expectError(
  "a visitor who is not signed in cannot query sheep",
  await asRole(db, "anon", null, () => db.query("select * from public.sheep")),
  "permission denied",
);

// The membership tests serve the policies. Nobody can call them by name.
expectError(
  "a signed-in user cannot call a membership test by name",
  await asUser(db, userA, () => db.query("select private.is_farm_member($1)", [userA])),
  "permission denied for schema private",
);
expectError(
  "the membership tests are gone from the schema the API exposes",
  await asUser(db, userA, () => db.query("select public.is_farm_member($1)", [userA])),
  "does not exist",
);

const farm = expectOk(
  "owner creates a farm and gets the row back",
  await asUser(db, userA, async () => (await db.query("insert into public.farms (name) values ('Ferme A') returning *")).rows[0]),
);
const ownerMembership = await db.query("select role from public.farm_members where farm_id = $1 and user_id = $2", [farm.id, userA]);
check("owner is added as a member automatically", ownerMembership.rows[0]?.role === "owner");

const ram = expectOk(
  "first sheep with unknown parents is accepted",
  await asUser(db, userA, () => insertSheep(db, { farm_id: farm.id, tag_number: "0001", sex: "male" })),
);
const ewe = expectOk(
  "second sheep with unknown parents is accepted",
  await asUser(db, userA, () => insertSheep(db, { farm_id: farm.id, tag_number: "0002", sex: "female" })),
);

// Server timestamp wins over a device timestamp.
const backdated = expectOk(
  "insert with a device timestamp is accepted",
  await asUser(db, userA, () => insertSheep(db, { farm_id: farm.id, tag_number: "0003", sex: "female", updated_at: "2000-01-01T00:00:00Z" })),
);
check("updated_at is set by the server on insert", new Date(backdated.updated_at).getFullYear() > 2020, String(backdated.updated_at));

// A lamb and its new parents in one request, lamb listed first.
const lambId = "11111111-0000-4000-8000-000000000001";
const newSireId = "11111111-0000-4000-8000-000000000002";
const newDamId = "11111111-0000-4000-8000-000000000003";
expectOk(
  "lamb and its new parents sync in one request, in any order",
  await asUser(db, userA, () =>
    db.query(
      `insert into public.sheep (id, farm_id, tag_number, sex, sire_id, dam_id) values
         ($1, $4, '0010', 'female', $2, $3),
         ($2, $4, '0011', 'male', null, null),
         ($3, $4, '0012', 'female', null, null)`,
      [lambId, newSireId, newDamId, farm.id],
    ),
  ),
);

expectError(
  "sire must be male",
  await asUser(db, userA, () => insertSheep(db, { farm_id: farm.id, tag_number: "0020", sex: "male", sire_id: ewe.id })),
  "sire must be a male",
);
expectError(
  "dam must be female",
  await asUser(db, userA, () => insertSheep(db, { farm_id: farm.id, tag_number: "0021", sex: "male", dam_id: ram.id })),
  "dam must be a female",
);
expectError(
  "sire and dam cannot be the same animal",
  await asUser(db, userA, () => insertSheep(db, { farm_id: farm.id, tag_number: "0022", sex: "male", sire_id: ram.id, dam_id: ram.id })),
  "sheep_sire_not_dam",
);
expectError(
  "an animal cannot be its own sire",
  await asUser(db, userA, () => db.query("update public.sheep set sire_id = id where id = $1", [ram.id])),
  "sheep_sire_not_self",
);
expectError(
  "an animal with offspring cannot change sex",
  await asUser(db, userA, () => db.query("update public.sheep set sex = 'female' where id = $1", [newSireId])),
  "cannot change sex or farm",
);

// Tag numbers and soft delete.
expectError(
  "duplicate tag number in the same farm is rejected",
  await asUser(db, userA, () => insertSheep(db, { farm_id: farm.id, tag_number: "0001", sex: "female" })),
  "sheep_tag_key",
);
expectOk("soft-deleting an animal works", await asUser(db, userA, () => db.query("update public.sheep set deleted_at = now() where id = $1", [backdated.id])));
expectOk(
  "the tag of a deleted animal can be used again",
  await asUser(db, userA, () => insertSheep(db, { farm_id: farm.id, tag_number: "0003", sex: "male" })),
);
expectError(
  "a hard delete is refused: rows are only ever marked as deleted",
  await asUser(db, userA, () => db.query("delete from public.sheep where id = $1", [ram.id])),
  "permission denied",
);

// Outsider.
const outsiderFarms = expectOk("outsider can query farms", await asUser(db, userB, () => db.query("select * from public.farms")));
check("outsider sees no farm", outsiderFarms.rows.length === 0);
const outsiderSheep = expectOk("outsider can query sheep", await asUser(db, userB, () => db.query("select * from public.sheep")));
check("outsider sees no sheep", outsiderSheep.rows.length === 0);
expectError(
  "outsider cannot add a sheep to the farm",
  await asUser(db, userB, () => insertSheep(db, { farm_id: farm.id, tag_number: "0099", sex: "male" })),
  "row-level security",
);

// Invitations. The owner names the person a code is for.
const inviteSql = "insert into public.farm_invites (farm_id, member_name) values ($1, $2) returning *";
expectError(
  "an invitation needs the name of the person it is for",
  await asUser(db, userA, () => db.query("insert into public.farm_invites (farm_id) values ($1)", [farm.id])),
  'null value in column "member_name"',
);
expectError(
  "an invitation with a blank name is refused",
  await asUser(db, userA, () => db.query(inviteSql, [farm.id, "   "])),
  "farm_invites_member_name_length",
);
expectError(
  "an invitation with a name of 61 characters is refused",
  await asUser(db, userA, () => db.query(inviteSql, [farm.id, "x".repeat(61)])),
  "farm_invites_member_name_length",
);
const invite = expectOk(
  "owner creates an invitation code for a worker",
  await asUser(db, userA, async () => (await db.query(inviteSql, [farm.id, "Mousa"])).rows[0]),
);
check("invitation code has 10 characters", invite.code.length === 10, invite.code);
check("the invitation keeps the name of the worker", invite.member_name === "Mousa", invite.member_name);
expectError(
  "anonymous visitor cannot accept an invitation",
  await asRole(db, "anon", null, () => db.query("select public.accept_farm_invite($1)", [invite.code])),
  "permission denied",
);
const accepted = expectOk(
  "worker accepts the invitation",
  await asUser(db, userB, async () => (await db.query("select public.accept_farm_invite($1) as farm_id", [invite.code.toLowerCase()])).rows[0]),
);
check("accepting returns the farm", accepted.farm_id === farm.id);
const membersSql = "select user_id, role, name from public.farm_members where farm_id = $1 and deleted_at is null";
const membersSeenByWorker = expectOk("worker reads the members of the farm", await asUser(db, userB, () => db.query(membersSql, [farm.id])));
const nameOf = (members, userId) => members.rows.find((member) => member.user_id === userId)?.name;
check(
  "the worker joined under the name of the invitation",
  membersSeenByWorker.rows.length === 2 && nameOf(membersSeenByWorker, userB) === "Mousa",
  JSON.stringify(membersSeenByWorker.rows.map((member) => `${member.role}:${member.name}`)),
);
check("the owner has no name", nameOf(membersSeenByWorker, userA) === null);

// The owner corrects the name of a worker. Nobody else changes a name.
const renameSql = "update public.farm_members set name = $3 where farm_id = $1 and user_id = $2";
const workerRenamesSelf = expectOk(
  "worker request to change their own name does not fail",
  await asUser(db, userB, () => db.query(renameSql, [farm.id, userB, "The boss"])),
);
check("a worker cannot change a name, not even their own", workerRenamesSelf.affectedRows === 0);
const outsiderRenames = expectOk(
  "outsider request to change a name does not fail",
  await asUser(db, userC, () => db.query(renameSql, [farm.id, userB, "Hacked"])),
);
check("an outsider cannot change a name", outsiderRenames.affectedRows === 0);
const ownerNamesSelf = expectOk(
  "owner request to name their own row does not fail",
  await asUser(db, userA, () => db.query(renameSql, [farm.id, userA, "The owner"])),
);
check("the owner's own row keeps no name", ownerNamesSelf.affectedRows === 0);
expectError("a worker cannot be given a blank name", await asUser(db, userA, () => db.query(renameSql, [farm.id, userB, "   "])), "farm_members_name_length");
expectError(
  "the owner cannot make a worker an owner",
  await asUser(db, userA, () => db.query("update public.farm_members set role = 'owner' where farm_id = $1 and user_id = $2", [farm.id, userB])),
  "permission denied",
);
const correction = expectOk("owner corrects the name of the worker", await asUser(db, userA, () => db.query(renameSql, [farm.id, userB, "Moussa"])));
check("the correction changes one row", correction.affectedRows === 1);
const membersAfterCorrection = await db.query(membersSql, [farm.id]);
check("the corrected name is stored", nameOf(membersAfterCorrection, userB) === "Moussa", String(nameOf(membersAfterCorrection, userB)));
const workerSheep = expectOk("worker can read sheep", await asUser(db, userB, () => db.query("select * from public.sheep")));
check("worker now sees the farm's sheep", workerSheep.rows.length > 0, `${workerSheep.rows.length} rows`);
expectOk("worker can add a sheep", await asUser(db, userB, () => insertSheep(db, { farm_id: farm.id, tag_number: "0050", sex: "female" })));
expectError(
  "an invitation code works only once",
  await asUser(db, userC, () => db.query("select public.accept_farm_invite($1)", [invite.code])),
  "not valid or has expired",
);
await db.query(
  "insert into public.farm_invites (farm_id, member_name, code, created_by, expires_at) values ($1, 'Late', 'EXPIRED001', $2, now() - interval '1 day')",
  [farm.id, userA],
);
expectError(
  "an expired invitation is rejected",
  await asUser(db, userC, () => db.query("select public.accept_farm_invite('EXPIRED001')")),
  "not valid or has expired",
);

// A code typed by someone who is already in the farm stays good for the person it was made for.
const acceptSql = "select public.accept_farm_invite($1) as farm_id";
const spareInvite = expectOk(
  "owner creates a code for a second worker",
  await asUser(db, userA, async () => (await db.query(inviteSql, [farm.id, "Awa"])).rows[0]),
);
const workerTypesSpare = expectOk(
  "a worker of the farm who types that code gets the farm back",
  await asUser(db, userB, async () => (await db.query(acceptSql, [spareInvite.code])).rows[0]),
);
const ownerTypesSpare = expectOk(
  "the owner who types that code gets the farm back",
  await asUser(db, userA, async () => (await db.query(acceptSql, [spareInvite.code])).rows[0]),
);
check("both get the id of their farm", workerTypesSpare?.farm_id === farm.id && ownerTypesSpare?.farm_id === farm.id);
const membersAfterSpare = await db.query(membersSql, [farm.id]);
const ownerAfterSpare = membersAfterSpare.rows.find((member) => member.user_id === userA);
const workerAfterSpare = membersAfterSpare.rows.find((member) => member.user_id === userB);
check(
  "neither of them changed role or name",
  membersAfterSpare.rows.length === 2 &&
    ownerAfterSpare?.role === "owner" &&
    ownerAfterSpare?.name === null &&
    workerAfterSpare?.role === "worker" &&
    workerAfterSpare?.name === "Moussa",
  JSON.stringify(membersAfterSpare.rows.map((member) => `${member.role}:${member.name}`)),
);
const spareAfterTries = await db.query("select accepted_at from public.farm_invites where id = $1", [spareInvite.id]);
check("the code was not used up", spareAfterTries.rows[0]?.accepted_at === null);
expectOk("the second worker joins with that code", await asUser(db, userD, () => db.query(acceptSql, [spareInvite.code])));
const membersWithSecondWorker = await db.query(membersSql, [farm.id]);
check("the second worker joined under their own name", nameOf(membersWithSecondWorker, userD) === "Awa");

const photos = await db.query("select * from storage.buckets where id = 'sheep-photos'");
check("photos are private and limited to 5 MiB", photos.rows[0]?.public === false && Number(photos.rows[0].file_size_limit) === 5242880);
const putPhoto = (user, path, bucket = "sheep-photos") => asUser(db, user, () => db.query("insert into storage.objects values ($1,$2)", [bucket, path]));
const photo = `${farm.id}/${ewe.id}.jpg`;
expectOk("worker uploads a photo", await putPhoto(userB, photo));
expectError("a non-member cannot upload", await putPhoto(userC, `${farm.id}/x.jpg`), "row-level security");
expectError("a malformed folder is denied without a cast error", await putPhoto(userB, "bad/path.jpg"), "row-level security");
expectError("the policy never opens another bucket", await putPhoto(userB, photo, "other"), "row-level security");
const readPhotos = (user) => asUser(db, user, () => db.query("select * from storage.objects"));
check("owner sees worker photos", (await readPhotos(userA)).result?.rows.length === 1);
check("strangers see no photos", (await readPhotos(userC)).result?.rows.length === 0);
expectError(
  "a member cannot move a photo outside the farm",
  await asUser(db, userA, () => db.query("update storage.objects set name='unscoped.jpg'")),
  "row-level security",
);
check("a stranger cannot delete a photo", (await asUser(db, userC, () => db.query("delete from storage.objects"))).result?.affectedRows === 0);
check("the owner can delete the photo", (await asUser(db, userA, () => db.query("delete from storage.objects"))).result?.affectedRows === 1);

const register = (who, forUser, farmId = farm.id) =>
  asUser(db, who, () =>
    db.query("insert into public.push_tokens(user_id,farm_id,device_id,token,platform) values ($1,$2,'phone',$3,'android') returning id", [
      forUser,
      farmId,
      `sample-${forUser}`,
    ]),
  );
expectError("a non-member cannot register", await register(userC, userC), "row-level security");
expectError("an owner cannot register a worker", await register(userA, userB), "row-level security");
expectOk("a member registers their phone", await register(userB, userB));
expectOk("the owner registers independently", await register(userA, userA));
const ownTokens = expectOk("worker reads registrations", await asUser(db, userB, () => db.query("select user_id from public.push_tokens")));
check("only their own", ownTokens.rows.length === 1 && ownTokens.rows[0].user_id === userB);
expectError(
  "a worker cannot transfer a registration",
  await asUser(db, userB, () => db.query("update public.push_tokens set user_id=$1", [userC])),
  "row-level security",
);
for (const action of ["delete from public.push_tokens", "update public.push_tokens set language='en'"]) {
  const result = expectOk(action, await asUser(db, userA, () => db.query(`${action} where user_id=$1`, [userB])));
  check("the owner cannot change the worker's registration", result.affectedRows === 0);
}
expectError(
  "a member cannot request the delivery list",
  await asUser(db, userA, () => db.query("select * from public.daily_reminders()")),
  "permission denied",
);
const emptyFeed = await db.query("insert into public.feed_items(farm_id,name,unit) values ($1,'Straw','kg') returning id", [farm.id]);
const deliveryList = () => asRole(db, "service_role", null, () => db.query("select * from public.daily_reminders()"));
const delivery = expectOk("only the job reads counts", await deliveryList());
// Nobody has counted it and nobody has bought any: what there is of it is not known, which is not "nothing".
check("nobody is told of a feed of which nothing was ever noted", delivery.rows.length === 0, JSON.stringify(delivery.rows));
await db.query("insert into public.feed_movements(farm_id,feed_item_id,kind,quantity,counted_after) values ($1,$2,'purchase',0,0)", [
  farm.id,
  emptyFeed.rows[0].id,
]);
const counted = expectOk("somebody counts it, and finds nothing", await deliveryList());
check("one reminder per device for empty feed", counted.rows.length === 2 && Number(counted.rows[0].feed) === 1);
// Worker limits.
const workerRename = expectOk(
  "worker rename request does not fail",
  await asUser(db, userB, () => db.query("update public.farms set name = 'Hacked' where id = $1", [farm.id])),
);
check("worker cannot rename the farm", workerRename.affectedRows === 0);
expectError("worker cannot create invitations", await asUser(db, userB, () => db.query(inviteSql, [farm.id, "A friend"])), "row-level security");
const workerRemovesOwner = expectOk(
  "worker membership update request does not fail",
  await asUser(db, userB, () => db.query("update public.farm_members set deleted_at = now() where farm_id = $1 and user_id = $2", [farm.id, userA])),
);
check("worker cannot remove the owner", workerRemovesOwner.affectedRows === 0);

// Owner limits on membership.
expectError(
  "nobody inserts a membership directly",
  await asUser(db, userA, () => db.query("insert into public.farm_members (farm_id, user_id) values ($1, $2)", [farm.id, userC])),
  "permission denied",
);
expectError(
  "owner cannot reassign a membership to another user",
  await asUser(db, userA, () => db.query("update public.farm_members set user_id = $2 where farm_id = $1 and user_id = $3", [farm.id, userC, userB])),
  "permission denied",
);
const ownerRemovesSelf = expectOk(
  "owner self-removal request does not fail",
  await asUser(db, userA, () => db.query("update public.farm_members set deleted_at = now() where farm_id = $1 and user_id = $2", [farm.id, userA])),
);
check("owner cannot remove their own membership", ownerRemovesSelf.affectedRows === 0);

// Removing and restoring a worker.
const removal = expectOk(
  "owner removes the worker",
  await asUser(db, userA, () => db.query("update public.farm_members set deleted_at = now() where farm_id = $1 and user_id = $2", [farm.id, userB])),
);
check("removal changes one row", removal.affectedRows === 1);
check("a removed worker receives nothing", (await deliveryList()).result?.rows.length === 1);
await db.query("delete from public.feed_movements where feed_item_id=$1", [emptyFeed.rows[0].id]);
await db.query("delete from public.feed_items where id=$1", [emptyFeed.rows[0].id]);
// Both have used the same phone, and the worker signed out of it without a connection.
const phonesOf = async () => (await db.query("select user_id from public.push_tokens order by user_id")).rows.map((row) => row.user_id);
expectOk("a phone that someone else has is released by its name", await asUser(db, userA, () => db.query("select public.release_phone('another')")));
check("which releases no other phone", (await phonesOf()).length === 2);
expectOk("the next person on a phone says so", await asUser(db, userA, () => db.query("select public.release_phone('phone')")));
check("it is no longer registered for the one who left, and still for them", JSON.stringify(await phonesOf()) === JSON.stringify([userA]));
expectOk("the owner unregisters", await asUser(db, userA, () => db.query("delete from public.push_tokens")));
const removedWorkerSheep = expectOk("removed worker can still query", await asUser(db, userB, () => db.query("select * from public.sheep")));
check("removed worker no longer sees sheep", removedWorkerSheep.rows.length === 0);
const removedWorkerMembership = expectOk(
  "removed worker reads own membership",
  await asUser(db, userB, () => db.query("select deleted_at from public.farm_members where user_id = $1", [userB])),
);
check("removed worker sees that the membership was removed", removedWorkerMembership.rows[0]?.deleted_at != null);
const secondInvite = expectOk(
  "owner invites the worker again, under another name",
  await asUser(db, userA, async () => (await db.query(inviteSql, [farm.id, "Moussa Diop"])).rows[0]),
);
expectOk("worker accepts the second invitation", await asUser(db, userB, () => db.query(acceptSql, [secondInvite.code])));
const restored = await db.query(
  "select count(*)::int as n, max(deleted_at) as deleted_at, max(name) as name from public.farm_members where farm_id = $1 and user_id = $2",
  [farm.id, userB],
);
check("membership is restored, not duplicated", restored.rows[0].n === 1 && restored.rows[0].deleted_at === null);
check("the restored worker has the name of the new invitation", restored.rows[0].name === "Moussa Diop", restored.rows[0].name);

// Weight records stay in the animal's farm.
const otherFarm = expectOk(
  "owner creates a second farm",
  await asUser(db, userA, async () => (await db.query("insert into public.farms (name) values ('Ferme B') returning *")).rows[0]),
);
expectOk(
  "weight record in the animal's farm is accepted",
  await asUser(db, userA, () => db.query("insert into public.sheep_weight_records (farm_id, sheep_id, weight_kg) values ($1, $2, 54.0)", [farm.id, ewe.id])),
);
expectError(
  "weight record pointing at another farm is rejected",
  await asUser(db, userA, () =>
    db.query("insert into public.sheep_weight_records (farm_id, sheep_id, weight_kg) values ($1, $2, 54.0)", [otherFarm.id, ewe.id]),
  ),
  "sheep_weight_records_sheep_fkey",
);

// Prices are for the owner of the farm only. The worker (userB) is a member again at this point.
const priceSql = `insert into public.sheep_prices (sheep_id, farm_id, purchase_price, sale_price, sale_id)
  values ($1,$2,$3,$4, (select sale_id from public.sheep where id=$1 and farm_id=$2)) returning *`;
// What a phone sends: the row again, whether the server already has it or not.
const pushPriceSql = `
  insert into public.sheep_prices (sheep_id, farm_id, purchase_price, sale_price, sale_id)
  values ($1, $2, $3, $4, (select sale_id from public.sheep where id=$1 and farm_id=$2))
  on conflict (sheep_id) do update set
    sale_id=excluded.sale_id,
    purchase_price = excluded.purchase_price,
    sale_price = excluded.sale_price,
    deleted_at = null
  returning purchase_price::float8 as purchase_price, sale_price::float8 as sale_price, updated_at`;
const bought = expectOk(
  "owner records what an animal cost",
  await asUser(db, userA, async () => (await db.query(priceSql, [ewe.id, farm.id, 150000, null])).rows[0]),
);
check(
  "the price is stored, dated by the server",
  Number(bought?.purchase_price) === 150000 && bought?.sale_price === null && new Date(bought?.updated_at).getFullYear() > 2020,
);
expectError("an animal has one row of prices, not two", await asUser(db, userA, () => db.query(priceSql, [ewe.id, farm.id, 1, 1])), "sheep_prices_pkey");
await new Promise((resolve) => setTimeout(resolve, 20));
await db.query("update public.sheep set status='sold', sale_date=current_date where id=$1", [ewe.id]);
const sold = expectOk(
  "owner adds the sale price by pushing the row again",
  await asUser(db, userA, async () => (await db.query(pushPriceSql, [ewe.id, farm.id, 150000, 210000.5])).rows[0]),
);
check(
  "both prices are stored and the server moves updated_at forward",
  sold?.purchase_price === 150000 && sold?.sale_price === 210000.5 && new Date(sold?.updated_at) > new Date(bought?.updated_at),
);
expectError("a negative price is refused", await asUser(db, userA, () => db.query(priceSql, [ram.id, farm.id, -1, null])), "sheep_prices_purchase_price_check");
expectError(
  "a price pointing at another farm is rejected",
  await asUser(db, userA, () => db.query(priceSql, [ram.id, otherFarm.id, 100, null])),
  "sheep_prices_sheep_fkey",
);
expectError(
  "a price is never hard-deleted",
  await asUser(db, userA, () => db.query("delete from public.sheep_prices where sheep_id = $1", [ewe.id])),
  "permission denied",
);
const workerPrices = expectOk("worker price query does not fail", await asUser(db, userB, () => db.query("select * from public.sheep_prices")));
check("worker sees no price", workerPrices.rows.length === 0, `${workerPrices.rows.length} rows`);
expectError("worker cannot record a price", await asUser(db, userB, () => db.query(priceSql, [ram.id, farm.id, 100, null])), "row-level security");
const workerChangesPrice = expectOk(
  "worker price change request does not fail",
  await asUser(db, userB, () => db.query("update public.sheep_prices set sale_price = 1 where sheep_id = $1", [ewe.id])),
);
check("worker cannot change a price", workerChangesPrice.affectedRows === 0);
expectError(
  "worker cannot overwrite a price by pushing the row",
  await asUser(db, userB, () => db.query(pushPriceSql, [ewe.id, farm.id, 1, 1])),
  "row-level security",
);
const outsiderPrices = expectOk("outsider price query does not fail", await asUser(db, userC, () => db.query("select * from public.sheep_prices")));
check("outsider sees no price", outsiderPrices.rows.length === 0);
expectError(
  "a visitor who is not signed in cannot query prices",
  await asRole(db, "anon", null, () => db.query("select * from public.sheep_prices")),
  "permission denied",
);
expectError(
  "the animal itself no longer answers with a price",
  await asUser(db, userB, () => db.query("select purchase_price, sale_price from public.sheep where id = $1", [ewe.id])),
  "does not exist",
);
const eweForTheWorker = expectOk(
  "worker still reads the animal",
  await asUser(db, userB, () => db.query("select * from public.sheep where id = $1", [ewe.id])),
);
const columnsForTheWorker = Object.keys(eweForTheWorker.rows[0] ?? {});
check(
  "with its dates of purchase and sale, and nothing about money",
  columnsForTheWorker.includes("purchase_date") && columnsForTheWorker.includes("sale_date") && !columnsForTheWorker.some((column) => column.includes("price")),
  columnsForTheWorker.filter((column) => /purchase|sale|price/.test(column)).join(","),
);
const pricesAfterTheWorker = await db.query(
  "select purchase_price::float8 as purchase_price, sale_price::float8 as sale_price from public.sheep_prices where sheep_id = $1",
  [ewe.id],
);
check(
  "the prices are as the owner left them",
  pricesAfterTheWorker.rows[0]?.purchase_price === 150000 && pricesAfterTheWorker.rows[0]?.sale_price === 210000.5,
);

await db.query("update public.sheep set status='alive', sale_date=null where id=$1", [ewe.id]);

// Feed: items and movements for every member, what a purchase cost for the owner only.
const feedItemSql = "insert into public.feed_items (farm_id, name, unit, species, low_stock_days) values ($1, $2, $3, $4, $5) returning *";
const movementSql =
  "insert into public.feed_movements (farm_id, feed_item_id, kind, quantity, recorded_on, species) values ($1, $2, $3, $4, $5, $6) returning *";
const costSql = "insert into public.feed_purchase_costs (movement_id, farm_id, total_cost) values ($1, $2, $3) returning *";
const hay = expectOk(
  "owner adds a feed item, for the whole farm, with the usual warning of 14 days",
  await asUser(db, userA, async () => (await db.query(feedItemSql, [farm.id, "Hay", "kg", null, 14])).rows[0]),
);
check(
  "the item is stored with its defaults, dated by the server",
  hay?.low_stock_days === 14 && hay?.species === null && hay?.deleted_at === null && new Date(hay?.updated_at).getFullYear() > 2020,
);
const concentrate = expectOk(
  "worker adds a feed item for the sheep",
  await asUser(db, userB, async () => (await db.query(feedItemSql, [farm.id, "Concentrate", "kg", "sheep", 7])).rows[0]),
);
expectError("a feed item needs a name", await asUser(db, userA, () => db.query(feedItemSql, [farm.id, "  ", "kg", null, 14])), "feed_items_name_length");
expectError("a feed item needs a unit", await asUser(db, userA, () => db.query(feedItemSql, [farm.id, "Hay", "", null, 14])), "feed_items_unit_length");
expectError(
  "a species the app does not know is refused",
  await asUser(db, userA, () => db.query(feedItemSql, [farm.id, "Grain", "kg", "goats", 14])),
  "feed_items_species_check",
);
expectError(
  "a warning of zero days is refused",
  await asUser(db, userA, () => db.query(feedItemSql, [farm.id, "Grain", "kg", null, 0])),
  "feed_items_low_stock_days_check",
);
expectError(
  "a warning of more than a year is refused",
  await asUser(db, userA, () => db.query(feedItemSql, [farm.id, "Grain", "kg", null, 366])),
  "feed_items_low_stock_days_check",
);
expectError(
  "an outsider cannot add a feed item to the farm",
  await asUser(db, userC, () => db.query(feedItemSql, [farm.id, "Grain", "kg", null, 14])),
  "row-level security",
);
const workerItems = expectOk(
  "worker reads the feed items",
  await asUser(db, userB, () => db.query("select name from public.feed_items where farm_id = $1 order by name", [farm.id])),
);
check(
  "both items, whoever entered them",
  workerItems.rows.map((row) => row.name).join(",") === "Concentrate,Hay",
  workerItems.rows.map((row) => row.name).join(","),
);
const outsiderItems = expectOk("outsider feed query does not fail", await asUser(db, userC, () => db.query("select * from public.feed_items")));
check("outsider sees no feed item", outsiderItems.rows.length === 0);
expectError(
  "a visitor who is not signed in cannot query feed items",
  await asRole(db, "anon", null, () => db.query("select * from public.feed_items")),
  "permission denied",
);

const purchase = expectOk(
  "owner records a purchase of hay",
  await asUser(db, userA, async () => (await db.query(movementSql, [farm.id, hay.id, "purchase", 500, "2026-12-01", null])).rows[0]),
);
const feeding = expectOk(
  "worker records what the sheep ate today",
  await asUser(db, userB, async () => (await db.query(movementSql, [farm.id, hay.id, "usage", 23.5, "2026-12-15", "sheep"])).rows[0]),
);
check("a quantity keeps its hundredths", Number(feeding?.quantity) === 23.5 && feeding?.species === "sheep");
expectError(
  "a movement of nothing is refused",
  await asUser(db, userA, () => db.query(movementSql, [farm.id, hay.id, "usage", 0, "2026-12-15", null])),
  "feed_movements_quantity_check",
);
expectError(
  "a movement of a kind the app does not know is refused",
  await asUser(db, userA, () => db.query(movementSql, [farm.id, hay.id, "loss", 1, "2026-12-15", null])),
  "feed_movements_kind_check",
);
expectError(
  "a movement pointing at an item of another farm is rejected",
  await asUser(db, userA, () => db.query(movementSql, [otherFarm.id, hay.id, "purchase", 1, "2026-12-15", null])),
  "feed_movements_item_fkey",
);
expectError(
  "an outsider cannot record a movement",
  await asUser(db, userC, () => db.query(movementSql, [farm.id, hay.id, "usage", 1, "2026-12-15", null])),
  "row-level security",
);
const workerMovements = expectOk(
  "worker reads the movements",
  await asUser(db, userB, () => db.query("select kind from public.feed_movements where farm_id = $1 order by kind", [farm.id])),
);
check("both movements, whoever entered them", workerMovements.rows.map((row) => row.kind).join(",") === "purchase,usage");

// What the purchase cost: the owner's alone.
const pushCostSql = `
  insert into public.feed_purchase_costs (movement_id, farm_id, total_cost)
  values ($1, $2, $3)
  on conflict (movement_id) do update set total_cost = excluded.total_cost, deleted_at = null
  returning total_cost::float8 as total_cost, updated_at`;
const paid = expectOk(
  "owner records what the purchase cost",
  await asUser(db, userA, async () => (await db.query(costSql, [purchase.id, farm.id, 96000])).rows[0]),
);
check("the cost is stored, dated by the server", Number(paid?.total_cost) === 96000 && new Date(paid?.updated_at).getFullYear() > 2020);
expectError("a purchase has one cost, not two", await asUser(db, userA, () => db.query(costSql, [purchase.id, farm.id, 1])), "feed_purchase_costs_pkey");
await new Promise((resolve) => setTimeout(resolve, 20));
const paidAgain = expectOk(
  "owner corrects the cost by pushing the row again",
  await asUser(db, userA, async () => (await db.query(pushCostSql, [purchase.id, farm.id, 98000])).rows[0]),
);
check(
  "the corrected cost is stored and the server moves updated_at forward",
  paidAgain?.total_cost === 98000 && new Date(paidAgain?.updated_at) > new Date(paid?.updated_at),
);
expectError("a negative cost is refused", await asUser(db, userA, () => db.query(costSql, [feeding.id, farm.id, -1])), "feed_purchase_costs_total_cost_check");
expectError(
  "a cost pointing at another farm is rejected",
  await asUser(db, userA, () => db.query(costSql, [feeding.id, otherFarm.id, 100])),
  "feed_purchase_costs_movement_fkey",
);
expectError(
  "a cost is never hard-deleted",
  await asUser(db, userA, () => db.query("delete from public.feed_purchase_costs where movement_id = $1", [purchase.id])),
  "permission denied",
);
const workerCosts = expectOk("worker cost query does not fail", await asUser(db, userB, () => db.query("select * from public.feed_purchase_costs")));
check("worker sees no cost", workerCosts.rows.length === 0, `${workerCosts.rows.length} rows`);
expectError("worker cannot record a cost", await asUser(db, userB, () => db.query(costSql, [feeding.id, farm.id, 100])), "row-level security");
const workerChangesCost = expectOk(
  "worker cost change request does not fail",
  await asUser(db, userB, () => db.query("update public.feed_purchase_costs set total_cost = 1 where movement_id = $1", [purchase.id])),
);
check("worker cannot change a cost", workerChangesCost.affectedRows === 0);
expectError(
  "worker cannot overwrite a cost by pushing the row",
  await asUser(db, userB, () => db.query(pushCostSql, [purchase.id, farm.id, 1])),
  "row-level security",
);
const outsiderCosts = expectOk("outsider cost query does not fail", await asUser(db, userC, () => db.query("select * from public.feed_purchase_costs")));
check("outsider sees no cost", outsiderCosts.rows.length === 0);
expectError(
  "a visitor who is not signed in cannot query costs",
  await asRole(db, "anon", null, () => db.query("select * from public.feed_purchase_costs")),
  "permission denied",
);
const costAfterTheWorker = await db.query("select total_cost::float8 as total_cost from public.feed_purchase_costs where movement_id = $1", [purchase.id]);
check("the cost is as the owner left it", costAfterTheWorker.rows[0]?.total_cost === 98000);

// A member of another farm sees nothing of this one, and the movements of a farm stay with it.
const otherFarmItem = expectOk(
  "owner adds a feed item to the second farm",
  await asUser(db, userA, async () => (await db.query(feedItemSql, [otherFarm.id, "Grain", "bags", "poultry", 30])).rows[0]),
);
const workerSeesOtherFarm = expectOk(
  "worker of the first farm asks for the items of the second",
  await asUser(db, userB, () => db.query("select id from public.feed_items where farm_id = $1", [otherFarm.id])),
);
check("and gets none", workerSeesOtherFarm.rows.length === 0 && otherFarmItem?.id !== undefined);
expectError(
  "a movement of the second farm cannot point at an item of the first",
  await asUser(db, userA, () => db.query(movementSql, [otherFarm.id, concentrate.id, "purchase", 1, "2026-12-15", null])),
  "feed_movements_item_fkey",
);

// Soft deletion, as for every synced table.
await new Promise((resolve) => setTimeout(resolve, 20));
const removedItem = expectOk(
  "worker marks a feed item as deleted",
  await asUser(
    db,
    userB,
    async () => (await db.query("update public.feed_items set deleted_at = now() where id = $1 returning deleted_at, updated_at", [concentrate.id])).rows[0],
  ),
);
check(
  "the mark is stored and the server moves updated_at forward",
  removedItem?.deleted_at != null && new Date(removedItem?.updated_at) > new Date(concentrate?.updated_at),
);
expectError(
  "a feed item is never hard-deleted",
  await asUser(db, userA, () => db.query("delete from public.feed_items where id = $1", [concentrate.id])),
  "permission denied",
);
expectError(
  "a movement is never hard-deleted",
  await asUser(db, userA, () => db.query("delete from public.feed_movements where id = $1", [feeding.id])),
  "permission denied",
);
const outsiderChangesItem = expectOk(
  "outsider feed item change request does not fail",
  await asUser(db, userC, () => db.query("update public.feed_items set name = 'Hacked' where id = $1", [hay.id])),
);
check("outsider cannot change a feed item", outsiderChangesItem.affectedRows === 0);
// A feed the farm no longer uses, which is not a deleted one: any member says so, or takes it back.
const stopSql = "update public.feed_items set stopped_on = $2 where id = $1 returning stopped_on::text, deleted_at";
const stoppedItem = expectOk("worker stops using a feed", await asUser(db, userB, () => db.query(stopSql, [hay.id, "2026-12-15"])));
check("the day is kept, and the feed is not deleted", stoppedItem?.rows[0]?.stopped_on === "2026-12-15" && stoppedItem.rows[0].deleted_at === null);
const outsiderStops = expectOk("outsider stop request does not fail", await asUser(db, userC, () => db.query(stopSql, [hay.id, null])));
check("outsider cannot stop a feed or take it back", outsiderStops?.rows.length === 0);
const usedAgain = expectOk("owner uses it again", await asUser(db, userA, () => db.query(stopSql, [hay.id, null])));
check("the feed is in use again", usedAgain?.rows[0]?.stopped_on === null);
const pulledFeed = expectOk(
  "another device pulls the feed changed after its last sync",
  await asUser(db, userB, () =>
    db.query("select id, deleted_at from public.feed_items where farm_id = $1 and updated_at > $2 order by updated_at, id", [farm.id, concentrate.updated_at]),
  ),
);
check(
  "the pull returns the deleted item with its mark",
  pulledFeed.rows.some((row) => row.id === concentrate.id && row.deleted_at != null),
  `${pulledFeed.rows.length} rows`,
);

// Upkeep: the equipment and the cleaning, for every member. What is due is worked out from what was done.
const upkeepSql =
  "insert into public.upkeep_items (farm_id, kind, name, species, every_days) values ($1, $2, $3, $4, $5) returning *, first_due_on = current_date as due_today";
const upkeepRecordSql = "insert into public.upkeep_records (farm_id, item_id, kind, done_on) values ($1, $2, $3, $4) returning *, done_on::text as day";
const pump = expectOk(
  "owner adds a pump to service every 90 days",
  await asUser(db, userA, async () => (await db.query(upkeepSql, [farm.id, "equipment", "Water pump", null, 90])).rows[0]),
);
check(
  "it is in use, first due today unless said otherwise, dated by the server",
  pump?.due_today && pump.stopped_on === null && pump.deleted_at === null && new Date(pump.updated_at).getFullYear() > 2020,
);
const shelter = expectOk(
  "worker adds a shelter to clean every 14 days",
  await asUser(db, userB, async () => (await db.query(upkeepSql, [farm.id, "cleaning", "Shelter A", "sheep", 14])).rows[0]),
);
expectOk(
  "a tool can be kept without a service of its own",
  await asUser(db, userA, () => db.query(upkeepSql, [farm.id, "equipment", "Wheelbarrow", null, null])),
);
for (const [label, values, rule] of [
  ["a cleaning without its days is refused", ["cleaning", "Shelter B", null, null], "upkeep_items_cleaning_check"],
  ["an entry needs a name", ["equipment", "  ", null, 30], "upkeep_items_name_length"],
  ["a name has at most 60 characters", ["equipment", "x".repeat(61), null, 30], "upkeep_items_name_length"],
  ["a kind the app does not know is refused", ["painting", "Shelter B", null, 30], "upkeep_items_kind_check"],
  ["a species the app does not know is refused", ["cleaning", "Shelter B", "goats", 30], "upkeep_items_species_check"],
  ["every zero days is refused", ["cleaning", "Shelter B", null, 0], "upkeep_items_every_days_check"],
  ["more than two years is refused", ["equipment", "Tractor", null, 731], "upkeep_items_every_days_check"],
]) {
  expectError(label, await asUser(db, userA, () => db.query(upkeepSql, [farm.id, ...values])), rule);
}
const serviced = expectOk(
  "worker records a service of the pump",
  await asUser(db, userB, async () => (await db.query(upkeepRecordSql, [farm.id, pump.id, "done", "2026-12-01"])).rows[0]),
);
check("the day is kept as it was given", serviced?.day === "2026-12-01" && serviced.deleted_at === null);
for (const kind of ["problem", "repair"]) {
  expectOk(`owner records a ${kind}`, await asUser(db, userA, () => db.query(upkeepRecordSql, [farm.id, pump.id, kind, "2026-12-10"])));
}
expectError(
  "a record of a kind the app does not know is refused",
  await asUser(db, userA, () => db.query(upkeepRecordSql, [farm.id, pump.id, "loss", "2026-12-10"])),
  "upkeep_records_kind_check",
);
expectError(
  "a record cannot point at an entry of another farm",
  await asUser(db, userA, () => db.query(upkeepRecordSql, [otherFarm.id, pump.id, "done", "2026-12-10"])),
  "upkeep_records_item_fkey",
);
const upkeepOfTheWorker = expectOk(
  "worker reads the upkeep",
  await asUser(db, userB, () => db.query("select name from public.upkeep_items where farm_id = $1 order by name", [farm.id])),
);
check("all of it, whoever entered it", upkeepOfTheWorker.rows.map((row) => row.name).join(",") === "Shelter A,Water pump,Wheelbarrow");
const upkeepElsewhere = expectOk(
  "owner adds a cleaning to the second farm",
  await asUser(db, userA, async () => (await db.query(upkeepSql, [otherFarm.id, "cleaning", "Coop", "poultry", 7])).rows[0]),
);
const workerAsksElsewhere = await asUser(db, userB, () => db.query("select 1 from public.upkeep_items where id = $1", [upkeepElsewhere?.id]));
check("a worker of the first farm does not see it", workerAsksElsewhere.ok && workerAsksElsewhere.result.rows.length === 0);
for (const table of ["upkeep_items", "upkeep_records"]) {
  const seen = expectOk(`outsider query of ${table} does not fail`, await asUser(db, userC, () => db.query(`select * from public.${table}`)));
  check(`outsider sees nothing of ${table}`, seen.rows.length === 0);
  const changed = await asUser(db, userC, () => db.query(`update public.${table} set notes = 'Hacked'`));
  check(`outsider changes nothing of ${table}`, changed.ok && changed.result.affectedRows === 0);
  expectError(
    `a visitor who is not signed in cannot query ${table}`,
    await asRole(db, "anon", null, () => db.query(`select * from public.${table}`)),
    "denied",
  );
  expectError(`a row of ${table} is never hard-deleted`, await asUser(db, userA, () => db.query(`delete from public.${table}`)), "permission denied");
}
expectError(
  "an outsider cannot add an entry",
  await asUser(db, userC, () => db.query(upkeepSql, [farm.id, "equipment", "Pump", null, 30])),
  "row-level security",
);
expectError(
  "an outsider cannot record anything",
  await asUser(db, userC, () => db.query(upkeepRecordSql, [farm.id, pump.id, "done", "2026-12-10"])),
  "row-level security",
);
await new Promise((resolve) => setTimeout(resolve, 20));
const removedRecord = expectOk(
  "worker marks a record as deleted",
  await asUser(
    db,
    userB,
    async () => (await db.query("update public.upkeep_records set deleted_at = now() where id = $1 returning deleted_at, updated_at", [serviced.id])).rows[0],
  ),
);
check(
  "the mark is stored and the server moves updated_at forward",
  removedRecord?.deleted_at != null && new Date(removedRecord.updated_at) > new Date(serviced.updated_at),
);
const stoppedShelter = expectOk(
  "worker stops a cleaning, which keeps its records",
  await asUser(db, userB, () => db.query("update public.upkeep_items set stopped_on = '2026-12-20' where id = $1 returning deleted_at", [shelter.id])),
);
check("it is not deleted", stoppedShelter?.rows[0]?.deleted_at === null);

// A supply is counted in its own unit. What is left of it is what was bought minus what was used.
const supplySql =
  "insert into public.upkeep_items (farm_id, kind, name, unit, low_stock, every_days) values ($1, $2, $3, $4, $5, $6) returning *, low_stock::text as warning";
const stockSql = "insert into public.upkeep_records (farm_id, item_id, kind, quantity) values ($1, $2, $3, $4) returning id, quantity::text as quantity";
const diesel = expectOk(
  "worker adds the diesel, to buy when 5 litres are left",
  await asUser(db, userB, async () => (await db.query(supplySql, [farm.id, "supply", "Diesel", "L", 5, null])).rows[0]),
);
check("it has its unit and its warning, and is never due", diesel?.unit === "L" && diesel.warning === "5.00" && diesel.every_days === null);
expectOk("a supply can be kept without a warning", await asUser(db, userA, () => db.query(supplySql, [farm.id, "supply", "Engine oil", "cans", null, null])));
for (const [label, values, rule] of [
  ["a supply without its unit is refused", ["supply", "Oil", null, null, null], "upkeep_items_supply_check"],
  ["a supply is never due after some days", ["supply", "Oil", "L", null, 30], "upkeep_items_supply_check"],
  ["a tool has no unit", ["equipment", "Tractor", "L", null, 30], "upkeep_items_supply_check"],
  ["a cleaning has no stock to warn of", ["cleaning", "Shelter B", null, 2, 7], "upkeep_items_supply_check"],
  ["a unit is not blank", ["supply", "Oil", "  ", null, null], "upkeep_items_unit_length"],
  ["a unit has at most 20 characters", ["supply", "Oil", "x".repeat(21), null, null], "upkeep_items_unit_length"],
  ["a warning is more than nothing", ["supply", "Oil", "L", 0, null], "upkeep_items_low_stock_check"],
]) {
  expectError(label, await asUser(db, userA, () => db.query(supplySql, [farm.id, ...values])), rule);
}
const boughtDiesel = expectOk(
  "owner records a purchase of diesel",
  await asUser(db, userA, async () => (await db.query(stockSql, [farm.id, diesel.id, "purchase", 20.5])).rows[0]),
);
check("its quantity is kept to a hundredth", boughtDiesel?.quantity === "20.50", boughtDiesel?.quantity);
expectOk("worker records what was used of it", await asUser(db, userB, () => db.query(stockSql, [farm.id, diesel.id, "usage", 3])));
for (const [label, kind, quantity] of [
  ["a purchase without its quantity is refused", "purchase", null],
  ["nothing used is refused", "usage", 0],
  ["less than nothing is refused", "usage", -2],
  ["a service has no quantity", "done", 3],
  ["neither has a problem", "problem", 1],
]) {
  expectError(label, await asUser(db, userA, () => db.query(stockSql, [farm.id, diesel.id, kind, quantity])), "upkeep_records_quantity_check");
}

// Washing the sheep: which ones, once or again after some days, and one row per sheep that was washed.
const washingSql =
  "insert into public.upkeep_items (farm_id, kind, name, species, every_days, flock_group) values ($1, $2, $3, $4, $5, $6) returning *, first_due_on = current_date as due_today";
const washing = expectOk(
  "worker adds a washing of all the sheep, every 14 days",
  await asUser(db, userB, async () => (await db.query(washingSql, [farm.id, "washing", "all", "sheep", 14, "all"])).rows[0]),
);
check("it says which sheep, and is first due today unless said otherwise", washing?.flock_group === "all" && washing.every_days === 14 && washing.due_today);
const onceOnly = expectOk(
  "owner adds one to do once, for the sheep they picked",
  await asUser(db, userA, async () => (await db.query(washingSql, [farm.id, "washing", "picked", "sheep", null, "picked"])).rows[0]),
);
check("it never comes back", onceOnly?.every_days === null);
for (const [label, values, rule] of [
  ["a washing says which sheep", ["washing", "Sheep", "sheep", 14, null], "upkeep_items_flock_group_check"],
  ["a group the app does not know is refused", ["washing", "Sheep", "sheep", 14, "goats"], "upkeep_items_flock_group_check"],
  ["a washing is for the sheep", ["washing", "Sheep", null, 14, "all"], "upkeep_items_flock_group_check"],
  ["and for no other species", ["washing", "Hens", "poultry", 14, "all"], "upkeep_items_flock_group_check"],
  ["a cleaning names no sheep", ["cleaning", "Shelter B", "sheep", 14, "all"], "upkeep_items_flock_group_check"],
  ["neither does a tool", ["equipment", "Tractor", null, 30, "ewes"], "upkeep_items_flock_group_check"],
  ["a cleaning of a place still has its days", ["cleaning", "Shelter B", null, null, null], "upkeep_items_cleaning_check"],
  ["a washing is not due again after zero days", ["washing", "Sheep", "sheep", 0, "all"], "upkeep_items_every_days_check"],
]) {
  expectError(label, await asUser(db, userA, () => db.query(washingSql, [farm.id, ...values])), rule);
}
const pickSql = "insert into public.upkeep_item_animals (farm_id, item_id, sheep_id) values ($1, $2, $3) returning *";
const washSql = "insert into public.sheep_washes (farm_id, sheep_id, item_id, washed_on) values ($1, $2, $3, $4) returning *, washed_on::text as day";
const picked = expectOk("worker picks a ewe for it", await asUser(db, userB, async () => (await db.query(pickSql, [farm.id, onceOnly.id, ewe.id])).rows[0]));
check("she is on it", picked?.sheep_id === ewe.id && picked.deleted_at === null);
expectOk("two phones that pick the same ewe are both taken", await asUser(db, userA, () => db.query(pickSql, [farm.id, onceOnly.id, ewe.id])));
const washed = expectOk(
  "worker notes that a ewe was washed",
  await asUser(db, userB, async () => (await db.query(washSql, [farm.id, ewe.id, washing.id, "2026-12-20"])).rows[0]),
);
check("on the day that was given", washed?.day === "2026-12-20" && washed.item_id === washing.id && washed.deleted_at === null);
const washedAlone = expectOk(
  "owner notes that a ram was washed by himself",
  await asUser(db, userA, async () => (await db.query(washSql, [farm.id, ram.id, null, "2026-12-21"])).rows[0]),
);
check("which belongs to no washing of the group", washedAlone?.item_id === null);
expectOk("the same day can come from two phones", await asUser(db, userA, () => db.query(washSql, [farm.id, ewe.id, washing.id, "2026-12-20"])));
const washingElsewhere = expectOk(
  "owner adds a washing to the second farm",
  await asUser(db, userA, async () => (await db.query(washingSql, [otherFarm.id, "washing", "all", "sheep", 7, "all"])).rows[0]),
);
const sheepElsewhere = expectOk(
  "with a sheep of that farm",
  await asUser(db, userA, () => insertSheep(db, { farm_id: otherFarm.id, tag_number: "W-1", sex: "female" })),
);
for (const [label, sql, values, rule] of [
  ["a wash cannot name a sheep of another farm", washSql, [otherFarm.id, ewe.id, null, "2026-12-20"], "sheep_washes_sheep_fkey"],
  ["nor a washing of another farm", washSql, [otherFarm.id, sheepElsewhere?.id, washing.id, "2026-12-20"], "sheep_washes_item_fkey"],
  ["a pick cannot name a sheep of another farm", pickSql, [otherFarm.id, washingElsewhere?.id, ewe.id], "upkeep_item_animals_sheep_fkey"],
  ["nor a washing of another farm", pickSql, [otherFarm.id, washing.id, sheepElsewhere?.id], "upkeep_item_animals_item_fkey"],
]) {
  expectError(label, await asUser(db, userA, () => db.query(sql, values)), rule);
}
for (const [table, sql, values] of [
  ["upkeep_item_animals", pickSql, [farm.id, onceOnly.id, ram.id]],
  ["sheep_washes", washSql, [farm.id, ewe.id, null, "2026-12-20"]],
]) {
  const seen = expectOk(`worker reads ${table}`, await asUser(db, userB, () => db.query(`select 1 from public.${table} where farm_id = $1`, [farm.id])));
  check(`all of ${table}, whoever wrote it`, seen?.rows.length > 0);
  const elsewhere = await asUser(db, userC, () => db.query(`select 1 from public.${table}`));
  check(`outsider sees nothing of ${table}`, elsewhere.ok && elsewhere.result.rows.length === 0, elsewhere.error);
  const changed = await asUser(db, userC, () => db.query(`update public.${table} set deleted_at = now()`));
  check(`outsider changes nothing of ${table}`, changed.ok && changed.result.affectedRows === 0, changed.error);
  expectError(`an outsider cannot add to ${table}`, await asUser(db, userC, () => db.query(sql, values)), "row-level security");
  expectError(
    `a visitor who is not signed in cannot query ${table}`,
    await asRole(db, "anon", null, () => db.query(`select * from public.${table}`)),
    "denied",
  );
  expectError(`a row of ${table} is never hard-deleted`, await asUser(db, userA, () => db.query(`delete from public.${table}`)), "permission denied");
}
await new Promise((resolve) => setTimeout(resolve, 20));
const washTakenBack = expectOk(
  "owner takes a wash back",
  await asUser(
    db,
    userA,
    async () => (await db.query("update public.sheep_washes set deleted_at = now() where id = $1 returning deleted_at, updated_at", [washed.id])).rows[0],
  ),
);
check("the mark is stored and the server moves updated_at forward", washTakenBack?.deleted_at != null && washTakenBack.updated_at > washed.updated_at);

// Health: vaccinations, treatments, dewormings and visits of the vet, for every member.
// PGlite gives a date column as a Date at midnight UTC: `dayOf` writes it as the server does.
const dayOf = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : value);
const healthSql =
  "insert into public.sheep_health_records (farm_id, sheep_id, kind, title, recorded_on, next_due_on, withdrawal_until, notes) values ($1, $2, $3, $4, $5, $6, $7, $8) returning *";
const pox = expectOk(
  "owner records a vaccination with the day the next one is due",
  await asUser(
    db,
    userA,
    async () => (await db.query(healthSql, [farm.id, ewe.id, "vaccination", "Sheep pox", "2026-06-14", "2026-12-14", null, null])).rows[0],
  ),
);
check(
  "the vaccination is stored as entered, dated by the server",
  pox?.kind === "vaccination" &&
    dayOf(pox?.next_due_on) === "2026-12-14" &&
    pox?.withdrawal_until === null &&
    pox?.deleted_at === null &&
    new Date(pox?.updated_at).getFullYear() > 2020,
);
const footRot = expectOk(
  "worker records a treatment with its withdrawal period",
  await asUser(
    db,
    userB,
    async () => (await db.query(healthSql, [farm.id, ewe.id, "treatment", "Oxytetracycline", "2026-12-06", null, "2026-12-20", "foot rot"])).rows[0],
  ),
);
check("the treatment keeps its withdrawal day and its notes", dayOf(footRot?.withdrawal_until) === "2026-12-20" && footRot?.notes === "foot rot");
const vetVisit = expectOk(
  "a visit of the vet on the day of the record, with nothing planned after it",
  await asUser(db, userA, async () => (await db.query(healthSql, [farm.id, ram.id, "vet_visit", "Lameness check", "2026-12-15", null, null, null])).rows[0]),
);
check("the day of the record is the one given", dayOf(vetVisit?.recorded_on) === "2026-12-15");
expectError(
  "a health event of a kind the app does not know is refused",
  await asUser(db, userA, () => db.query(healthSql, [farm.id, ewe.id, "surgery", "x", "2026-12-15", null, null, null])),
  "sheep_health_records_kind_check",
);
expectError(
  "a health event needs a title",
  await asUser(db, userA, () => db.query(healthSql, [farm.id, ewe.id, "deworming", "   ", "2026-12-15", null, null, null])),
  "sheep_health_records_title_length",
);
expectError(
  "a title of 81 characters is refused",
  await asUser(db, userA, () => db.query(healthSql, [farm.id, ewe.id, "deworming", "x".repeat(81), "2026-12-15", null, null, null])),
  "sheep_health_records_title_length",
);
expectError(
  "a next due day before the day of the event is refused",
  await asUser(db, userA, () => db.query(healthSql, [farm.id, ewe.id, "vaccination", "PPR", "2026-12-15", "2026-12-14", null, null])),
  "sheep_health_records_next_due_check",
);
expectError(
  "a withdrawal day before the day of the treatment is refused",
  await asUser(db, userA, () => db.query(healthSql, [farm.id, ewe.id, "treatment", "Penicillin", "2026-12-15", null, "2026-12-01", null])),
  "sheep_health_records_withdrawal_check",
);
expectError(
  "a health event pointing at an animal of another farm is rejected",
  await asUser(db, userA, () => db.query(healthSql, [otherFarm.id, ewe.id, "deworming", "Albendazole", "2026-12-15", null, null, null])),
  "sheep_health_records_sheep_fkey",
);
expectError(
  "an outsider cannot record a health event",
  await asUser(db, userC, () => db.query(healthSql, [farm.id, ewe.id, "deworming", "Albendazole", "2026-12-15", null, null, null])),
  "row-level security",
);
const workerHealth = expectOk(
  "worker reads the health events of the farm",
  await asUser(db, userB, () => db.query("select title from public.sheep_health_records where farm_id = $1 order by title", [farm.id])),
);
check(
  "all three events, whoever entered them",
  workerHealth.rows.map((row) => row.title).join(",") === "Lameness check,Oxytetracycline,Sheep pox",
  workerHealth.rows.map((row) => row.title).join(","),
);
const outsiderHealth = expectOk("outsider health query does not fail", await asUser(db, userC, () => db.query("select * from public.sheep_health_records")));
check("outsider sees no health event", outsiderHealth.rows.length === 0);
expectError(
  "a visitor who is not signed in cannot query health events",
  await asRole(db, "anon", null, () => db.query("select * from public.sheep_health_records")),
  "permission denied",
);
await new Promise((resolve) => setTimeout(resolve, 20));
const poxCorrected = expectOk(
  "worker corrects the next due day of the vaccination",
  await asUser(
    db,
    userB,
    async () =>
      (await db.query("update public.sheep_health_records set next_due_on = $2 where id = $1 returning next_due_on, updated_at", [pox.id, "2026-12-21"]))
        .rows[0],
  ),
);
check(
  "the correction is stored and the server moves updated_at forward",
  dayOf(poxCorrected?.next_due_on) === "2026-12-21" && new Date(poxCorrected?.updated_at) > new Date(pox?.updated_at),
);
const outsiderChangesHealth = expectOk(
  "outsider health change request does not fail",
  await asUser(db, userC, () => db.query("update public.sheep_health_records set title = 'Hacked' where id = $1", [pox.id])),
);
check("outsider cannot change a health event", outsiderChangesHealth.affectedRows === 0);
const removedHealth = expectOk(
  "owner marks the visit of the vet as deleted",
  await asUser(
    db,
    userA,
    async () => (await db.query("update public.sheep_health_records set deleted_at = now() where id = $1 returning deleted_at", [vetVisit.id])).rows[0],
  ),
);
check("the mark is stored", removedHealth?.deleted_at != null);
expectError(
  "a health event is never hard-deleted",
  await asUser(db, userA, () => db.query("delete from public.sheep_health_records where id = $1", [vetVisit.id])),
  "permission denied",
);
const pulledHealth = expectOk(
  "another device pulls the health events changed after its last sync",
  await asUser(db, userB, () =>
    db.query("select id, deleted_at from public.sheep_health_records where farm_id = $1 and updated_at > $2 order by updated_at, id", [
      farm.id,
      pox.updated_at,
    ]),
  ),
);
check(
  "the pull returns the corrected vaccination and the deleted visit with its mark",
  pulledHealth.rows.some((row) => row.id === pox.id) && pulledHealth.rows.some((row) => row.id === vetVisit.id && row.deleted_at != null),
  `${pulledHealth.rows.length} rows`,
);

// Finance: what the farm spends and what it gets, for its owner alone.
const entryColumns = "*, amount::float8 as total, entered_on::text as day";
const addEntry = (values) => {
  const columns = Object.keys(values);
  return db.query(
    `insert into public.finance_entries (${columns.join(", ")}) values (${columns.map((_, index) => `$${index + 1}`).join(", ")}) returning ${entryColumns}`,
    Object.values(values),
  );
};
const enterAs = (user, values) => asUser(db, user, async () => (await addEntry({ farm_id: farm.id, ...values })).rows[0]);
const lorry = expectOk(
  "owner enters an expense for the whole farm",
  await enterAs(userA, { kind: "expense", category: "transport", amount: 12500.5, entered_on: "2026-12-20", notes: "Lorry to the market" }),
);
check(
  "it is stored as entered, dated by the server",
  lorry?.total === 12500.5 &&
    lorry.day === "2026-12-20" &&
    lorry.species === null &&
    lorry.deleted_at === null &&
    new Date(lorry.updated_at).getFullYear() > 2020,
);
const milk = expectOk(
  "owner enters an income from one ewe",
  await enterAs(userA, { kind: "income", category: "milk", amount: 4000, entered_on: "2026-12-21", species: "sheep", sheep_id: ewe.id }),
);
check("it is hers", milk?.sheep_id === ewe.id);
expectOk(
  "a category of a later version of the app is taken",
  await enterAs(userA, { kind: "expense", category: "animal_insurance", amount: 1, entered_on: "2026-12-20" }),
);

// What something cost is under the id of what it paid for, and has the day of it.
const careCost = expectOk(
  "owner enters what a treatment cost",
  await enterAs(userA, { id: footRot.id, kind: "expense", category: "care", amount: 7500, health_record_id: footRot.id }),
);
check("without a day of its own", careCost?.day === null && careCost.id === footRot.id);
expectOk(
  "and that a purchase of diesel cost nothing",
  await enterAs(userA, { id: boughtDiesel.id, kind: "expense", category: "fuel", amount: 0, upkeep_record_id: boughtDiesel.id }),
);
expectOk(
  "and what the pump cost, with the day it was bought",
  await enterAs(userA, { id: pump.id, kind: "expense", category: "equipment", amount: 185000, entered_on: "2026-11-02", upkeep_item_id: pump.id }),
);
const termsOfSale = randomUUID();
expectOk(
  "and what a buyer paid after the sale",
  await enterAs(userA, {
    kind: "income",
    category: "animals",
    amount: 30000,
    entered_on: "2026-12-22",
    species: "sheep",
    sheep_id: ram.id,
    sale_terms_id: termsOfSale,
  }),
);
const typedEntry = { kind: "expense", category: "other", amount: 500, entered_on: "2026-12-20" };
const costOfPox = { id: pox.id, kind: "expense", category: "care", amount: 500, health_record_id: pox.id };
const careElsewhere = expectOk(
  "a treatment on the second farm",
  await asUser(
    db,
    userA,
    async () => (await db.query(healthSql, [otherFarm.id, sheepElsewhere.id, "treatment", "Oxytetracycline", "2026-12-06", null, null, null])).rows[0],
  ),
);
const cleanedElsewhere = expectOk(
  "and a washing that is over there",
  await asUser(db, userA, async () => (await db.query(upkeepRecordSql, [otherFarm.id, washingElsewhere.id, "done", "2026-12-20"])).rows[0]),
);
for (const [label, values, rule] of [
  ["an entry is an expense or an income", { ...typedEntry, kind: "gift" }, "finance_entries_kind_check"],
  ["a category is a word of the app, not a text", { ...typedEntry, category: "Rent and water" }, "finance_entries_category_check"],
  ["a category is not a single letter", { ...typedEntry, category: "x" }, "finance_entries_category_check"],
  ["a negative amount is refused", { ...typedEntry, amount: -1 }, "finance_entries_amount_check"],
  ["an entry has its day", { ...typedEntry, entered_on: null }, "finance_entries_day_check"],
  ["an entry for a species the app does not know is refused", { ...typedEntry, species: "goats" }, "finance_entries_species_check"],
  ["an entry for an animal says that it is a sheep", { ...typedEntry, sheep_id: ewe.id }, "finance_entries_animal_check"],
  ["and not a hen", { ...typedEntry, species: "poultry", sheep_id: ewe.id }, "finance_entries_animal_check"],
  ["the cost of a treatment is under the id of the treatment", { ...costOfPox, id: randomUUID() }, "finance_entries_cost_check"],
  ["it is no income", { ...costOfPox, kind: "income" }, "finance_entries_cost_check"],
  ["it has no day of its own", { ...costOfPox, entered_on: "2026-12-20" }, "finance_entries_day_check"],
  ["it is for one thing", { ...costOfPox, upkeep_record_id: boughtDiesel.id }, "finance_entries_source_check"],
  [
    "a tool has the day it was bought",
    { id: diesel.id, kind: "expense", category: "equipment", amount: 5, upkeep_item_id: diesel.id },
    "finance_entries_day_check",
  ],
  [
    "a payment of a buyer is for an animal",
    { ...typedEntry, kind: "income", category: "animals", sale_terms_id: termsOfSale },
    "finance_entries_payment_check",
  ],
  ["and an income", { ...typedEntry, species: "sheep", sheep_id: ewe.id, sale_terms_id: termsOfSale }, "finance_entries_payment_check"],
  ["an entry cannot name a sheep of another farm", { ...typedEntry, species: "sheep", sheep_id: sheepElsewhere.id }, "finance_entries_sheep_fkey"],
  [
    "nor a treatment of another farm",
    { id: careElsewhere.id, kind: "expense", category: "care", amount: 5, health_record_id: careElsewhere.id },
    "finance_entries_health_record_fkey",
  ],
  [
    "nor what was done on another farm",
    { id: cleanedElsewhere.id, kind: "expense", category: "equipment", amount: 5, upkeep_record_id: cleanedElsewhere.id },
    "finance_entries_upkeep_record_fkey",
  ],
  [
    "nor a tool of another farm",
    { id: washingElsewhere.id, kind: "expense", category: "equipment", amount: 5, entered_on: "2026-12-20", upkeep_item_id: washingElsewhere.id },
    "finance_entries_upkeep_item_fkey",
  ],
  ["a treatment has one cost, not two", { ...costOfPox, id: footRot.id, health_record_id: footRot.id }, "finance_entries_pkey"],
]) {
  expectError(label, await enterAs(userA, values), rule);
}
await new Promise((resolve) => setTimeout(resolve, 20));
const pushCareCostSql = `
  insert into public.finance_entries (id, farm_id, kind, category, amount, health_record_id) values ($1, $2, 'expense', 'care', $3, $1)
  on conflict (id) do update set amount = excluded.amount, deleted_at = null returning ${entryColumns}`;
const careCostAgain = expectOk(
  "owner corrects the cost by pushing the row again",
  await asUser(db, userA, async () => (await db.query(pushCareCostSql, [footRot.id, farm.id, 8000])).rows[0]),
);
check(
  "the corrected cost is stored and the server moves updated_at forward",
  careCostAgain?.total === 8000 && new Date(careCostAgain.updated_at) > new Date(careCost.updated_at),
);

const financeAsLeft = JSON.stringify((await db.query("select * from public.finance_entries order by id")).rows);
for (const [who, user] of [
  ["worker", userB],
  ["outsider", userC],
]) {
  const seen = expectOk(`${who} finance query does not fail`, await asUser(db, user, () => db.query("select * from public.finance_entries")));
  check(`${who} sees no entry`, seen.rows.length === 0, `${seen.rows.length} rows`);
  expectError(`${who} cannot enter an expense`, await enterAs(user, typedEntry), "row-level security");
  expectError(`${who} cannot enter what a treatment cost`, await enterAs(user, costOfPox), "row-level security");
  const changed = await asUser(db, user, () => db.query("update public.finance_entries set amount = 1"));
  check(`${who} changes no entry`, changed.ok && changed.result.affectedRows === 0, changed.error);
  expectError(
    `${who} cannot overwrite an entry by pushing the row`,
    await asUser(db, user, () => db.query(pushCareCostSql, [footRot.id, farm.id, 1])),
    "row-level security",
  );
}
expectError(
  "a visitor who is not signed in cannot query the entries",
  await asRole(db, "anon", null, () => db.query("select * from public.finance_entries")),
  "permission denied",
);
expectError("an entry is never hard-deleted", await asUser(db, userA, () => db.query("delete from public.finance_entries")), "permission denied");
expectError(
  "an entry does not move to a farm of someone else",
  await asUser(db, userA, () => db.query("update public.finance_entries set farm_id = gen_random_uuid() where id = $1", [lorry.id])),
  "row-level security",
);
check("the entries are as the owner left them", JSON.stringify((await db.query("select * from public.finance_entries order by id")).rows) === financeAsLeft);
const lorryRemoved = expectOk(
  "owner takes an entry back",
  await asUser(db, userA, async () => (await db.query("update public.finance_entries set deleted_at = now() where id = $1 returning *", [lorry.id])).rows[0]),
);
check("the mark is stored and the server moves updated_at forward", lorryRemoved?.deleted_at != null && lorryRemoved.updated_at > lorry.updated_at);
const pulledFinance = expectOk(
  "the owner's other phone pulls what changed after its last sync",
  await asUser(db, userA, () =>
    db.query("select id, deleted_at from public.finance_entries where farm_id = $1 and updated_at > $2 order by updated_at, id", [
      farm.id,
      careCost.updated_at,
    ]),
  ),
);
check(
  "the pull returns the corrected cost, and the entry that was taken back with its mark",
  pulledFinance.rows.some((row) => row.id === footRot.id) && pulledFinance.rows.some((row) => row.id === lorry.id && row.deleted_at != null),
  `${pulledFinance.rows.length} rows`,
);

// Breeding: the matings of the ewes, for every member; the ewe is a female and the ram a male of the farm.
const matingSql =
  "insert into public.sheep_matings (farm_id, ewe_id, ram_id, mated_on, expected_lambing_on, status, lambed_on, stillborn_count, notes) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning *";
const mated = expectOk(
  "owner records a mating of the ewe with the ram, expected to lamb 150 days later",
  await asUser(db, userA, async () => (await db.query(matingSql, [farm.id, ewe.id, ram.id, "2026-07-15", "2026-12-12", "mated", null, 0, null])).rows[0]),
);
check(
  "the mating is stored as entered, dated by the server",
  mated?.status === "mated" &&
    dayOf(mated?.expected_lambing_on) === "2026-12-12" &&
    mated?.lambed_on === null &&
    mated?.stillborn_count === 0 &&
    new Date(mated?.updated_at).getFullYear() > 2020,
);
const matedWithoutRam = expectOk(
  "worker records a mating whose ram is not known",
  await asUser(
    db,
    userB,
    async () => (await db.query(matingSql, [farm.id, ewe.id, null, "2026-08-03", "2026-12-31", "pregnant", null, 0, "seen by the vet"])).rows[0],
  ),
);
check("without a ram the mating is kept all the same", matedWithoutRam?.ram_id === null && matedWithoutRam?.notes === "seen by the vet");
expectError(
  "a mating whose ewe is a male is refused",
  await asUser(db, userA, () => db.query(matingSql, [farm.id, ram.id, null, "2026-07-15", "2026-12-12", "mated", null, 0, null])),
  "the ewe of a mating must be a female",
);
expectError(
  "a mating whose ram is a female is refused",
  await asUser(db, userA, () => db.query(matingSql, [farm.id, ewe.id, ewe.id, "2026-07-15", "2026-12-12", "mated", null, 0, null])),
  "two animals",
);
const otherEwe = expectOk(
  "a second ewe of the farm",
  await asUser(db, userA, () => insertSheep(db, { farm_id: farm.id, tag_number: "0187", sex: "female", name: "Fatou" })),
);
expectError(
  "a mating whose ram is another ewe is refused",
  await asUser(db, userA, () => db.query(matingSql, [farm.id, ewe.id, otherEwe.id, "2026-07-15", "2026-12-12", "mated", null, 0, null])),
  "the ram of a mating must be a male",
);
expectError(
  "a mating pointing at an animal of another farm is rejected",
  await asUser(db, userA, () => db.query(matingSql, [otherFarm.id, ewe.id, null, "2026-07-15", "2026-12-12", "mated", null, 0, null])),
  "sheep_matings_ewe_fkey",
);
expectError(
  "a lambing expected before the mating is refused",
  await asUser(db, userA, () => db.query(matingSql, [farm.id, ewe.id, null, "2026-07-15", "2026-07-14", "mated", null, 0, null])),
  "sheep_matings_expected_check",
);
expectError(
  "a lambing before the mating is refused",
  await asUser(db, userA, () => db.query(matingSql, [farm.id, ewe.id, null, "2026-07-15", "2026-12-12", "lambed", "2026-07-01", 0, null])),
  "sheep_matings_lambed_check",
);
expectError(
  "a status the app does not know is refused",
  await asUser(db, userA, () => db.query(matingSql, [farm.id, ewe.id, null, "2026-07-15", "2026-12-12", "aborted", null, 0, null])),
  "sheep_matings_status_check",
);
expectError(
  "eleven stillborn lambs are refused",
  await asUser(db, userA, () => db.query(matingSql, [farm.id, ewe.id, null, "2026-07-15", "2026-12-12", "lambed", "2026-12-10", 11, null])),
  "sheep_matings_stillborn_check",
);
expectError(
  "an outsider cannot record a mating",
  await asUser(db, userC, () => db.query(matingSql, [farm.id, ewe.id, null, "2026-07-15", "2026-12-12", "mated", null, 0, null])),
  "row-level security",
);
const workerMatings = expectOk(
  "worker reads the matings of the farm",
  await asUser(db, userB, () => db.query("select status from public.sheep_matings where farm_id = $1 order by mated_on", [farm.id])),
);
check("both matings, whoever entered them", workerMatings.rows.map((row) => row.status).join(",") === "mated,pregnant");
const outsiderMatings = expectOk("outsider mating query does not fail", await asUser(db, userC, () => db.query("select * from public.sheep_matings")));
check("outsider sees no mating", outsiderMatings.rows.length === 0);
expectError("nobody calls the check of a mating by name", await asUser(db, userA, () => db.query("select public.check_sheep_mating()")), "permission denied");
await new Promise((resolve) => setTimeout(resolve, 20));
const lambed = expectOk(
  "worker records that the ewe lambed, with one lamb born dead",
  await asUser(
    db,
    userB,
    async () =>
      (
        await db.query(
          "update public.sheep_matings set status = 'lambed', lambed_on = $2, stillborn_count = 1 where id = $1 returning status, lambed_on, stillborn_count, updated_at",
          [mated.id, "2026-12-10"],
        )
      ).rows[0],
  ),
);
check(
  "the lambing is stored and the server moves updated_at forward",
  lambed?.status === "lambed" &&
    dayOf(lambed?.lambed_on) === "2026-12-10" &&
    lambed?.stillborn_count === 1 &&
    new Date(lambed?.updated_at) > new Date(mated?.updated_at),
);
const outsiderChangesMating = expectOk(
  "outsider mating change request does not fail",
  await asUser(db, userC, () => db.query("update public.sheep_matings set notes = 'Hacked' where id = $1", [mated.id])),
);
check("outsider cannot change a mating", outsiderChangesMating.affectedRows === 0);
const removedMating = expectOk(
  "owner marks the second mating as deleted",
  await asUser(
    db,
    userA,
    async () => (await db.query("update public.sheep_matings set deleted_at = now() where id = $1 returning deleted_at", [matedWithoutRam.id])).rows[0],
  ),
);
check("the mark is stored", removedMating?.deleted_at != null);
expectError(
  "a mating is never hard-deleted",
  await asUser(db, userA, () => db.query("delete from public.sheep_matings where id = $1", [mated.id])),
  "permission denied",
);
const pulledMatings = expectOk(
  "another device pulls the matings changed after its last sync",
  await asUser(db, userB, () =>
    db.query("select id, deleted_at from public.sheep_matings where farm_id = $1 and updated_at > $2 order by updated_at, id", [farm.id, mated.updated_at]),
  ),
);
check(
  "the pull returns the lambing and the deleted mating with its mark",
  pulledMatings.rows.some((row) => row.id === mated.id) && pulledMatings.rows.some((row) => row.id === matedWithoutRam.id && row.deleted_at != null),
  `${pulledMatings.rows.length} rows`,
);

// Tasks: what the farm has to do, for every member; a task for several animals has one row per animal.
const taskSql =
  "insert into public.farm_tasks (farm_id, title, kind, species, due_on, health_kind, health_title, health_next_due_on, health_withdrawal_until, notes) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning *";
const dewormTask = expectOk(
  "owner adds a task for several animals that writes a deworming on each health card",
  await asUser(
    db,
    userA,
    async () =>
      (await db.query(taskSql, [farm.id, "Deworm the ewes", "health", "sheep", "2026-12-20", "deworming", "Albendazole", "2027-03-20", null, null])).rows[0],
  ),
);
check(
  "the task is stored as entered, not completed, dated by the server",
  dewormTask?.kind === "health" &&
    dayOf(dewormTask?.due_on) === "2026-12-20" &&
    dewormTask?.completed_at === null &&
    dewormTask?.health_kind === "deworming" &&
    dayOf(dewormTask?.health_next_due_on) === "2027-03-20" &&
    new Date(dewormTask?.updated_at).getFullYear() > 2020,
);
const hayTask = expectOk(
  "worker adds a task of the whole farm",
  await asUser(db, userB, async () => (await db.query(taskSql, [farm.id, "Buy hay", "feed", null, "2026-12-16", null, null, null, null, "two bales"])).rows[0]),
);
check(
  "without a species or a health card the task is kept all the same",
  hayTask?.species === null && hayTask?.health_kind === null && hayTask?.notes === "two bales",
);
expectError(
  "a task without a title is refused",
  await asUser(db, userA, () => db.query(taskSql, [farm.id, "  ", "general", null, "2026-12-16", null, null, null, null, null])),
  "farm_tasks_title_check",
);
expectError(
  "a kind the app does not know is refused",
  await asUser(db, userA, () => db.query(taskSql, [farm.id, "Shear", "shearing", null, "2026-12-16", null, null, null, null, null])),
  "farm_tasks_kind_check",
);
expectError(
  "a species the app does not know is refused",
  await asUser(db, userA, () => db.query(taskSql, [farm.id, "Feed", "feed", "goats", "2026-12-16", null, null, null, null, null])),
  "farm_tasks_species_check",
);
expectError(
  "a health kind the app does not know is refused",
  await asUser(db, userA, () => db.query(taskSql, [farm.id, "Care", "health", "sheep", "2026-12-16", "surgery", "x", null, null, null])),
  "farm_tasks_health_kind_check",
);
expectError(
  "a health title too long for a health card is refused",
  await asUser(db, userA, () => db.query(taskSql, [farm.id, "Care", "health", "sheep", "2026-12-16", "vaccination", "x".repeat(81), null, null, null])),
  "farm_tasks_health_title_check",
);
expectError(
  "an outsider cannot add a task",
  await asUser(db, userC, () => db.query(taskSql, [farm.id, "Hack", "general", null, "2026-12-16", null, null, null, null, null])),
  "row-level security",
);
const taskAnimalSql = "insert into public.farm_task_animals (task_id, sheep_id, farm_id) values ($1, $2, $3) returning *";
const eweRow = expectOk(
  "owner puts the ewe on the task",
  await asUser(db, userA, async () => (await db.query(taskAnimalSql, [dewormTask.id, ewe.id, farm.id])).rows[0]),
);
check("the animal's row is stored, not done", eweRow?.done_at === null && eweRow?.health_record_id === null);
const otherEweRow = expectOk(
  "worker puts the second ewe on the task",
  await asUser(db, userB, async () => (await db.query(taskAnimalSql, [dewormTask.id, otherEwe.id, farm.id])).rows[0]),
);
expectError(
  "an animal is on a task once",
  await asUser(db, userA, () => db.query(taskAnimalSql, [dewormTask.id, ewe.id, farm.id])),
  "farm_task_animals_task_sheep_key",
);
const otherFarmSheep = expectOk(
  "an animal of the second farm",
  await asUser(db, userA, () => insertSheep(db, { farm_id: otherFarm.id, tag_number: "B-0001", sex: "female" })),
);
expectError(
  "an animal of another farm cannot be put on the task",
  await asUser(db, userA, () => db.query(taskAnimalSql, [dewormTask.id, otherFarmSheep.id, farm.id])),
  "farm_task_animals_sheep_fkey",
);
expectError(
  "a row pointing at a task of another farm is rejected",
  await asUser(db, userA, () => db.query(taskAnimalSql, [dewormTask.id, ram.id, otherFarm.id])),
  "farm_task_animals_task_fkey",
);
expectError(
  "an outsider cannot put an animal on a task",
  await asUser(db, userC, () => db.query(taskAnimalSql, [dewormTask.id, ewe.id, farm.id])),
  "row-level security",
);
const workerTasks = expectOk(
  "worker reads the tasks of the farm and their animals",
  await asUser(db, userB, () =>
    db.query(
      "select t.title, count(a.id) as animals from public.farm_tasks t left join public.farm_task_animals a on a.task_id = t.id where t.farm_id = $1 group by t.id, t.title, t.due_on order by t.due_on",
      [farm.id],
    ),
  ),
);
check(
  "both tasks, whoever entered them, with the animals of the first",
  workerTasks.rows.map((row) => `${row.title}:${row.animals}`).join(",") === "Buy hay:0,Deworm the ewes:2",
  workerTasks.rows.map((row) => `${row.title}:${row.animals}`).join(","),
);
const outsiderTasks = expectOk("outsider task query does not fail", await asUser(db, userC, () => db.query("select * from public.farm_tasks")));
const outsiderTaskAnimals = expectOk(
  "outsider task animals query does not fail",
  await asUser(db, userC, () => db.query("select * from public.farm_task_animals")),
);
check("outsider sees no task and no animal of one", outsiderTasks.rows.length === 0 && outsiderTaskAnimals.rows.length === 0);
await new Promise((resolve) => setTimeout(resolve, 20));
const ticked = expectOk(
  "worker ticks the ewe with the health event written for her",
  await asUser(
    db,
    userB,
    async () =>
      (
        await db.query(
          "update public.farm_task_animals set done_at = now(), health_record_id = $2 where id = $1 returning done_at, health_record_id, updated_at",
          [eweRow.id, pox.id],
        )
      ).rows[0],
  ),
);
check(
  "the tick is stored with the event and the server moves updated_at forward",
  ticked?.done_at != null && ticked?.health_record_id === pox.id && new Date(ticked?.updated_at) > new Date(eweRow?.updated_at),
);
const completed = expectOk(
  "owner marks the task of the farm completed",
  await asUser(
    db,
    userA,
    async () => (await db.query("update public.farm_tasks set completed_at = now() where id = $1 returning completed_at, updated_at", [hayTask.id])).rows[0],
  ),
);
check("the completion is stored", completed?.completed_at != null && new Date(completed?.updated_at) > new Date(hayTask?.updated_at));
const outsiderChangesTask = expectOk(
  "outsider task change request does not fail",
  await asUser(db, userC, () => db.query("update public.farm_tasks set title = 'Hacked' where id = $1", [hayTask.id])),
);
check("outsider cannot change a task", outsiderChangesTask.affectedRows === 0);
const removedTaskAnimal = expectOk(
  "owner marks the second ewe's row as deleted",
  await asUser(
    db,
    userA,
    async () => (await db.query("update public.farm_task_animals set deleted_at = now() where id = $1 returning deleted_at", [otherEweRow.id])).rows[0],
  ),
);
check("the mark is stored", removedTaskAnimal?.deleted_at != null);
expectError(
  "a task is never hard-deleted",
  await asUser(db, userA, () => db.query("delete from public.farm_tasks where id = $1", [hayTask.id])),
  "permission denied",
);
expectError(
  "an animal's row is never hard-deleted",
  await asUser(db, userA, () => db.query("delete from public.farm_task_animals where id = $1", [eweRow.id])),
  "permission denied",
);
const pulledTasks = expectOk(
  "another device pulls the tasks changed after its last sync",
  await asUser(db, userB, () =>
    db.query("select id, completed_at from public.farm_tasks where farm_id = $1 and updated_at > $2 order by updated_at, id", [farm.id, hayTask.updated_at]),
  ),
);
const pulledTaskAnimals = expectOk(
  "and the animals of the tasks changed after its last sync",
  await asUser(db, userB, () =>
    db.query("select id, done_at, deleted_at from public.farm_task_animals where farm_id = $1 and updated_at > $2 order by updated_at, id", [
      farm.id,
      otherEweRow.updated_at,
    ]),
  ),
);
check(
  "the pull returns the completed task, the ticked ewe and the deleted row with its mark",
  pulledTasks.rows.some((row) => row.id === hayTask.id && row.completed_at != null) &&
    pulledTaskAnimals.rows.some((row) => row.id === eweRow.id && row.done_at != null) &&
    pulledTaskAnimals.rows.some((row) => row.id === otherEweRow.id && row.deleted_at != null),
  `${pulledTasks.rows.length} tasks, ${pulledTaskAnimals.rows.length} rows`,
);

// Who did it. The server writes it, from the account the work came from: nobody signs for someone else.
{
  const who = async (table, id, column = "done_by") => (await db.query(`select ${column} as who from public.${table} where id = $1`, [id])).rows[0]?.who;
  const as = async (label, userId, sql, values) => expectOk(label, await asUser(db, userId, async () => (await db.query(sql, values)).rows[0]));

  check("a task that is done says who did it", (await who("farm_tasks", hayTask.id, "completed_by")) === userA);
  await as("worker corrects the notes of a task the owner did", userB, "update public.farm_tasks set notes = 'By the gate' where id = $1", [hayTask.id]);
  await as("and tries to sign for it", userB, "update public.farm_tasks set completed_by = $2 where id = $1", [hayTask.id, userB]);
  check("it is still the owner who did it", (await who("farm_tasks", hayTask.id, "completed_by")) === userA);
  await as("worker says that it is to do again", userB, "update public.farm_tasks set completed_at = null where id = $1", [hayTask.id]);
  check("nobody did it any more", (await who("farm_tasks", hayTask.id, "completed_by")) === null);
  await as("worker does it, in the name of the owner", userB, "update public.farm_tasks set completed_at = now(), completed_by = $2 where id = $1", [
    hayTask.id,
    userA,
  ]);
  check("the server writes the worker", (await who("farm_tasks", hayTask.id, "completed_by")) === userB);
  const offlineTask =
    "insert into public.farm_tasks (farm_id, title, kind, due_on, completed_at, completed_by) values ($1, $2, 'general', '2026-12-15', $3, $4) returning id";
  const doneBefore = await as("worker sends a task that was entered and done without a connection", userB, offlineTask, [
    farm.id,
    "Fence",
    "2026-12-15T10:00:00Z",
    userA,
  ]);
  check("it is theirs", (await who("farm_tasks", doneBefore.id, "completed_by")) === userB);
  const stillToDo = await as("and one that is still to do, with a name on it", userB, offlineTask, [farm.id, "Gate", null, userA]);
  check("which stays without a name", (await who("farm_tasks", stillToDo.id, "completed_by")) === null);

  check("an animal that is ticked says who ticked it", (await who("farm_task_animals", eweRow.id)) === userB);
  check("one that is not has nobody", (await who("farm_task_animals", otherEweRow.id)) === null);
  await as("owner tries to sign for the tick", userA, "update public.farm_task_animals set done_by = $2 where id = $1", [eweRow.id, userA]);
  check("it stays with the worker", (await who("farm_task_animals", eweRow.id)) === userB);
  // Taken back and done again without a connection, both reach the server as one new moment.
  await as("owner does the animal again, in one step", userA, "update public.farm_task_animals set done_at = now() + interval '1 second' where id = $1", [
    eweRow.id,
  ]);
  check("that tick is the owner's", (await who("farm_task_animals", eweRow.id)) === userA);
  await as("owner takes it back", userA, "update public.farm_task_animals set done_at = null, health_record_id = null where id = $1", [eweRow.id]);
  check("then nobody has ticked it", (await who("farm_task_animals", eweRow.id)) === null);

  check("a service of the upkeep says who did it", (await who("upkeep_records", serviced.id)) === userB);
  check("so does a purchase", (await who("upkeep_records", boughtDiesel.id)) === userA);
  await as(
    "worker corrects a purchase the owner made, and signs it",
    userB,
    "update public.upkeep_records set notes = 'At the station', done_by = $2 where id = $1",
    [boughtDiesel.id, userB],
  );
  check("it stays the owner's", (await who("upkeep_records", boughtDiesel.id)) === userA);

  check("a wash says who noted it", (await who("sheep_washes", washed.id)) === userB && (await who("sheep_washes", washedAlone.id)) === userA);
  await as("owner corrects its day, and signs it", userA, "update public.sheep_washes set washed_on = '2026-12-19', done_by = $2 where id = $1", [
    washed.id,
    userA,
  ]);
  check("it stays the worker's", (await who("sheep_washes", washed.id)) === userB);
  const forged = await as(
    "worker notes a wash in the name of the owner",
    userB,
    "insert into public.sheep_washes (farm_id, sheep_id, washed_on, done_by) values ($1, $2, '2026-12-22', $3) returning id, done_by",
    [farm.id, ram.id, userA],
  );
  check("the server writes the worker there too", forged.done_by === userB);
  // Work that comes from no account, by hand in the database, has no name.
  const byHand = (
    await db.query("insert into public.sheep_washes (farm_id, sheep_id, done_by) values ($1, $2, $3) returning done_by", [farm.id, ram.id, userA])
  ).rows[0];
  check("what comes from no account has no name", byHand.done_by === null);
}

// Family tree: child <- (sire, dam) <- four grandparents <- one great-grandparent.
const tree = {
  child: "22222222-0000-4000-8000-000000000001",
  sire: "22222222-0000-4000-8000-000000000002",
  dam: "22222222-0000-4000-8000-000000000003",
  sireSire: "22222222-0000-4000-8000-000000000004",
  sireDam: "22222222-0000-4000-8000-000000000005",
  damSire: "22222222-0000-4000-8000-000000000006",
  damDam: "22222222-0000-4000-8000-000000000007",
  sireSireSire: "22222222-0000-4000-8000-000000000008",
};
expectOk(
  "three-generation family is stored",
  await asUser(db, userA, () =>
    db.query(
      `insert into public.sheep (id, farm_id, tag_number, sex, sire_id, dam_id) values
         ($1, $9, 'T-child', 'female', $2, $3),
         ($2, $9, 'T-sire', 'male', $4, $5),
         ($3, $9, 'T-dam', 'female', $6, $7),
         ($4, $9, 'T-ss', 'male', $8, null),
         ($5, $9, 'T-sd', 'female', null, null),
         ($6, $9, 'T-ds', 'male', null, null),
         ($7, $9, 'T-dd', 'female', null, null),
         ($8, $9, 'T-sss', 'male', null, null)`,
      [tree.child, tree.sire, tree.dam, tree.sireSire, tree.sireDam, tree.damSire, tree.damDam, tree.sireSireSire, farm.id],
    ),
  ),
);
const ancestors = expectOk(
  "ancestors query runs for a farm member",
  await asUser(db, userA, () => db.query("select * from public.sheep_ancestors($1, 2) order by path", [tree.child])),
);
const pathById = Object.fromEntries(ancestors.rows.map((row) => [row.sheep_id, row.path]));
check(
  "two generations return each ancestor with its place in the tree",
  ancestors.rows.length === 7 &&
    pathById[tree.child] === "" &&
    pathById[tree.sire] === "S" &&
    pathById[tree.dam] === "D" &&
    pathById[tree.sireSire] === "SS" &&
    pathById[tree.sireDam] === "SD" &&
    pathById[tree.damSire] === "DS" &&
    pathById[tree.damDam] === "DD",
  JSON.stringify(ancestors.rows.map((row) => `${row.path || "self"}:${row.relation}:g${row.generation}`)),
);
const sireDamRow = ancestors.rows.find((row) => row.sheep_id === tree.sireDam);
check("each ancestor names the child it belongs to", sireDamRow?.child_id === tree.sire);
const threeGenerations = expectOk(
  "ancestors query with the default depth",
  await asUser(db, userA, () => db.query("select path from public.sheep_ancestors($1)", [tree.child])),
);
check(
  "three generations include the great-grandsire",
  threeGenerations.rows.length === 8 && threeGenerations.rows.some((row) => row.path === "SSS"),
  `${threeGenerations.rows.length} rows`,
);
const outsiderAncestors = expectOk(
  "ancestors query for an outsider does not fail",
  await asUser(db, userC, () => db.query("select * from public.sheep_ancestors($1)", [tree.child])),
);
check("outsider gets no family tree", outsiderAncestors.rows.length === 0);

// Sync push path: the app sends changed rows as an upsert on the id.
const upsertSql = `
  insert into public.sheep (id, farm_id, tag_number, sex, name, sire_id, dam_id, deleted_at)
  values ($1, $2, $3, $4, $5, $6, $7, $8)
  on conflict (id) do update set
    tag_number = excluded.tag_number,
    sex = excluded.sex,
    name = excluded.name,
    sire_id = excluded.sire_id,
    dam_id = excluded.dam_id,
    deleted_at = excluded.deleted_at
  returning name, updated_at, deleted_at`;
const pushedLambId = "33333333-0000-4000-8000-000000000001";
const firstPush = expectOk(
  "worker pushes a new lamb with parents (upsert)",
  await asUser(db, userB, async () => (await db.query(upsertSql, [pushedLambId, farm.id, "P-001", "male", "Bélier", tree.sire, tree.dam, null])).rows[0]),
);
await new Promise((resolve) => setTimeout(resolve, 20));
const secondPush = expectOk(
  "worker pushes an edit of the same lamb (upsert)",
  await asUser(db, userB, async () => (await db.query(upsertSql, [pushedLambId, farm.id, "P-001", "male", "Bélier 2", tree.sire, tree.dam, null])).rows[0]),
);
check(
  "the edit is stored and the server moves updated_at forward",
  secondPush?.name === "Bélier 2" && new Date(secondPush.updated_at) > new Date(firstPush.updated_at),
);
const deletePush = expectOk(
  "worker pushes a soft delete (upsert)",
  await asUser(
    db,
    userB,
    async () => (await db.query(upsertSql, [pushedLambId, farm.id, "P-001", "male", "Bélier 2", tree.sire, tree.dam, new Date().toISOString()])).rows[0],
  ),
);
check("the soft delete is stored", deletePush?.deleted_at != null);
const pullAfterCursor = expectOk(
  "another device pulls the changes made after its last sync",
  await asUser(db, userA, () =>
    db.query("select id, deleted_at from public.sheep where farm_id = $1 and updated_at > $2 order by updated_at", [farm.id, firstPush.updated_at]),
  ),
);
check(
  "the pull returns the changed row, including its deletion mark",
  pullAfterCursor.rows.some((row) => row.id === pushedLambId && row.deleted_at != null),
  `${pullAfterCursor.rows.length} rows`,
);
expectError(
  "outsider cannot overwrite a row through an upsert",
  await asUser(db, userC, () => db.query(upsertSql, [pushedLambId, farm.id, "P-001", "male", "Hacked", null, null, null])),
  "row-level security",
);

// Deleted animals stay out of every lineage.
const mistakenRamId = "44444444-0000-4000-8000-000000000001";
const mistakenLambId = "44444444-0000-4000-8000-000000000002";
expectOk(
  "a ram and its lamb are stored",
  await asUser(db, userA, () =>
    db.query(
      `insert into public.sheep (id, farm_id, tag_number, sex, sire_id) values
         ($1, $3, 'M-ram', 'male', null),
         ($2, $3, 'M-lamb', 'female', $1)`,
      [mistakenRamId, mistakenLambId, farm.id],
    ),
  ),
);
expectError(
  "an animal that has offspring cannot be deleted",
  await asUser(db, userA, () => db.query("update public.sheep set deleted_at = now() where id = $1", [mistakenRamId])),
  "cannot be deleted",
);
expectOk(
  "a family entered by mistake can be deleted in one request",
  await asUser(db, userA, () => db.query("update public.sheep set deleted_at = now() where id in ($1, $2)", [mistakenRamId, mistakenLambId])),
);
expectError(
  "a deleted animal cannot be chosen as a parent",
  await asUser(db, userA, () => insertSheep(db, { farm_id: farm.id, tag_number: "M-new", sex: "female", sire_id: mistakenRamId })),
  "sire must be a male",
);
expectError(
  "a deleted lamb cannot be restored while its parent is deleted",
  await asUser(db, userA, () => db.query("update public.sheep set deleted_at = null where id = $1", [mistakenLambId])),
  "sire must be a male",
);

// Safety net: even if a deleted ancestor existed, the family tree would not show it.
await db.exec("alter table public.sheep disable trigger sheep_check_parents");
await db.query("update public.sheep set deleted_at = now() where id = $1", [tree.sireDam]);
await db.exec("alter table public.sheep enable trigger sheep_check_parents");
const ancestorsWithoutDeleted = expectOk(
  "ancestors query after a forced deletion",
  await asUser(db, userA, () => db.query("select path from public.sheep_ancestors($1, 2)", [tree.child])),
);
check(
  "a deleted animal is never returned as an ancestor",
  ancestorsWithoutDeleted.rows.length === 6 && !ancestorsWithoutDeleted.rows.some((row) => row.path === "SD"),
  ancestorsWithoutDeleted.rows.map((row) => row.path || "self").join(","),
);
await db.query("update public.sheep set deleted_at = null where id = $1", [tree.sireDam]);

// Paged pull: rows written in one request share one updated_at, so the cursor is (updated_at, id).
const writtenTogether = expectOk(
  "five animals arrive in one request",
  await asUser(db, userA, () =>
    db.query(
      `insert into public.sheep (farm_id, tag_number, sex) values
         ($1, 'K-1', 'female'), ($1, 'K-2', 'female'), ($1, 'K-3', 'female'), ($1, 'K-4', 'female'), ($1, 'K-5', 'female')
       returning id, updated_at::text as updated_at`,
      [farm.id],
    ),
  ),
);
const sharedTimestamps = new Set(writtenTogether.rows.map((row) => row.updated_at));
check("rows written together share one updated_at", sharedTimestamps.size === 1);

const pulledIds = [];
let cursor = { updatedAt: writtenTogether.rows[0].updated_at, id: "00000000-0000-0000-0000-000000000000" };
for (let page = 0; page < 10; page += 1) {
  const pageResult = await asUser(db, userA, () =>
    db.query(
      `select id, updated_at::text as updated_at from public.sheep
       where farm_id = $1 and (updated_at, id) > ($2::timestamptz, $3::uuid)
       order by updated_at, id
       limit 2`,
      [farm.id, cursor.updatedAt, cursor.id],
    ),
  );
  if (!pageResult.ok || pageResult.result.rows.length === 0) {
    break;
  }
  const lastRow = pageResult.result.rows[pageResult.result.rows.length - 1];
  pulledIds.push(...pageResult.result.rows.map((row) => row.id));
  cursor = { updatedAt: lastRow.updated_at, id: lastRow.id };
}
const expectedIds = writtenTogether.rows.map((row) => row.id);
check(
  "a paged pull returns every row exactly once",
  expectedIds.every((id) => pulledIds.filter((pulledId) => pulledId === id).length === 1),
  `${pulledIds.length} rows in pages of 2`,
);

// Farm names: the server refuses what the app refuses.
const createFarmSql = "insert into public.farms (name) values ($1)";
expectError("a farm without a name is refused", await asUser(db, userA, () => db.query(createFarmSql, [""])), "farms_name_length");
expectError("a farm with a blank name is refused", await asUser(db, userA, () => db.query(createFarmSql, ["   "])), "farms_name_length");
expectError("a farm with a name of 61 characters is refused", await asUser(db, userA, () => db.query(createFarmSql, ["x".repeat(61)])), "farms_name_length");
const renameFarmSql = "update public.farms set name = $2 where id = $1 returning name";
expectError("a farm cannot be renamed to nothing", await asUser(db, userA, () => db.query(renameFarmSql, [otherFarm.id, ""])), "farms_name_length");
const longestName = expectOk("a farm takes a name of 60 characters", await asUser(db, userA, () => db.query(renameFarmSql, [otherFarm.id, "x".repeat(60)])));
check("the 60-character name is stored", longestName.rows[0]?.name.length === 60);

// Soft-deleting a farm.
const farmRemoval = expectOk(
  "owner soft-deletes the second farm",
  await asUser(db, userA, () => db.query("update public.farms set deleted_at = now() where id = $1", [otherFarm.id])),
);
check("farm soft delete changes one row", farmRemoval.affectedRows === 1);

// `supabase db push` puts no transaction around a file, so each of these opens and
// closes its own: it goes through whole or not at all, and its table locks hold.
{
  const isWhole = (file) => {
    const words = splitStatements(readFileSync(file, "utf8")).map((statement) =>
      statement
        .replace(/^(\s*--[^\n]*\n)+/, "")
        .trim()
        .toLowerCase(),
    );
    return words[0] === "begin;" && words.at(-1) === "commit;" && words.filter((word) => /^(begin|commit|rollback)\b/.test(word)).length === 2;
  };
  const later = migrationFiles.filter((file) => path.basename(file) >= "0012");
  check("every migration since 0012 is one transaction of its own", later.length >= 10 && later.every(isWhole));
}

// The moment its transaction began. Asked twice, a little apart, it stays the same
// only when a transaction was left open.
const openedAt = async (database) => (await database.query("select now()::text as at from pg_sleep(0.005)")).rows[0].at;

// A legacy conflict stops the upgrade, leaving both records available for review.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0012_"));
  const old = await createDatabase(migrationFiles.slice(0, step), projectDefaults.current);
  const id = (await asUser(old, userA, async () => (await old.query("insert into public.farms(name) values ('Before') returning id")).rows[0].id)).result;
  await old.query("insert into public.sheep(farm_id,tag_number,sex) values ($1,'OLD','male'),($1,'old','female')", [id]);
  const auditSql = readFileSync(path.join(migrationsFolder, "..", "tests", "stabilization-preflight.sql"), "utf8");
  const conflicts = async () => (await old.query(auditSql)).rows;
  const [animal, other] = (await old.query("select id from public.sheep order by (sex='male') desc")).rows;
  const beforeCheck = await conflicts();
  check("read-only preflight lists both tag identities", beforeCheck.length === 2 && beforeCheck.every((r) => r.issue === "duplicate_tag"));
  let stopped = false;
  try {
    await applyMigration(old, migrationFiles[step]);
  } catch (error) {
    stopped = error.code === "23505";
  }
  check(
    "conflicting identities abort the upgrade without changing either animal",
    stopped && (await old.query("select * from public.sheep")).rows.length === 2,
  );
  check(
    "a refused upgrade leaves nothing of itself behind and no transaction open",
    (await old.query("select 1 from pg_constraint where conname='sheep_tag_present'")).rows.length === 0 &&
      (await old.query("select 1 from pg_namespace n join pg_class c on c.relnamespace=n.oid where n.nspname='private' and c.relkind='r'")).rows.length === 0 &&
      (await openedAt(old)) !== (await openedAt(old)),
  );
  // Simulate a reviewed correction on a populated pre-upgrade fixture.
  await old.query("update public.sheep set tag_number='reviewed' where id=$1", [other.id]);
  const [scale, extraWeight] = (
    await old.query(
      `insert into public.sheep_weight_records(sheep_id,farm_id,measured_on,weight_kg)
    values($1,$2,'2026-12-15',42),($1,$2,'2026-12-15',43) returning id`,
      [animal.id, id],
    )
  ).rows;
  await old.query("update public.sheep set sire_id=$1 where id=$2", [animal.id, other.id]);
  await old.query("update public.sheep set dam_id=$1 where id=$2", [other.id, animal.id]);
  await old.query("update public.sheep set sale_date=current_date where id=$1", [animal.id]);
  await old.query("insert into public.sheep_prices(sheep_id,farm_id,purchase_price,sale_price) values($1,$2,30000,80000)", [other.id, id]);
  const issues = (await conflicts()).map((r) => r.issue);
  check(
    "preflight finds both conflicting weights and every cycle member",
    issues.filter((s) => s === "duplicate_weight").length === 2 && issues.filter((s) => s === "ancestry_cycle").length === 2,
  );
  check("preflight flags exit and price without exposing amounts", issues.includes("exit_dates") && issues.includes("active_sale"));
  await old.query("update public.sheep set dam_id=null,sale_date=null where id=$1", [animal.id]);
  await old.query("update public.sheep set status='sold',sale_date=current_date where id=$1", [other.id]);
  await old.query("update public.sheep_weight_records set deleted_at=now() where id=$1", [extraWeight.id]);
  const todo = (await old.query("insert into public.farm_tasks(farm_id,title,kind,due_on) values($1,'Before','general',current_date) returning id", [id]))
    .rows[0];
  await old.query("insert into public.farm_task_animals(task_id,farm_id,sheep_id,done_at) values($1,$2,$3,now())", [todo.id, id, animal.id]);
  check("reviewed legacy fixture has no conflicts before upgrade", (await conflicts()).length === 0);
  for (const migration of migrationFiles.slice(step)) await applyMigration(old, migration);
  const kept = await old.query(
    `select count(*) filter(where id=$1 and weight_kg=42 and deleted_at is null)::integer as active,
    count(*) filter(where id=$2 and weight_kg=43 and deleted_at is not null)::integer as history from public.sheep_weight_records`,
    [scale.id, extraWeight.id],
  );
  check("upgrade preserves accepted weight and retired history", kept.rows[0].active === 1 && kept.rows[0].history === 1);
  check(
    "upgrade retains parent, purchase and sale and repairs a stale completed task",
    (
      await old.query(
        `select 1 from public.sheep s
    join public.sheep_prices p on p.sheep_id=s.id join public.farm_tasks t on t.farm_id=s.farm_id where s.sire_id=$1
    and p.purchase_price=30000 and p.sale_price=80000 and p.sale_id=s.sale_id and t.completed_at is not null`,
        [animal.id],
      )
    ).rows.length === 1,
  );
  await old.close();
}
// A second populated database for rules that must hold even for older clients
// writing directly through the API, without any phone-side validation.
{
  const safety = await createDatabase(migrationFiles, projectDefaults.current);
  const runAsOwner = (sql, values = []) => asUser(safety, userA, () => safety.query(sql, values));
  const insert = async (tag, other = {}) => asUser(safety, userA, () => insertSheep(safety, { farm_id: herd, tag_number: tag, sex: "male", ...other }));
  const herd = (await runAsOwner("insert into public.farms(name) values ('Herd') returning id")).result.rows[0].id;
  const first = expectOk("retain identity when sold", await insert("É-01", { status: "sold", sale_date: "2026-01-01" }));
  expectError("trim and compare tag case across active sold identities", await insert(" \té-01\r"), "sheep_tag_key");
  expectError("empty tag is not an identity", await insert(" \t"), "sheep_tag_present");
  const weight = "insert into public.sheep_weight_records (sheep_id,farm_id,measured_on,weight_kg) values ($1,$2,'2026-01-01',$3)";
  expectOk("first weight for one day", await runAsOwner(weight, [first.id, herd, 42]));
  expectError("concurrent new weight cannot displace accepted weight", await runAsOwner(weight, [first.id, herd, 43]), "weight_day");
  await runAsOwner("update public.sheep_weight_records set deleted_at=now() where sheep_id=$1", [first.id]);
  expectOk("a withdrawn weight releases the day", await runAsOwner(weight, [first.id, herd, 43]));
  const last = (await insert("End")).result;
  let prev = last.id;
  for (let i = 0; i < 6; i++) prev = (await insert(`Ram-${i}`, { sire_id: prev })).result.id;
  expectError("no loop beyond the displayed pedigree", await runAsOwner("update public.sheep set sire_id=$1 where id=$2", [prev, last.id]), "ancestry cycle");
  expectError(
    "a multi-row batch cannot close a cycle",
    await runAsOwner("update public.sheep set sire_id=case id when $1 then $2::uuid else $1::uuid end where id in ($1,$2)", [first.id, last.id]),
    "ancestry cycle",
  );
  expectError(
    "an animal cannot have both exit dates",
    await runAsOwner("update public.sheep set status='dead',death_date=current_date where id=$1", [first.id]),
    "sheep_exit",
  );
  expectError("an exit requires a day", await runAsOwner("update public.sheep set status='sold' where id=$1", [last.id]), "sheep_exit");
  expectError("a sale price requires a sale", await runAsOwner(priceSql, [last.id, herd, 300, 500]), "sale requires");
  expectOk("purchase and sale for a sold animal", await runAsOwner(priceSql, [first.id, herd, 35000, 60000]));
  expectOk("return a sold animal to the flock", await runAsOwner("update public.sheep set sale_date=null,status='alive' where id=$1", [first.id]));
  const amounts = (await runAsOwner("select * from public.sheep_prices where deleted_at is null and sheep_id=$1", [first.id])).result.rows[0];
  check("purchase remains after the sale is withdrawn", Number(amounts?.purchase_price) === 35000 && amounts?.sale_price === null);

  const resold = (await runAsOwner("update public.sheep set status='sold',sale_date='2026-01-01' where id=$1 returning sale_id", [first.id])).result.rows[0];
  check("a replacement sale on the same day has a new identity", !!resold.sale_id && resold.sale_id !== first.sale_id);
  expectError(
    "old sale id cannot post an amount to a replacement",
    await runAsOwner("update public.sheep_prices set sale_price=45000,sale_id=$2 where sheep_id=$1", [first.id, first.sale_id]),
    "sale changed",
  );
  expectError(
    "a price without an identifiable sale must be reviewed",
    await runAsOwner("update public.sheep_prices set sale_price=45000,sale_id=null where sheep_id=$1", [first.id]),
    "sale changed",
  );
  expectOk(
    "current sale accepts the owner's price",
    await runAsOwner("update public.sheep_prices set sale_price=45000,sale_id=$2 where sheep_id=$1", [first.id, resold.sale_id]),
  );
  expectError(
    "old sale id cannot clear the price of a later sale",
    await runAsOwner("update public.sheep_prices set sale_price=null,sale_id=$2 where sheep_id=$1", [first.id, first.sale_id]),
    "sale changed",
  );
  expectError(
    "a prior decision cannot be reused",
    await runAsOwner("update public.sheep set sale_id=$2 where id=$1", [first.id, first.sale_id]),
    "sale_decisions_pkey",
  );
  const [keptPrice] = (await runAsOwner("select * from public.sheep_prices where sheep_id=$1", [first.id])).result.rows;
  check(
    "stale sale writes preserve both current amounts and id",
    keptPrice.sale_id === resold.sale_id && Number(keptPrice.purchase_price) === 35000 && Number(keptPrice.sale_price) === 45000,
  );
  expectOk("return after the replacement sale", await runAsOwner("update public.sheep set status='alive',sale_date=null where id=$1", [first.id]));

  // The terms of a sale: what was received on its day, and who owes the rest.
  {
    const seller = expectOk("a ram that is sold", await insert("Terms", { status: "sold", sale_date: "2026-01-02" }));
    const termsOf = (sale, other = {}) => ({ id: "5a1e0000-0000-4000-8000-000000000001", sale, received: 50000, buyer: "Ousmane", ...other });
    const change = "update public.sheep_prices set sale_terms=$2 where sheep_id=$1";
    const termed = `insert into public.sheep_prices (sheep_id,farm_id,purchase_price,sale_price,sale_id,sale_terms) values ($1,$2,$3,$4,$5,$6)`;
    const said = JSON.stringify(termsOf(seller.sale_id));
    expectOk("a part of the price was received, and Ousmane owes the rest", await runAsOwner(termed, [seller.id, herd, 35000, 80000, seller.sale_id, said]));
    const row = async (id = seller.id) => (await safety.query("select * from public.sheep_prices where sheep_id=$1", [id])).rows[0];
    check("the terms are kept as they were written", (await row()).sale_terms === said, (await row()).sale_terms);
    expectOk("a buyer without a name", await runAsOwner(change, [seller.id, JSON.stringify(termsOf(seller.sale_id, { buyer: null }))]));
    expectOk("nothing received yet", await runAsOwner(change, [seller.id, JSON.stringify(termsOf(seller.sale_id, { received: 0 }))]));
    const { buyer: _buyer, ...withoutBuyer } = termsOf(seller.sale_id);
    for (const [label, terms, rule] of [
      ["terms are not any text", "Ousmane", "invalid input syntax for type json"],
      ["nor a list", "[1]", "sheep_prices_sale_terms_check"],
      ["they say who, even when it is nobody", JSON.stringify(withoutBuyer), "sheep_prices_sale_terms_check"],
      ["a name is not blank", JSON.stringify(termsOf(seller.sale_id, { buyer: " " })), "sheep_prices_sale_terms_check"],
      ["and has at most 60 characters", JSON.stringify(termsOf(seller.sale_id, { buyer: "x".repeat(61) })), "sheep_prices_sale_terms_check"],
      ["what was received is a number", JSON.stringify(termsOf(seller.sale_id, { received: "50000" })), "sheep_prices_sale_terms_check"],
      ["and not less than nothing", JSON.stringify(termsOf(seller.sale_id, { received: -1 })), "sheep_prices_sale_terms_check"],
      ["the sale is one", JSON.stringify(termsOf("yesterday")), "invalid input syntax for type uuid"],
      ["terms are short", JSON.stringify({ ...termsOf(seller.sale_id), more: "x".repeat(400) }), "sheep_prices_sale_terms_check"],
      ["the rest is to be paid by a day", JSON.stringify(termsOf(seller.sale_id, { due: "after the feast" })), "sheep_prices_sale_due_check"],
      ["which is one of the calendar", JSON.stringify(termsOf(seller.sale_id, { due: "2026-02-30" })), "out of range"],
    ]) {
      expectError(label, await runAsOwner(change, [seller.id, terms]), rule);
    }
    expectOk("a day by which the rest is to be paid", await runAsOwner(change, [seller.id, JSON.stringify(termsOf(seller.sale_id, { due: "2026-02-28" }))]));
    expectOk("or none", await runAsOwner(change, [seller.id, JSON.stringify(termsOf(seller.sale_id, { due: null }))]));
    await runAsOwner(change, [seller.id, said]);
    expectOk(
      "an earlier version of the app corrects the price",
      await runAsOwner("update public.sheep_prices set sale_price=85000 where sheep_id=$1", [seller.id]),
    );
    check("which leaves the terms", (await row()).sale_terms === said && Number((await row()).sale_price) === 85000);

    await safety.query("insert into public.farm_members(farm_id,user_id,role,name) values ($1,$2,'worker','Moussa')", [herd, userB]);
    expectOk(
      "a worker puts the ram back in the flock",
      await asUser(safety, userB, () => safety.query("update public.sheep set status='alive',sale_date=null where id=$1", [seller.id])),
    );
    const back = await row();
    check(
      "the terms go with the price, and what he cost stays",
      back.sale_terms === null && back.sale_price === null && Number(back.purchase_price) === 35000 && back.deleted_at === null,
      JSON.stringify(back),
    );
    const archived = async (id) => (await safety.query("select sale_price,sale_terms from private.withdrawn_sales where sheep_id=$1", [id])).rows;
    const kept = await archived(seller.id);
    check(
      "both are kept among the withdrawn sales",
      kept.length === 1 && Number(kept[0].sale_price) === 85000 && kept[0].sale_terms === said,
      JSON.stringify(kept),
    );

    const alone = expectOk("a ram of the farm's own birth", await insert("Terms-2", { status: "sold", sale_date: "2026-01-02" }));
    const ofAlone = JSON.stringify(termsOf(alone.sale_id));
    await runAsOwner(termed, [alone.id, herd, null, 60000, alone.sale_id, ofAlone]);
    await runAsOwner("update public.sheep set sale_date='2026-01-03' where id=$1", [alone.id]);
    const corrected = await row(alone.id);
    check(
      "a day that is corrected makes another sale: the row of the first is put away whole",
      corrected.deleted_at !== null && Number(corrected.sale_price) === 60000 && corrected.sale_id === alone.sale_id && corrected.sale_terms === ofAlone,
      JSON.stringify(corrected),
    );
    const [{ sale_id: later }] = (await runAsOwner("select sale_id from public.sheep where id=$1", [alone.id])).result.rows;
    expectOk(
      "and written again for the other, under the id that the payments point to",
      await runAsOwner("update public.sheep_prices set deleted_at=null,sale_price=60000,sale_id=$2,sale_terms=$3 where sheep_id=$1", [
        alone.id,
        later,
        JSON.stringify(termsOf(later)),
      ]),
    );
    check("nothing else is asked of the terms", JSON.parse((await row(alone.id)).sale_terms).sale === later);

    // The day by which the rest is to be paid. Whoever knows it always says it, also when
    // there is none. Version 0.5.0 does not, and leaves it out of all that it corrects.
    for (const [name, purchase] of [
      ["a ram that was bought", 35000],
      ["a ram that was born here", null],
    ]) {
      const ram = expectOk(`${name}, to be paid by a day`, await insert(`Due-${purchase}`, { status: "sold", sale_date: "2026-01-02" }));
      const saleOf = async () => (await safety.query("select sale_id from public.sheep where id=$1", [ram.id])).rows[0].sale_id;
      const correct = async (other) =>
        runAsOwner("update public.sheep_prices set deleted_at=null,sale_price=80000,sale_id=$2,sale_terms=$3 where sheep_id=$1", [
          ram.id,
          await saleOf(),
          JSON.stringify(termsOf(await saleOf(), other)),
        ]);
      const sellOn = (day) => runAsOwner("update public.sheep set sale_date=$2 where id=$1", [ram.id, day]);
      const text = async () => (await row(ram.id)).sale_terms;
      const said = async (other) => JSON.stringify(termsOf(await saleOf(), other));
      const first = await said({ due: "2026-02-28" });
      await runAsOwner(termed, [ram.id, herd, purchase, 80000, await saleOf(), first]);

      expectOk(`${name}: 0.5.0 corrects what was received`, await correct({ received: 60000 }));
      check(`${name}: the day stays, as the new app writes it`, (await text()) === (await said({ received: 60000, due: "2026-02-28" })), await text());
      expectOk(`${name}: and again`, await correct({ received: 55000, buyer: null }));
      check(`${name}: each time`, (await text()) === (await said({ received: 55000, buyer: null, due: "2026-02-28" })), await text());

      await sellOn("2026-01-05");
      expectOk(`${name}: 0.5.0 corrects the day of the sale, which makes another one of it`, await correct({}));
      check(`${name}: the day stays then too`, (await text()) === (await said({ due: "2026-02-28" })), await text());
      await sellOn("2026-03-01");
      expectOk(`${name}: sold later than that day`, await correct({}));
      check(`${name}: which is no day for it any more`, (await text()) === (await said({})), await text());

      await sellOn("2026-01-06");
      expectOk(`${name}: the owner says another day`, await correct({ due: "2026-02-10" }));
      expectOk(`${name}: and takes it away`, await correct({ due: null }));
      check(`${name}: nothing brings it back`, (await text()) === (await said({ due: null })), await text());
      expectOk(`${name}: 0.5.0 corrects what was received after that`, await correct({ received: 0 }));
      check(`${name}: there is still none`, (await text()) === (await said({ received: 0 })), await text());
      await sellOn("2026-01-07");
      expectOk(`${name}: and the day of the sale`, await correct({ received: 0 }));
      check(`${name}: nor after that`, (await text()) === (await said({ received: 0 })), await text());

      expectOk(`${name}: a day once more`, await correct({ due: "2026-02-20" }));
      const otherDebt = { id: "5a1e0000-0000-4000-8000-000000000002" };
      expectOk(`${name}: another debt of the same sale`, await correct(otherDebt));
      check(`${name}: has no day of the first one`, (await text()) === (await said(otherDebt)), await text());
      expectOk(`${name}: paid whole`, await runAsOwner(change, [ram.id, null]));
      check(`${name}: nothing is left of the terms`, (await text()) === null);
    }
  }

  const plan = (
    await runAsOwner(
      `insert into public.farm_tasks(farm_id,title,kind,due_on,health_kind,health_title)
    values ($1,'Both','health',current_date,'vaccination','PPR') returning id`,
      [herd],
    )
  ).result.rows[0].id;
  const item = (await runAsOwner("insert into public.farm_task_animals(task_id,sheep_id,farm_id) values($1,$2,$3) returning *", [plan, first.id, herd])).result
    .rows[0];
  const event = (
    await runAsOwner("insert into public.sheep_health_records(sheep_id,farm_id,kind,title) values ($1,$2,'vaccination','PPR') returning id", [last.id, herd])
  ).result.rows[0].id;
  expectError(
    "care must belong to the animal on the task",
    await runAsOwner("update public.farm_task_animals set done_at=now(), health_record_id=$1 where id=$2", [event, item.id]),
    "farm_task_animals_health",
  );
  const completion = async () => (await runAsOwner("select completed_at from public.farm_tasks where id=$1", [plan])).result.rows[0].completed_at;
  await runAsOwner("update public.sheep set status='dead',death_date=current_date where id=$1", [first.id]);
  check("no remaining eligible animals is not an open task", (await completion()) !== null);
  expectError(
    "a departed animal cannot receive a new tick",
    await runAsOwner("update public.farm_task_animals set done_at=now() where id=$1", [item.id]),
    "not in the flock",
  );
  await runAsOwner("update public.sheep set status='alive',death_date=null where id=$1", [first.id]);
  check("an unfinished item is actionable again when returned to the flock", (await completion()) === null);
  const request = {
    ...item,
    done_at: new Date().toISOString(),
    health_record_id: randomUUID(),
    event: { title: "PPR", kind: "vaccination", recorded_on: "2026-12-09" },
  };
  const apply = "select public.apply_task_check($1::jsonb) as result";
  expectError("checklist RPC does not bypass membership", await asUser(safety, userC, () => safety.query(apply, [request])), "not available");
  expectOk("tick and log care in a single transaction", await runAsOwner(apply, [request]));
  expectOk("a different request for the same tick is idempotent", await runAsOwner(apply, [{ ...request, health_record_id: randomUUID() }]));
  check(
    "only one new event and parent reconciled",
    (await runAsOwner("select id from public.sheep_health_records where sheep_id=$1", [first.id])).result.rows.length === 1 && (await completion()) !== null,
  );

  expectError(
    "a health removal cannot strand a completed checklist",
    await runAsOwner("update public.sheep_health_records set deleted_at=now() where id=$1", [request.health_record_id]),
    "undo the checklist",
  );
  check(
    "refused direct removal preserves both halves of the completion",
    (
      await runAsOwner(
        `select 1 from public.farm_task_animals a join public.sheep_health_records h on a.health_record_id=h.id
      where a.id=$1 and a.done_at is not null and h.deleted_at is null`,
        [item.id],
      )
    ).result.rows.length === 1,
  );
  await runAsOwner("update public.sheep_health_records set deleted_at=now() where id=$1", [event]);
  const archived = (await runAsOwner("insert into public.farm_task_animals(task_id,sheep_id,farm_id) values($1,$2,$3) returning id", [plan, last.id, herd]))
    .result.rows[0].id;
  expectError(
    "a new completed link cannot point at retired care",
    await runAsOwner("update public.farm_task_animals set done_at=now(),health_record_id=$1 where id=$2", [event, archived]),
    "undo the checklist",
  );

  // Care dates two people went by, and care dates two people confirmed. The
  // whole rule is in the database: an older app or a plain request meets it too.
  {
    const patient = (await insert("Care-1", { sex: "female" })).result;
    const treat = (
      await runAsOwner(
        `insert into public.farm_tasks(farm_id,title,kind,due_on,health_kind,health_title,health_withdrawal_until)
         values ($1,'Treat','health','2026-12-15','treatment','Care','2026-12-22') returning id`,
        [herd],
      )
    ).result.rows[0].id;
    const line = (await runAsOwner("insert into public.farm_task_animals(task_id,sheep_id,farm_id) values($1,$2,$3) returning *", [treat, patient.id, herd]))
      .result.rows[0];
    const completion = (until, due = null) => ({
      ...line,
      done_at: new Date().toISOString(),
      health_record_id: randomUUID(),
      observed_plan: { due, until },
      event: { title: "Care", kind: "treatment", recorded_on: "2026-12-15", next_due_on: due, withdrawal_until: until },
    });
    const given = completion("2026-12-22");
    expectOk("a treatment completed under the task's own dates", await runAsOwner(apply, [given]));
    // Read as the administrator, as text: the moment of the row says whether anything was written.
    const held = async () =>
      (
        await safety.query(
          `select next_due_on::text as due, withdrawal_until::text as until, plan_review::jsonb as review, notes, updated_at::text as moment
           from public.sheep_health_records where id=$1`,
          [given.health_record_id],
        )
      ).rows[0];
    const unchanged = async (row) => JSON.stringify(await held()) === JSON.stringify(row);
    let row = await held();
    check("the same dates on the phone and on the task ask nothing", row.review === null && row.until === "2026-12-22");

    const older = completion("2027-01-05");
    expectOk("a second completion of the item, made under older dates", await runAsOwner(apply, [older]));
    row = await held();
    const question = row.review?.id;
    check(
      "the dates the second person went by are kept, whoever came first, and the longer withdrawal applies",
      !!question &&
        row.until === "2027-01-05" &&
        row.review.wasUntil === "2027-01-05" &&
        row.review.nowUntil === "2026-12-22" &&
        row.review.choices === undefined,
    );
    check(
      "the second completion wrote no event of its own",
      (await safety.query("select count(*)::int as events from public.sheep_health_records where sheep_id=$1", [patient.id])).rows[0].events === 1,
    );
    expectOk("the same second completion, sent again", await runAsOwner(apply, [older]));
    check("a retry is the same observation: the event and its moment are untouched", await unchanged(row));

    const patch = (assignment, values = []) =>
      runAsOwner(`update public.sheep_health_records set ${assignment} where id='${given.health_record_id}' returning id`, values);
    const answer = (to, until, due = null) => patch("plan_review=$1", [JSON.stringify({ answer: to, due, until })]);
    expectError(
      "dates under a question cannot be settled column by column",
      await patch("plan_review=null, withdrawal_until='2026-12-22'"),
      "confirm the care dates first",
    );
    expectError("nor moved while the question stands", await patch("withdrawal_until='2026-12-22'"), "confirm the care dates first");
    expectError(
      "nor can a request put another question in its place",
      await patch(`plan_review='{"wasDue":null,"nowDue":null,"wasUntil":null,"nowUntil":null}'`),
      "confirm the care dates first",
    );
    expectError("an answer names a question of this event", await answer(randomUUID(), "2026-12-22"), "no such question");
    expectError(
      "an answer holds both dates, also the one that is none",
      await patch("plan_review=$1", [JSON.stringify({ answer: question, until: "2026-12-22" })]),
      "both care dates",
    );
    check("what was refused changed nothing", await unchanged(row));
    expectOk("a note is not a date", await patch("notes='Left flank'"));

    const taken = expectOk("the first whole answer", await answer(question, "2026-12-22"));
    row = await held();
    check(
      "is exactly the pair that stands, with no question left and the note kept",
      taken.rows.length === 1 && row.review === null && row.until === "2026-12-22" && row.due === null && row.notes === "Left flank",
    );
    const again = expectOk("the same answer, sent again or chosen by someone else", await answer(question, "2026-12-22"));
    check("writes nothing", again.rows.length === 0 && (await unchanged(row)));

    const second = expectOk("a different answer to the question already answered", await answer(question, "2027-01-05", "2027-01-12"));
    row = await held();
    const both = row.review?.id;
    check(
      "both whole answers wait side by side under a new question, never one day of each",
      second.rows.length === 1 &&
        !!both &&
        both !== question &&
        row.review.choices === true &&
        row.review.wasDue === null &&
        row.review.wasUntil === "2026-12-22" &&
        row.review.nowDue === "2027-01-12" &&
        row.review.nowUntil === "2027-01-05",
    );
    check("meanwhile the later withdrawal and the earlier next care apply", row.until === "2027-01-05" && row.due === "2027-01-12");
    const repeated = expectOk("the different answer, sent again", await answer(question, "2027-01-05", "2027-01-12"));
    check("is not a third answer", repeated.rows.length === 0 && (await unchanged(row)));

    expectOk("a third person answers the first question yet another way", await answer(question, "2026-12-30"));
    row = await held();
    const three = row.review?.id;
    check(
      "their dates join the open question, which is a new one for whoever answers next",
      !!three && three !== both && row.review.more?.length === 1 && row.review.more[0].until === "2026-12-30" && row.review.more[0].due === null,
    );
    check("and the careful dates still apply", row.until === "2027-01-05" && row.due === "2027-01-12");
    const late = expectOk("an answer to the question that was replaced, with dates already side by side", await answer(both, "2026-12-22"));
    check("decides nothing: what it answered is no longer what is asked", late.rows.length === 0 && (await unchanged(row)));

    expectOk("someone sees every pair and decides", await answer(three, "2027-01-05", "2026-12-28"));
    row = await held();
    check("the decision is exactly that pair", row.review === null && row.due === "2026-12-28" && row.until === "2027-01-05");
    let written = 0;
    for (const [to, until, due] of [
      [question, "2026-12-22", null],
      [question, "2027-01-05", "2027-01-12"],
      [question, "2026-12-30", null],
      [both, "2026-12-22", null],
      [three, "2027-01-05", "2026-12-28"],
    ]) {
      const replay = await answer(to, until, due);
      written += replay.ok ? replay.result.rows.length : 1;
    }
    check("no earlier answer reopens the decision when its request arrives again", written === 0 && (await unchanged(row)));
    expectOk("the older completion arrives once more", await runAsOwner(apply, [older]));
    check("nor does an observation the decision already weighed", await unchanged(row));

    expectOk("a third completion, under dates nobody has seen", await runAsOwner(apply, [completion("2027-02-01")]));
    row = await held();
    check(
      "new instructions are a new question about the same single event",
      row.review?.wasUntil === "2027-02-01" && row.review.nowUntil === "2027-01-05" && row.until === "2027-02-01" && row.due === "2026-12-28",
    );
    const asking = row.review.id;
    expectOk("a fourth completion, under yet other dates, while that question is open", await runAsOwner(apply, [completion("2027-03-01", "2027-01-20")]));
    row = await held();
    check(
      "its plan joins the open question as a whole pair, and the careful dates follow",
      row.review?.id !== asking &&
        row.review.wasUntil === "2027-02-01" &&
        row.review.more?.length === 1 &&
        row.review.more[0].until === "2027-03-01" &&
        row.review.more[0].due === "2027-01-20" &&
        row.until === "2027-03-01" &&
        row.due === "2026-12-28",
    );
    const outsider = await asUser(safety, userC, () =>
      safety.query("update public.sheep_health_records set plan_review=$1 where id=$2 returning id", [
        JSON.stringify({ answer: row.review.id, due: null, until: null }),
        given.health_record_id,
      ]),
    );
    check("someone outside the farm answers nothing", outsider.ok && outsider.result.rows.length === 0 && (await unchanged(row)));
    expectError("what was asked and answered is not readable through the API", await runAsOwner("select 1 from private.care_reviews"), "permission denied");

    const eventSql = `insert into public.sheep_health_records(farm_id,sheep_id,kind,title,recorded_on,withdrawal_until,plan_review)
      values($1,$2,'treatment','Dip','2026-12-15','2027-01-05',$3) returning plan_review::jsonb as review`;
    const asked = expectOk(
      "a new event may arrive with a first question",
      await runAsOwner(eventSql, [
        herd,
        patient.id,
        JSON.stringify({ id: randomUUID(), choices: true, wasDue: null, nowDue: null, wasUntil: "2026-12-22", nowUntil: "2027-01-05" }),
      ]),
    );
    const named = asked.rows[0].review;
    check(
      "the server names it, and only the server says that people confirmed its dates",
      /^[0-9a-f-]{36}$/.test(named.id) &&
        named.choices === undefined &&
        (await safety.query("select count(*)::int as known from private.care_reviews where id=$1", [named.id])).rows[0].known === 1,
    );
    expectError(
      "a new event cannot arrive as an answer",
      await runAsOwner(eventSql, [herd, patient.id, JSON.stringify({ answer: named.id, due: null, until: null })]),
      "no care dates to answer",
    );
  }

  // A report of care whose task has changed since, and an answer sent twice.
  // Again the whole rule is in the database, for any app that writes there.
  {
    const answerSql = "update public.sheep_health_records set plan_review=$1 where id=$2 returning id";
    const eventsOf = async (sheepId) =>
      (
        await safety.query(
          `select id, kind, title, recorded_on::text as day, next_due_on::text as due, withdrawal_until::text as until,
                  plan_review::jsonb as review, updated_at::text as moment, deleted_at
           from public.sheep_health_records where sheep_id=$1 order by created_at, id`,
          [sheepId],
        )
      ).rows;
    const same = async (sheepId, rows) => JSON.stringify(await eventsOf(sheepId)) === JSON.stringify(rows);
    const lineOf = async (id) => (await safety.query("select done_at, health_record_id from public.farm_task_animals where id=$1", [id])).rows[0];
    const taskFor = async (care) =>
      (
        await runAsOwner(
          `insert into public.farm_tasks(farm_id,title,kind,due_on,health_kind,health_title,health_withdrawal_until)
           values ($1,'Round',$2,'2026-12-15',$3,$4,$5) returning id`,
          [herd, care ? "health" : "general", care?.kind ?? null, care?.title ?? null, care ? "2027-01-05" : null],
        )
      ).result.rows[0].id;
    const lineFor = async (task, tag) => {
      const animal = (await insert(tag, { sex: "female" })).result;
      const line = (await runAsOwner("insert into public.farm_task_animals(task_id,sheep_id,farm_id) values($1,$2,$3) returning *", [task, animal.id, herd]))
        .result.rows[0];
      return { animal: animal.id, line };
    };
    // What a phone sends for a tick: with the care it gave, or with none.
    const report = (line, care) => ({
      ...line,
      done_at: new Date().toISOString(),
      health_record_id: care ? randomUUID() : null,
      observed_plan: care ? { due: null, until: "2027-01-05" } : null,
      event: care ? { kind: care.kind, title: care.title, recorded_on: "2026-12-15", next_due_on: null, withdrawal_until: "2027-01-05" } : null,
    });
    const given = { kind: "treatment", title: "Care" };
    const keptBeside = (review, was, now) =>
      !!review?.id &&
      review.wasKind === was.kind &&
      review.wasTitle === was.title &&
      review.nowKind === (now?.kind ?? null) &&
      review.nowTitle === (now?.title ?? null);

    // The task no longer plans a care.
    const plain = await taskFor(null);
    const one = await lineFor(plain, "Report-1");
    expectOk("an item completed on a task that plans no care", await runAsOwner(apply, [report(one.line, null)]));
    const late = report(one.line, given);
    expectOk("the treatment someone else gave for it, under the task as their phone had it", await runAsOwner(apply, [late]));
    let events = await eventsOf(one.animal);
    check(
      "is written, once, as it was reported, and still holds the animal back",
      events.length === 1 &&
        events[0].id === late.health_record_id &&
        events[0].kind === "treatment" &&
        events[0].title === "Care" &&
        events[0].until === "2027-01-05",
      JSON.stringify(events),
    );
    check(
      "what was reported is kept beside a task that says nothing, for a person to check",
      keptBeside(events[0]?.review, given, null) && events[0].review.wasUntil === "2027-01-05" && events[0].review.nowUntil === null,
    );
    check("the item stays completed and is the one that owns the event", (await lineOf(one.line.id)).health_record_id === late.health_record_id);
    expectOk("the same report, sent again", await runAsOwner(apply, [late]));
    expectOk("and once more as another request", await runAsOwner(apply, [{ ...late, health_record_id: randomUUID() }]));
    check("is one dose: nothing was added or moved", await same(one.animal, events));

    const two = await lineFor(plain, "Report-2");
    const early = report(two.line, given);
    expectOk("the treatment arrives before the completion without care", await runAsOwner(apply, [early]));
    events = await eventsOf(two.animal);
    check(
      "it is taken, no longer refused, with the same question",
      events.length === 1 && events[0].title === "Care" && events[0].until === "2027-01-05" && keptBeside(events[0].review, given, null),
      JSON.stringify(events),
    );
    expectOk("then the completion without care", await runAsOwner(apply, [report(two.line, null)]));
    check("which changes nothing of it", (await same(two.animal, events)) && (await lineOf(two.line.id)).health_record_id === early.health_record_id);

    // The task plans another product, or another kind of care.
    for (const [words, planned] of [
      ["another product", { kind: "treatment", title: "Care Plus" }],
      ["another kind of care", { kind: "deworming", title: "Care" }],
    ]) {
      const changed = await taskFor(planned);
      const first = await lineFor(changed, `${planned.title}-${planned.kind}-1`);
      const matching = report(first.line, planned);
      expectOk(`${words}: a completion that reports what the task says`, await runAsOwner(apply, [matching]));
      events = await eventsOf(first.animal);
      check(`${words}: is one event with nothing to check`, events.length === 1 && events[0].review === null && events[0].title === planned.title);
      const differing = report(first.line, given);
      expectOk(`${words}: a second completion that reports the care of the older task`, await runAsOwner(apply, [differing]));
      events = await eventsOf(first.animal);
      check(
        `${words}: adds no dose, and what it reported is kept beside the event`,
        events.length === 1 && events[0].kind === planned.kind && events[0].title === planned.title && keptBeside(events[0].review, given, planned),
        JSON.stringify(events),
      );
      expectOk(`${words}: both reports again`, await runAsOwner(apply, [differing]));
      expectOk(`${words}: in either order`, await runAsOwner(apply, [{ ...matching, health_record_id: randomUUID() }]));
      check(`${words}: change nothing`, await same(first.animal, events));

      const second = await lineFor(changed, `${planned.title}-${planned.kind}-2`);
      expectOk(`${words}: the older report arrives first`, await runAsOwner(apply, [report(second.line, given)]));
      const reversed = await eventsOf(second.animal);
      check(
        `${words}: the event says what was reported, not what the task plans, with the same question as in the other order`,
        reversed.length === 1 &&
          reversed[0].kind === given.kind &&
          reversed[0].title === given.title &&
          reversed[0].until === "2027-01-05" &&
          JSON.stringify({ ...reversed[0].review, id: null }) === JSON.stringify({ ...events[0].review, id: null }),
        JSON.stringify(reversed),
      );
      expectOk(`${words}: then the completion that matches the task`, await runAsOwner(apply, [report(second.line, planned)]));
      check(`${words}: which changes nothing`, await same(second.animal, reversed));
    }
    const strict = await lineFor(await taskFor(given), "Report-3");
    expectError("a task that plans a care still needs one with its first tick", await runAsOwner(apply, [report(strict.line, null)]), "health event required");

    // An answer is the whole care. One the server already has writes nothing.
    events = await eventsOf(one.animal);
    const event = events[0].id;
    const answer = (to, care, more = "") => runAsOwner(answerSql.replace(" where", `${more} where`), [JSON.stringify({ answer: to, ...care }), event]);
    const whole = { kind: "treatment", title: "Care", day: "2026-12-18", due: "2026-12-28", until: "2026-12-22" };
    for (const [column, value] of [
      ["title", "'Care forte'"],
      ["kind", "'deworming'"],
      ["recorded_on", "'2026-12-14'"],
    ]) {
      expectError(
        `${column} of a care under a question changes with a whole answer only`,
        await runAsOwner(`update public.sheep_health_records set ${column}=${value} where id=$1`, [event]),
        "confirm the care dates first",
      );
    }
    expectError(
      "an answer names the care whole or not at all",
      await answer(events[0].review.id, { kind: "treatment", due: null, until: null }),
      "names the care whole",
    );
    const taken = expectOk("the whole answer to the open question", await answer(events[0].review.id, whole));
    let [row] = await eventsOf(one.animal);
    check(
      "is the care that stands: what was given, its day and both dates",
      taken.rows.length === 1 &&
        row.review === null &&
        row.kind === "treatment" &&
        row.title === "Care" &&
        row.day === "2026-12-18" &&
        row.due === "2026-12-28" &&
        row.until === "2026-12-22",
      JSON.stringify(row),
    );
    expectOk(
      "someone who read the 18th corrects the day to the 17th",
      await runAsOwner("update public.sheep_health_records set recorded_on='2026-12-17' where id=$1", [event]),
    );
    [row] = await eventsOf(one.animal);
    const sentAgain = expectOk("the accepted answer arrives again", await answer(events[0].review.id, whole));
    check("and writes nothing: the 17th stands", sentAgain.rows.length === 0 && (await same(one.animal, [row])) && row.day === "2026-12-17");
    const beside = expectOk(
      "the same answer from a build that sent the day as a column beside it",
      await answer(events[0].review.id, { due: whole.due, until: whole.until }, ", recorded_on='2026-12-18'"),
    );
    check("cannot bring the 18th back either", beside.rows.length === 0 && (await same(one.animal, [row])));

    const otherDay = expectOk(
      "a different day for the same dates, as an answer to the question already answered",
      await answer(events[0].review.id, { ...whole, day: "2026-12-16" }),
    );
    [row] = await eventsOf(one.animal);
    check(
      "is kept beside the day that stands, which it does not replace",
      otherDay.rows.length === 1 &&
        row.day === "2026-12-17" &&
        row.review.choices === true &&
        row.review.wasDay === "2026-12-17" &&
        row.review.nowDay === "2026-12-16" &&
        row.review.wasKind === undefined &&
        row.due === "2026-12-28" &&
        row.until === "2026-12-22",
      JSON.stringify(row),
    );
    expectOk(
      "another care, as one more answer to the first question",
      await answer(events[0].review.id, { ...whole, day: "2026-12-17", kind: "deworming", title: "Care forte" }),
    );
    [row] = await eventsOf(one.animal);
    check(
      "joins the open question whole, never as a kind here and a product there",
      row.kind === "treatment" &&
        row.title === "Care" &&
        row.review.more?.length === 1 &&
        row.review.more[0].kind === "deworming" &&
        row.review.more[0].title === "Care forte",
      JSON.stringify(row),
    );
    expectOk(
      "someone sees every side and decides",
      await answer(row.review.id, { kind: "deworming", title: "Care forte", day: "2026-12-16", due: null, until: "2026-12-30" }),
    );
    [row] = await eventsOf(one.animal);
    check(
      "the decision is exactly that care",
      row.review === null &&
        row.kind === "deworming" &&
        row.title === "Care forte" &&
        row.day === "2026-12-16" &&
        row.due === null &&
        row.until === "2026-12-30",
      JSON.stringify(row),
    );
    let written = 0;
    for (const [to, care] of [
      [events[0].review.id, whole],
      [events[0].review.id, { ...whole, day: "2026-12-16" }],
      [events[0].review.id, { ...whole, day: "2026-12-17", kind: "deworming", title: "Care forte" }],
    ]) {
      const replay = await answer(to, care);
      written += replay.ok ? replay.result.rows.length : 1;
    }
    check("no earlier answer, sent again, reopens it or moves its day", written === 0 && (await same(one.animal, [row])));
    expectOk("nor does the first report, arriving once more", await runAsOwner(apply, [{ ...late, health_record_id: randomUUID() }]));
    check("the care and the item are as decided", (await same(one.animal, [row])) && (await lineOf(one.line.id)).health_record_id === event);
    expectError(
      "a question says that the care differs with both sides whole",
      await runAsOwner(
        `insert into public.sheep_health_records(farm_id,sheep_id,kind,title,recorded_on,plan_review)
         values($1,$2,'treatment','Dip','2026-12-15',$3)`,
        [herd, one.animal, JSON.stringify({ wasDue: null, nowDue: null, wasUntil: null, nowUntil: null, wasKind: "treatment" })],
      ),
      "care_review_dates",
    );
  }

  // Run only the database calculation, never a delivery. Exercise the
  // calendar limits in the server's own time zone, including the tie breaker.
  const registration = await runAsOwner(
    `insert into public.push_tokens(user_id,farm_id,device_id,token,platform)
     values($1,$2,'fixture','sample','android') returning id`,
    [userA, herd],
  );
  const recipient = registration.result.rows[0].id;
  const daily = async () => {
    const result = await asRole(safety, "service_role", null, () =>
      safety.query("select care,births from public.daily_reminders() where registration=$1", [recipient]),
    );
    if (!result.ok) throw new Error(result.error);
    return result.result.rows.map((row) => [Number(row.care), Number(row.births)]);
  };
  for (const [index, offset] of [7, 8, -1].entries()) {
    const ewe = (await insert(`Due-${index}`, { sex: "female" })).result;
    const saved = await runAsOwner(
      `insert into public.sheep_matings(farm_id,ewe_id,mated_on,expected_lambing_on)
       values($1,$2,current_date - 150,current_date + $3::int)`,
      [herd, ewe.id, offset],
    );
    if (!saved.ok) throw new Error(saved.error);
  }
  const carePlan = await runAsOwner(
    `insert into public.sheep_health_records(farm_id,sheep_id,kind,title,recorded_on,next_due_on,created_at) values
       ($1,$2,'vaccination','Épreuve',current_date-2,current_date+3,now()-interval '1 minute'),
       ($1,$2,'vaccination','Later',current_date-2,current_date+4,now()),
       ($1,$2,'deworming','Épreuve',current_date-2,current_date-1,now())`,
    [herd, first.id],
  );
  if (!carePlan.ok) throw new Error(carePlan.error);
  check("daily job includes overdue and the third care or seventh lambing day, not the day after", JSON.stringify(await daily()) === "[[2,2]]");
  const newerDose = await runAsOwner(
    `insert into public.sheep_health_records(farm_id,sheep_id,kind,title,recorded_on,next_due_on,created_at)
     values($1,$2,'vaccination',$3,current_date-2,null,now()) returning id`,
    [herd, first.id, "\téPREUVE\u00a0"],
  );
  check("same-day normalized vaccine with no next date supersedes the vaccine but not deworming", JSON.stringify(await daily()) === "[[1,2]]");
  const undo = await runAsOwner("update public.sheep_health_records set deleted_at=now() where id=$1", [newerDose.result.rows[0].id]);
  if (!undo.ok) throw new Error(undo.error);
  check("a soft-deleted latest event no longer resolves an active reminder", JSON.stringify(await daily()) === "[[2,2]]");

  // What was reported is not what was planned, and a report has a day: the
  // rule on the server alone, counted by the same function as the daily job.
  {
    const base = (await daily())[0][0];
    const today = (await safety.query("select current_date::text as day")).rows[0].day;
    const careDue = async () => (await daily())[0]?.[0] ?? 0;
    const answerSql = "update public.sheep_health_records set plan_review=$1 where id=$2 returning id";
    // An animal whose Vaccine B is due tomorrow, from an event of last year.
    const dueTomorrow = async (tag) => {
      const animal = (await insert(tag, { sex: "female" })).result.id;
      const earlier = await runAsOwner(
        `insert into public.sheep_health_records(farm_id,sheep_id,kind,title,recorded_on,next_due_on)
         values($1,$2,'vaccination','Vaccine B',current_date-200,current_date+1)`,
        [herd, animal],
      );
      if (!earlier.ok) throw new Error(earlier.error);
      return animal;
    };
    const taskOf = async (kind, title, until = null) =>
      (
        await runAsOwner(
          `insert into public.farm_tasks(farm_id,title,kind,due_on,health_kind,health_title,health_withdrawal_until)
           values ($1,'Round','health',current_date,$2,$3,$4) returning id`,
          [herd, kind, title, until],
        )
      ).result.rows[0].id;
    const lineOn = async (task, animal) =>
      (await runAsOwner("insert into public.farm_task_animals(task_id,sheep_id,farm_id) values($1,$2,$3) returning *", [task, animal, herd])).result.rows[0];
    const reportOf = (line, kind, title, day, until = null) => ({
      ...line,
      done_at: new Date().toISOString(),
      health_record_id: randomUUID(),
      observed_plan: { due: null, until },
      event: { kind, title, recorded_on: day, next_due_on: null, withdrawal_until: until },
    });
    // All but the event of last year, which alone is due after that many days.
    const given = async (animal) =>
      (
        await safety.query(
          `select id, title, recorded_on::text as day, next_due_on::text as due, withdrawal_until::text as until,
                  plan_review::jsonb as review, updated_at::text as moment
           from public.sheep_health_records where sheep_id=$1 and next_due_on is distinct from recorded_on + 201 and deleted_at is null order by created_at, id`,
          [animal],
        )
      ).rows;
    const same = async (animal, rows) => JSON.stringify(await given(animal)) === JSON.stringify(rows);

    const vaccinate = await taskOf("vaccination", "Vaccine B");
    const alone = await dueTomorrow("Planned-1");
    check("a vaccine due tomorrow is counted", (await careDue()) === base + 1);
    expectOk(
      "the only report for an item names another vaccine than its task plans",
      await runAsOwner(apply, [reportOf(await lineOn(vaccinate, alone), "vaccination", "Vaccine A", today)]),
    );
    let events = await given(alone);
    check(
      "the event says what was reported, with what the task plans beside it",
      events.length === 1 && events[0].title === "Vaccine A" && events[0].review?.wasTitle === "Vaccine A" && events[0].review.nowTitle === "Vaccine B",
      JSON.stringify(events),
    );
    check("what a task plans was not given: its reminder still counts", (await careDue()) === base + 1);

    const both = await dueTomorrow("Planned-2");
    const shared = await lineOn(vaccinate, both);
    expectOk("someone reports the vaccine the task plans", await runAsOwner(apply, [reportOf(shared, "vaccination", "Vaccine B", today)]));
    check("with nothing to check it was given: that animal's reminder is settled", (await careDue()) === base + 1);
    const otherVaccine = reportOf(shared, "vaccination", "Vaccine A", today);
    expectOk("someone else reports another vaccine for the same tick", await runAsOwner(apply, [otherVaccine]));
    events = await given(both);
    check(
      "it is one event with both products kept",
      events.length === 1 && events[0].title === "Vaccine B" && events[0].review?.wasTitle === "Vaccine A" && events[0].review.nowTitle === "Vaccine B",
      JSON.stringify(events),
    );
    check("while two people disagree the vaccine is not counted as given: it is due again", (await careDue()) === base + 2);
    expectOk("the other report again", await runAsOwner(apply, [otherVaccine]));
    check("changes neither the event nor the count", (await same(both, events)) && (await careDue()) === base + 2);
    expectOk(
      "someone decides that the task's vaccine was given",
      await runAsOwner(answerSql, [
        JSON.stringify({ answer: events[0].review.id, kind: "vaccination", title: "Vaccine B", day: today, due: null, until: null }),
        events[0].id,
      ]),
    );
    check("its reminder is then settled like any vaccination's", (await careDue()) === base + 1);
    const second = await runAsOwner(
      `insert into public.sheep_health_records(farm_id,sheep_id,kind,title,recorded_on,next_due_on,plan_review)
       values($1,$2,'vaccination','Vaccine B',current_date,current_date+2,$3)`,
      [
        herd,
        alone,
        JSON.stringify({
          wasDue: null,
          nowDue: null,
          wasUntil: null,
          nowUntil: null,
          wasKind: "vaccination",
          wasTitle: "Vaccine B",
          nowKind: "vaccination",
          nowTitle: "Vaccine C",
        }),
      ],
    );
    if (!second.ok) throw new Error(second.error);
    check("a vaccine due from an event still to be checked and from the one before it counts once", (await careDue()) === base + 1);

    // One tick reported on two days.
    const treat = await taskOf("treatment", "Care", "2027-01-05");
    const report = (line, day) => reportOf(line, "treatment", "Care", day, "2027-01-05");
    const days = {};
    for (const [tag, order] of [
      ["Day-1", ["2026-12-18", "2026-12-19"]],
      ["Day-2", ["2026-12-19", "2026-12-18"]],
    ]) {
      const animal = (await insert(tag, { sex: "female" })).result.id;
      const line = await lineOn(treat, animal);
      const [first, later] = order.map((day) => report(line, day));
      expectOk(`${tag}: a tick reported on ${order[0]}`, await runAsOwner(apply, [first]));
      expectOk(`${tag}: the same tick reported on ${order[1]} by someone else`, await runAsOwner(apply, [later]));
      const rows = await given(animal);
      check(
        `${tag}: is one event on the day that came first, with both days kept for a person`,
        rows.length === 1 &&
          rows[0].day === order[0] &&
          rows[0].until === "2027-01-05" &&
          rows[0].review?.wasDay === order[1] &&
          rows[0].review.nowDay === order[0] &&
          rows[0].review.wasKind === undefined &&
          rows[0].review.choices === undefined,
        JSON.stringify(rows),
      );
      expectOk(`${tag}: both reports again`, await runAsOwner(apply, [{ ...later, health_record_id: randomUUID() }]));
      expectOk(`${tag}: in either order`, await runAsOwner(apply, [{ ...first, health_record_id: randomUUID() }]));
      check(`${tag}: add no side and no dose`, await same(animal, rows));
      days[tag] = { animal, line, rows };
    }
    const chosen = days["Day-1"];
    expectOk(
      "someone who sees both days chooses the other one",
      await runAsOwner(answerSql, [
        JSON.stringify({ answer: chosen.rows[0].review.id, kind: "treatment", title: "Care", day: "2026-12-19", due: null, until: "2027-01-05" }),
        chosen.rows[0].id,
      ]),
    );
    const decided = await given(chosen.animal);
    check("the event has that day and nothing left to check", decided.length === 1 && decided[0].day === "2026-12-19" && decided[0].review === null);
    for (const day of ["2026-12-18", "2026-12-19"]) {
      expectOk(`the report of ${day} arrives once more`, await runAsOwner(apply, [report(chosen.line, day)]));
    }
    check("neither day asks again once someone has chosen", await same(chosen.animal, decided));
    const sameDay = (await insert("Day-3", { sex: "female" })).result.id;
    const together = await lineOn(treat, sameDay);
    expectOk("two people report a tick on the same day", await runAsOwner(apply, [report(together, "2026-12-18")]));
    expectOk("the second of them", await runAsOwner(apply, [report(together, "2026-12-18")]));
    const one = await given(sameDay);
    check("which is one event with nothing to check", one.length === 1 && one[0].day === "2026-12-18" && one[0].review === null, JSON.stringify(one));
  }
  await safety.close();
}

// A project that already asks about care dates in the form 0014 wrote. The
// question gets its identity, its dates stay, and what was settled is not touched.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0016_"));
  const old = await createDatabase(migrationFiles.slice(0, step), projectDefaults.current);
  const asOwner = async (sql, values = []) => {
    const outcome = await asUser(old, userA, () => old.query(sql, values));
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result.rows;
  };
  const [{ id: farm }] = await asOwner("insert into public.farms(name) values ('Asked') returning id");
  const [{ id: task }] = await asOwner(
    `insert into public.farm_tasks(farm_id,title,kind,due_on,health_kind,health_title,health_next_due_on,health_withdrawal_until)
     values ($1,'Treat','health','2026-12-15','treatment','Care','2027-01-12','2027-01-05') returning id`,
    [farm],
  );
  const events = [];
  for (const tag of ["Q-1", "Q-2"]) {
    const [animal] = await asOwner("insert into public.sheep(farm_id,tag_number,sex) values ($1,$2,'female') returning id", [farm, tag]);
    const [item] = await asOwner("insert into public.farm_task_animals(task_id,sheep_id,farm_id) values($1,$2,$3) returning *", [task, animal.id, farm]);
    events.push(randomUUID());
    await asOwner("select public.apply_task_check($1::jsonb)", [
      {
        ...item,
        done_at: new Date().toISOString(),
        health_record_id: events.at(-1),
        observed_plan: { due: "2026-12-28", until: "2026-12-22" },
        event: { title: "Care", kind: "treatment", recorded_on: "2026-12-15", next_due_on: "2026-12-28", withdrawal_until: "2026-12-22" },
      },
    ]);
  }
  // The second was settled the only way there was: every column in one request.
  await asOwner("update public.sheep_health_records set plan_review=null,next_due_on='2027-01-12',withdrawal_until='2027-01-05' where id=$1", [events[1]]);
  const stored = async (id) =>
    (
      await old.query(
        `select next_due_on::text as due, withdrawal_until::text as until, plan_review::jsonb as review, updated_at::text as moment
         from public.sheep_health_records where id=$1`,
        [id],
      )
    ).rows[0];
  const [open, settled] = [await stored(events[0]), await stored(events[1])];
  check(
    "the populated project asks one question in the older form and has one settled event",
    open.review !== null && open.review.id === undefined && open.due === "2026-12-28" && open.until === "2027-01-05" && settled.review === null,
  );
  await applyMigration(old, migrationFiles[step]);
  const identified = await stored(events[0]);
  const { id: question, ...dates } = identified.review;
  check(
    "the upgrade names the open question and keeps its four dates and the dates in force",
    /^[0-9a-f-]{36}$/.test(question) && JSON.stringify(dates) === JSON.stringify(open.review) && identified.due === open.due && identified.until === open.until,
  );
  check("its row has a new moment, so every phone reads the identity", identified.moment !== open.moment);
  check(
    "both sides of the question are on record for a completion that arrives late",
    (await old.query("select jsonb_array_length(plans) as pairs from private.care_reviews where id=$1 and event_id=$2", [question, events[0]])).rows[0]
      ?.pairs === 2,
  );
  check("what was settled before is exactly as it was", JSON.stringify(await stored(events[1])) === JSON.stringify(settled));
  expectError(
    "the older way of settling is closed to every app",
    await asUser(old, userA, () =>
      old.query("update public.sheep_health_records set plan_review=null,next_due_on='2027-01-12',withdrawal_until='2026-12-22' where id=$1", [events[0]]),
    ),
    "confirm the care dates first",
  );
  await asOwner("update public.sheep_health_records set plan_review=$1 where id=$2", [
    JSON.stringify({ answer: question, due: "2027-01-12", until: "2027-01-05" }),
    events[0],
  ]);
  const answered = await stored(events[0]);
  check("the named question takes a whole answer", answered.review === null && answered.due === "2027-01-12" && answered.until === "2027-01-05");
  await old.close();
}
// A project that already holds questions, answers and weighed plans as 0016
// wrote them, without the care or the day in them.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0017_"));
  const old = await createDatabase(migrationFiles.slice(0, step), projectDefaults.current);
  const asOwner = async (sql, values = []) => {
    const outcome = await asUser(old, userA, () => old.query(sql, values));
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result.rows;
  };
  const [{ id: farm }] = await asOwner("insert into public.farms(name) values ('Weighed') returning id");
  const [{ id: task }] = await asOwner(
    `insert into public.farm_tasks(farm_id,title,kind,due_on,health_kind,health_title,health_withdrawal_until)
     values ($1,'Treat','health','2026-12-15','treatment','Care','2027-01-05') returning id`,
    [farm],
  );
  const applySql = "select public.apply_task_check($1::jsonb)";
  const answerSql = "update public.sheep_health_records set plan_review=$1 where id=$2 returning id";
  const completions = [];
  for (const tag of ["W-1", "W-2"]) {
    const [animal] = await asOwner("insert into public.sheep(farm_id,tag_number,sex) values ($1,$2,'female') returning id", [farm, tag]);
    const [item] = await asOwner("insert into public.farm_task_animals(task_id,sheep_id,farm_id) values($1,$2,$3) returning *", [task, animal.id, farm]);
    // Given under an older plan, so the server asks: until December 22 then, January 5 now.
    const first = {
      ...item,
      done_at: new Date().toISOString(),
      health_record_id: randomUUID(),
      observed_plan: { due: null, until: "2026-12-22" },
      event: { title: "Care", kind: "treatment", recorded_on: "2026-12-15", next_due_on: null, withdrawal_until: "2026-12-22" },
    };
    await asOwner(applySql, [first]);
    completions.push(first);
  }
  const stored = async (id) =>
    (
      await old.query(
        `select kind, title, recorded_on::text as day, next_due_on::text as due, withdrawal_until::text as until, plan_review::jsonb as review, updated_at::text as moment
         from public.sheep_health_records where id=$1`,
        [id],
      )
    ).rows[0];
  const [open, settled] = completions.map((completion) => completion.health_record_id);
  // The second was answered the way 0016 took answers: both dates, nothing else.
  const answered = (await stored(settled)).review.id;
  const legacy = JSON.stringify({ answer: answered, due: null, until: "2026-12-22" });
  await asOwner(answerSql, [legacy, settled]);
  const before = [await stored(open), await stored(settled)];
  check(
    "the populated project has one open question and one answered, neither naming a care",
    before[0].review?.wasKind === undefined && before[0].until === "2027-01-05" && before[1].review === null && before[1].until === "2026-12-22",
  );
  await applyMigration(old, migrationFiles[step]);
  check(
    "the upgrade rewrites no event: questions, dates and moments are as they were",
    JSON.stringify([await stored(open), await stored(settled)]) === JSON.stringify(before),
  );
  const replayed = await asOwner(answerSql, [legacy, settled]);
  check("an answer taken before the upgrade, sent again in its older form, still writes nothing", replayed.length === 0);
  await asOwner(applySql, [{ ...completions[0], health_record_id: randomUUID() }]);
  check("a plan weighed before the upgrade is not asked about again", JSON.stringify([await stored(open), await stored(settled)]) === JSON.stringify(before));
  await asOwner(answerSql, [
    JSON.stringify({ answer: before[0].review.id, kind: "treatment", title: "Care", day: "2026-12-14", due: null, until: "2027-01-05" }),
    open,
  ]);
  const whole = await stored(open);
  check(
    "the question it left open takes a whole answer, its day included",
    whole.review === null && whole.day === "2026-12-14" && whole.until === "2027-01-05" && whole.title === "Care",
  );
  await old.close();
}
// A project where 0017 already wrote an event with the product its task
// planned, and weighed reports without a day.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0018_"));
  const old = await createDatabase(migrationFiles.slice(0, step), projectDefaults.current);
  const asOwner = async (sql, values = []) => {
    const outcome = await asUser(old, userA, () => old.query(sql, values));
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result.rows;
  };
  const today = (await old.query("select current_date::text as day")).rows[0].day;
  const [{ id: farm }] = await asOwner("insert into public.farms(name) values ('Planned') returning id");
  const [{ id: registration }] = await asOwner(
    "insert into public.push_tokens(user_id,farm_id,device_id,token,platform) values($1,$2,'fixture','sample','android') returning id",
    [userA, farm],
  );
  const careDue = async () => {
    const result = await asRole(old, "service_role", null, () => old.query("select care from public.daily_reminders() where registration=$1", [registration]));
    if (!result.ok) throw new Error(result.error);
    return Number(result.result.rows[0]?.care ?? 0);
  };
  const applySql = "select public.apply_task_check($1::jsonb)";
  const ticked = async (tag, plannedKind, plannedTitle, reported) => {
    const [animal] = await asOwner("insert into public.sheep(farm_id,tag_number,sex) values ($1,$2,'female') returning id", [farm, tag]);
    const [task] = await asOwner(
      "insert into public.farm_tasks(farm_id,title,kind,due_on,health_kind,health_title) values ($1,'Round','health',current_date,$2,$3) returning id",
      [farm, plannedKind, plannedTitle],
    );
    const [item] = await asOwner("insert into public.farm_task_animals(task_id,sheep_id,farm_id) values($1,$2,$3) returning *", [task.id, animal.id, farm]);
    const request = (day) => ({
      ...item,
      done_at: new Date().toISOString(),
      health_record_id: randomUUID(),
      observed_plan: { due: null, until: null },
      event: { ...reported, recorded_on: day, next_due_on: null, withdrawal_until: null },
    });
    const first = request(today);
    await asOwner(applySql, [first]);
    return { animal: animal.id, id: first.health_record_id, request };
  };
  const stored = async (id) =>
    (
      await old.query(
        "select title, recorded_on::text as day, plan_review::jsonb as review, updated_at::text as moment from public.sheep_health_records where id=$1",
        [id],
      )
    ).rows[0];
  // Vaccine B is due tomorrow. The task plans B, and the only report says A.
  const planned = await ticked("U-1", "vaccination", "Vaccine B", { kind: "vaccination", title: "Vaccine A" });
  await asOwner(
    "insert into public.sheep_health_records(farm_id,sheep_id,kind,title,recorded_on,next_due_on) values($1,$2,'vaccination','Vaccine B',current_date-200,current_date+1)",
    [farm, planned.animal],
  );
  const plain = await ticked("U-2", "treatment", "Care", { kind: "treatment", title: "Care" });
  const before = [await stored(planned.id), await stored(plain.id)];
  check(
    "the populated project holds an event under the product its task planned, which hides the vaccine that is due",
    before[0].title === "Vaccine B" && before[0].review?.wasTitle === "Vaccine A" && before[1].review === null && (await careDue()) === 0,
    JSON.stringify(before),
  );
  await applyMigration(old, migrationFiles[step]);
  check("the upgrade rewrites no event", JSON.stringify([await stored(planned.id), await stored(plain.id)]) === JSON.stringify(before));
  check("and the vaccine is due again while that care is still to be checked", (await careDue()) === 1);
  await asOwner(applySql, [plain.request(today)]);
  check(
    "a report weighed before the upgrade, without its day, is not asked about on the same day",
    JSON.stringify(await stored(plain.id)) === JSON.stringify(before[1]),
  );
  const yesterday = (await old.query("select (current_date-1)::text as day")).rows[0].day;
  await asOwner(applySql, [plain.request(yesterday)]);
  const asked = await stored(plain.id);
  check(
    "a report of another day is kept beside it from now on",
    asked.day === today && asked.review?.wasDay === yesterday && asked.review.nowDay === today,
    JSON.stringify(asked),
  );
  await old.close();
}
// A project on 0018 with completed checklists: a task removed after its tick,
// and events corrected since. What a report or an undo does there from 0019 on.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0019_"));
  const old = await createDatabase(migrationFiles.slice(0, step), projectDefaults.current);
  const asOwner = async (sql, values = []) => {
    const outcome = await asUser(old, userA, () => old.query(sql, values));
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result.rows;
  };
  const [{ id: farm }] = await asOwner("insert into public.farms(name) values ('Removed') returning id");
  const applySql = "select public.apply_task_check($1::jsonb) as answer";
  const apply = async (request) => (await asOwner(applySql, [request]))[0].answer;
  const attempt = (request) => asUser(old, userA, () => old.query(applySql, [request]));
  const planned = { due: "2027-01-12", until: "2027-01-05" };
  const given = { title: "Care", kind: "treatment", recorded_on: "2026-12-15", next_due_on: planned.due, withdrawal_until: planned.until };
  // One task with one animal, and the item as the phones have read it.
  const prepared = async (tag) => {
    const [animal] = await asOwner("insert into public.sheep(farm_id,tag_number,sex) values ($1,$2,'female') returning id", [farm, tag]);
    const [task] = await asOwner(
      `insert into public.farm_tasks(farm_id,title,kind,due_on,health_kind,health_title,health_next_due_on,health_withdrawal_until)
       values ($1,'Treat','health','2026-12-15','treatment','Care',$2,$3) returning id`,
      [farm, planned.due, planned.until],
    );
    const [item] = await asOwner("insert into public.farm_task_animals(task_id,sheep_id,farm_id) values($1,$2,$3) returning *", [task.id, animal.id, farm]);
    const report = (event = {}) => ({
      ...item,
      done_at: new Date().toISOString(),
      health_record_id: randomUUID(),
      observed_plan: planned,
      event: { ...given, ...event },
    });
    return { animal: animal.id, task: task.id, item, report };
  };
  const removeTask = (task) => asOwner("update public.farm_tasks set deleted_at=now() where id=$1", [task]);
  const events = async (animal) =>
    (
      await old.query(
        `select id, title, recorded_on::text as day, next_due_on::text as due, withdrawal_until::text as until, plan_review::jsonb as review, deleted_at is not null as removed
         from public.sheep_health_records where sheep_id=$1 order by created_at, id`,
        [animal],
      )
    ).rows;
  const itemNow = async (id) => (await old.query("select *, done_at is not null as done from public.farm_task_animals where id=$1", [id])).rows[0];
  const undo = (item, removed) => ({
    ...item,
    done_at: null,
    health_record_id: null,
    removed_id: item.health_record_id,
    ...(removed ? { observed_plan: { removed } } : {}),
  });
  const careOf = (event) => ({ kind: "treatment", title: event.title, day: event.day, due: event.due, until: event.until, review: event.review?.id ?? null });

  // The project before the upgrade: ticked, ticked then removed, and ticked then extended.
  const reported = await prepared("R-1");
  const ticked = await prepared("R-2");
  const extended = await prepared("R-3");
  const kept = await prepared("R-4");
  for (const one of [ticked, extended, kept]) await apply(one.report());
  await removeTask(reported.task);
  await removeTask(ticked.task);
  const refusedReport = await attempt(reported.report());
  check("before the upgrade, care given on a removed task is refused", !refusedReport.ok && /task not available/.test(refusedReport.error));

  const tables = ["farms", "sheep", "farm_tasks", "farm_task_animals", "sheep_health_records"];
  const everything = async () => {
    const rows = {};
    for (const table of tables) rows[table] = (await old.query(`select to_jsonb(t)::text as row from public.${table} t order by id`)).rows;
    return JSON.stringify(rows);
  };
  const before = await everything();
  await applyMigration(old, migrationFiles[step]);
  check("the upgrade rewrites no farm, animal, task, tick or event", (await everything()) === before);
  const [allowed] = (
    await old.query(
      `select has_function_privilege('authenticated',$1,'execute') as app, has_function_privilege('anon',$1,'execute') as visitor,
              has_function_privilege('service_role',$1,'execute') as service`,
      ["public.apply_task_check(jsonb)"],
    )
  ).rows;
  check("the replaced function is still for signed-in people only", allowed.app && !allowed.visitor && !allowed.service, JSON.stringify(allowed));

  // Care given on a task that someone removed.
  const late = reported.report();
  await apply(late);
  const [written, ...none] = await events(reported.animal);
  check(
    "care given on a removed task is on the animal, with its withdrawal and a question",
    none.length === 0 && written.id === late.health_record_id && written.until === planned.until && written.due === planned.due && !written.removed,
    JSON.stringify(written),
  );
  check(
    "the question says that no task plans that care now",
    written.review?.wasTitle === "Care" && written.review.nowTitle === null && written.review.nowKind === null && written.review.nowUntil === null,
    JSON.stringify(written.review),
  );
  check(
    "the task stays removed and its item is tied to the event",
    (await old.query("select deleted_at is not null as removed from public.farm_tasks where id=$1", [reported.task])).rows[0].removed &&
      (await itemNow(reported.item.id)).health_record_id === written.id,
  );
  await apply(late);
  check("the same report sent again writes nothing more", JSON.stringify(await events(reported.animal)) === JSON.stringify([written]));
  const stranger = await asUser(old, userB, () => old.query(applySql, [reported.report()]));
  check("someone outside the farm still cannot report on it", !stranger.ok);

  // The first event of a removed task's tick was removed by itself.
  const [first] = await events(ticked.animal);
  await asOwner("update public.sheep_health_records set deleted_at=now() where id=$1", [first.id]);
  const second = ticked.report();
  await apply(second);
  const afterSecond = await events(ticked.animal);
  const standing = afterSecond.filter((event) => !event.removed);
  check(
    "a second report after the first event was removed is the one event of the item",
    afterSecond.length === 2 && standing.length === 1 && standing[0].id === second.health_record_id && standing[0].until === planned.until,
    JSON.stringify(afterSecond),
  );
  const tied = await itemNow(ticked.item.id);
  check("and the item, still done, is tied to it", tied.done && tied.health_record_id === second.health_record_id);
  await apply(second);
  check("sent again, it is still one event", JSON.stringify(await events(ticked.animal)) === JSON.stringify(afterSecond));

  // An undo names the care it removes.
  const [seen] = await events(extended.animal);
  await asOwner("update public.sheep_health_records set withdrawal_until='2027-01-20' where id=$1", [seen.id]);
  const stale = await attempt(undo(await itemNow(extended.item.id), careOf(seen)));
  check("an undo of care that someone extended since is refused", !stale.ok && /corrected since/.test(stale.error), stale.error);
  const [longer] = await events(extended.animal);
  check("the extended withdrawal stands and the item stays done", !longer.removed && longer.until === "2027-01-20" && (await itemNow(extended.item.id)).done);
  const undone = undo(await itemNow(extended.item.id), careOf(longer));
  await apply(undone);
  const [gone] = await events(extended.animal);
  check("an undo of the care as it stands is taken", gone.removed && !(await itemNow(extended.item.id)).done);
  await apply(undone);
  check("the same undo sent again changes nothing", JSON.stringify(await events(extended.animal)) === JSON.stringify([gone]));

  // An app from before says nothing of what it removes.
  await asOwner("update public.sheep_health_records set withdrawal_until='2027-01-20' where sheep_id=$1", [kept.animal]);
  await apply(undo(await itemNow(kept.item.id)));
  check("an undo from an earlier app, which names no care, is taken as before", (await events(kept.animal))[0].removed && !(await itemNow(kept.item.id)).done);
  await old.close();
}
// A project on 0019 where two people have used one phone: the server holds the
// same token for both, and the phone gets the reminders of the one who left.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0020_"));
  const old = await createDatabase(step < 0 ? migrationFiles : migrationFiles.slice(0, step), projectDefaults.current);
  const as = async (user, sql, values = []) => {
    const outcome = await asUser(old, user, () => old.query(sql, values));
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result;
  };
  const farms = [];
  for (const name of ["North", "South"]) {
    farms.push((await as(userA, "insert into public.farms(name) values ($1) returning id", [name])).rows[0].id);
  }
  await old.query("insert into public.farm_members(farm_id,user_id,role,name) values ($1,$2,'worker','Moussa')", [farms[0], userB]);
  await as(userA, "insert into public.feed_items(farm_id,name,unit) values ($1,'Straw','kg')", [farms[0]]);
  // As the app registers a phone (see registration.ts).
  const register = (user, farm, device, token) =>
    as(
      user,
      `insert into public.push_tokens(user_id,farm_id,device_id,token,platform) values ($1,$2,$3,$4,'android')
       on conflict (user_id,farm_id,device_id) do update set token=excluded.token, platform=excluded.platform`,
      [user, farm, device, token],
    );
  const registered = async () =>
    (await old.query("select user_id, farm_id, device_id, token from public.push_tokens order by created_at, id")).rows.map((row) =>
      [row.user_id === userA ? "owner" : "worker", farms.indexOf(row.farm_id), row.device_id, row.token].join(" "),
    );
  const reminded = async () => (await asRole(old, "service_role", null, () => old.query("select token from public.daily_reminders()"))).result.rows.length;

  await register(userA, farms[0], "shared", "one-phone");
  await register(userB, farms[0], "shared", "one-phone");
  const before = await registered();
  check("before the upgrade, one phone holds the registrations of two people and gets both reminders", before.length === 2 && (await reminded()) === 2);

  if (step >= 0) await applyMigration(old, migrationFiles[step]);
  check("the upgrade removes no registration", JSON.stringify(await registered()) === JSON.stringify(before));

  await register(userB, farms[0], "shared", "one-phone");
  check(
    "the person who uses the phone now is the only one it is registered for",
    JSON.stringify(await registered()) === JSON.stringify(["worker 0 shared one-phone"]) && (await reminded()) === 1,
    JSON.stringify(await registered()),
  );

  await register(userA, farms[0], "own", "owner-phone");
  await register(userA, farms[1], "own", "owner-phone");
  await register(userA, farms[0], "tablet", "owner-tablet");
  check("one person keeps every farm and every phone, and nobody else's is touched", (await registered()).length === 4, JSON.stringify(await registered()));

  // The token of a phone changes: the app writes the new one, here on the phone the worker had.
  await register(userA, farms[0], "tablet", "one-phone");
  check(
    "a token that moves to another person's registration leaves the first",
    JSON.stringify((await registered()).filter((row) => row.endsWith("one-phone"))) === JSON.stringify(["owner 0 tablet one-phone"]),
    JSON.stringify(await registered()),
  );
  const outsider = await asUser(old, userC, () =>
    old.query("insert into public.push_tokens(user_id,farm_id,device_id,token,platform) values ($1,$2,'x','owner-phone','android')", [userC, farms[0]]),
  );
  check(
    "someone who is not of the farm registers nothing and removes nothing",
    !outsider.ok && (await registered()).filter((row) => row.endsWith("owner-phone")).length === 2,
  );
  await old.close();
}
// A project on 0020 with a feed that is out and that the farm has not bought for
// months: once it can say so, nobody is reminded to buy it any more.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0021_"));
  const old = await createDatabase(step < 0 ? migrationFiles : migrationFiles.slice(0, step), projectDefaults.current);
  const asOwner = async (sql, values = []) => {
    const outcome = await asUser(old, userA, () => old.query(sql, values));
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result;
  };
  const farmId = (await asOwner("insert into public.farms(name) values ('North') returning id")).rows[0].id;
  const items = [];
  for (const name of ["Bran", "Straw"]) {
    items.push((await asOwner("insert into public.feed_items(farm_id,name,unit) values ($1,$2,'kg') returning id", [farmId, name])).rows[0].id);
  }
  for (const [kind, quantity] of [
    ["purchase", 20],
    ["usage", 20],
  ]) {
    await asOwner("insert into public.feed_movements(farm_id,feed_item_id,kind,quantity,recorded_on) values ($1,$2,$3,$4,current_date-60)", [
      farmId,
      items[0],
      kind,
      quantity,
    ]);
  }
  await asOwner("insert into public.push_tokens(user_id,farm_id,device_id,token,platform) values ($1,$2,'own','owner-phone','android')", [userA, farmId]);
  const written = async () =>
    JSON.stringify([
      (await old.query("select id,name,unit,low_stock_days,created_at,updated_at,deleted_at from public.feed_items order by id")).rows,
      (await old.query("select * from public.feed_movements order by id")).rows,
    ]);
  const feedDue = async () => {
    const outcome = await asRole(old, "service_role", null, () => old.query("select feed from public.daily_reminders()"));
    return outcome.ok ? Number(outcome.result.rows[0]?.feed ?? 0) : outcome.error;
  };
  const before = await written();
  check("before the upgrade, both feeds that are out are reminded of", (await feedDue()) === 2);

  if (step >= 0) await applyMigration(old, migrationFiles[step]);
  check("the upgrade changes no feed and no movement, not even the moment they changed", (await written()) === before);
  check("every feed is still in use after it", (await feedDue()) === 2);

  const stopped = await asUser(old, userA, () => old.query("update public.feed_items set stopped_on=current_date where id=$1", [items[0]]));
  check("a feed the farm no longer uses is not reminded of", stopped.ok && (await feedDue()) === 1, stopped.error ?? String(await feedDue()));
  check(
    "its purchases and feedings stay",
    (await asOwner("select 1 from public.feed_movements where feed_item_id=$1 and deleted_at is null", [items[0]])).rows.length === 2,
  );
  const resumed = await asUser(old, userA, () => old.query("update public.feed_items set stopped_on=null where id=$1", [items[0]]));
  check("used again, it is reminded of again", resumed.ok && (await feedDue()) === 2);
  expectError(
    "a member still cannot ask for the reminders",
    await asUser(old, userA, () => old.query("select * from public.daily_reminders()")),
    "permission denied",
  );
  await old.close();
}
// A project on 0021 with completed checklists. From 0022 on, an undo or a removal
// is about the care its phone had in view, not about what someone else gave since.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0022_"));
  const old = await createDatabase(migrationFiles.slice(0, step), projectDefaults.current);
  const asOwner = async (sql, values = []) => {
    const outcome = await asUser(old, userA, () => old.query(sql, values));
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result.rows;
  };
  const [{ id: farm }] = await asOwner("insert into public.farms(name) values ('Undone') returning id");
  const applySql = "select public.apply_task_check($1::jsonb) as answer";
  const apply = async (request) => (await asOwner(applySql, [request]))[0].answer;
  const attempt = (request) => asUser(old, userA, () => old.query(applySql, [request]));
  const planned = { due: "2027-01-12", until: "2027-01-05" };
  const given = { title: "Care", kind: "treatment", recorded_on: "2026-12-15", next_due_on: planned.due, withdrawal_until: planned.until };
  // The rows as a phone reads them: the moments are text, exact to the microsecond.
  const rowOf = async (table, id) => (await old.query(`select to_jsonb(t) as row from public.${table} t where id=$1`, [id])).rows[0].row;
  const lineOf = (one) => rowOf("farm_task_animals", one.line.id);
  const eventOf = async (one) => rowOf("sheep_health_records", (await lineOf(one)).health_record_id ?? one.event);
  // One task with one animal, and its line as the phones have read it.
  const prepared = async (tag) => {
    const [animal] = await asOwner("insert into public.sheep(farm_id,tag_number,sex) values ($1,$2,'female') returning id", [farm, tag]);
    const [task] = await asOwner(
      `insert into public.farm_tasks(farm_id,title,kind,due_on,health_kind,health_title,health_next_due_on,health_withdrawal_until)
       values ($1,'Treat','health','2026-12-15','treatment','Care',$2,$3) returning id`,
      [farm, planned.due, planned.until],
    );
    const [{ id }] = await asOwner("insert into public.farm_task_animals(task_id,sheep_id,farm_id) values($1,$2,$3) returning id", [task.id, animal.id, farm]);
    const line = await rowOf("farm_task_animals", id);
    const one = { task: task.id, line, event: null };
    // A report of the care, by a phone that has the line as it was before any tick.
    // "own" is what its person corrected on the card before the tick was sent.
    one.report = (own = {}) => ({
      ...line,
      done_at: new Date().toISOString(),
      health_record_id: randomUUID(),
      observed_plan: planned,
      event: { ...given, ...own },
    });
    // The tick of one person, and the line as the phone of that person has it then.
    one.tick = async (own) => {
      one.mine = await apply(one.report(own));
      one.event = one.mine.health_record_id;
      // The clock here counts in thousandths: whatever comes next has a later moment.
      await old.query("select pg_sleep(0.002)");
    };
    return one;
  };
  // The undo of a tick, with what its phone had in view.
  const undo = (one, version, care = {}) => ({
    ...one.mine,
    health: undefined,
    retired: undefined,
    done_at: null,
    health_record_id: null,
    removed_id: one.event,
    observed_plan: {
      removed: { kind: "treatment", title: "Care", day: given.recorded_on, due: planned.due, until: planned.until, review: null, version, ...care },
    },
  });
  const removeTask = (one) => asOwner("update public.farm_tasks set deleted_at=now() where id=$1", [one.task]);
  // A removal on the health card of the animal, away from the checklist.
  const remove = (one, version) =>
    asUser(old, userA, () =>
      old.query(`update public.sheep_health_records set deleted_at=now()${version === undefined ? "" : ",plan_review=$2"} where id=$1 returning id`, [
        one.event,
        ...(version === undefined ? [] : [JSON.stringify({ undone: version })]),
      ]),
    );
  const stands = async (one) => (await eventOf(one)).deleted_at === null && (await lineOf(one)).done_at !== null;
  const gone = async (one) => (await rowOf("sheep_health_records", one.event)).deleted_at !== null;
  const saysOthers = (outcome) => !outcome.ok && /someone else recorded this care/.test(outcome.error);

  // Before the upgrade: ticked by one person, ticked by two, and one still to do.
  const single = await prepared("U-1");
  const shared = await prepared("U-2");
  const open = await prepared("U-3");
  const moved = await prepared("U-4");
  for (const one of [single, shared, moved]) await one.tick();
  const unheard = await prepared("U-5");
  await unheard.tick();
  await apply(unheard.report());
  await apply(undo(unheard, unheard.mine.updated_at));
  check("before the upgrade, the report of a second person goes with the undo of the first, unseen", await gone(unheard));

  const tables = ["farms", "sheep", "farm_tasks", "farm_task_animals", "sheep_health_records"];
  const everything = async () => {
    const rows = {};
    for (const table of tables) rows[table] = (await old.query(`select to_jsonb(t)::text as row from public.${table} t order by id`)).rows;
    return JSON.stringify(rows);
  };
  const before = await everything();
  await applyMigration(old, migrationFiles[step]);
  check("the upgrade to 0022 rewrites no farm, animal, task, line or event", (await everything()) === before);
  const [allowed] = (
    await old.query(
      `select has_function_privilege('authenticated',$1,'execute') as app, has_function_privilege('anon',$1,'execute') as visitor,
              has_function_privilege('service_role',$1,'execute') as service`,
      ["public.apply_task_check(jsonb)"],
    )
  ).rows;
  check("the checklist decision is still for signed-in people only", allowed.app && !allowed.visitor && !allowed.service, JSON.stringify(allowed));
  for (const [role, user] of [
    ["authenticated", userA],
    ["anon", null],
    ["service_role", null],
  ]) {
    expectError(
      `${role} cannot read who gave the same care`,
      await asRole(old, role, user, () => old.query("select 1 from private.care_reports")),
      "permission denied",
    );
  }

  // The same care from a second person.
  const event = await eventOf(shared);
  const second = shared.report();
  const answer = await apply(second);
  const held = await lineOf(shared);
  check("the same care from someone else leaves the event as it was, to the last column", JSON.stringify(await eventOf(shared)) === JSON.stringify(event));
  check(
    "the line has a new version, and the answer carries it",
    held.updated_at !== shared.mine.updated_at && answer.updated_at === held.updated_at && held.health_record_id === shared.event && held.done_at !== null,
    JSON.stringify([shared.mine.updated_at, held.updated_at, answer.updated_at]),
  );
  await apply(second);
  check(
    "sent again after a lost reply, it is no second report",
    JSON.stringify([await eventOf(shared), await lineOf(shared)]) === JSON.stringify([event, held]) &&
      (await old.query("select 1 from private.care_reports where event_id=$1", [shared.event])).rows.length === 1,
  );

  const early = await attempt(undo(shared, shared.mine.updated_at));
  check("an undo decided before that report was known is refused", saysOthers(early) && (await stands(shared)), early.error);
  const lost = await attempt(undo(shared, shared.line.updated_at));
  check("so is one from a phone that never had the answer to its own tick", saysOthers(lost) && (await stands(shared)), lost.error);
  const silent = await attempt(undo(shared, undefined));
  check("and one from an earlier app, which does not say what it had in view", saysOthers(silent) && (await stands(shared)), silent.error);
  const known = undo(shared, held.updated_at);
  await apply(known);
  const undone = await lineOf(shared);
  check("an undo by someone who has the line as it stands is an undo for everyone", (await gone(shared)) && undone.done_at === null);
  await apply(known);
  check("the same undo sent again changes nothing", JSON.stringify(await lineOf(shared)) === JSON.stringify(undone));

  // A report whose writer began first can be written last: its version is then
  // older than the one it was told over.
  await open.tick();
  await apply(open.report());
  await old.exec("set session_replication_role = replica");
  await old.query("update private.care_reports set heard_at=told_over - interval '1 second' where event_id=$1", [open.event]);
  await old.query("update public.farm_task_animals a set updated_at=r.heard_at from private.care_reports r where r.event_id=a.health_record_id and a.id=$1", [
    open.line.id,
  ]);
  await old.exec("set session_replication_role = origin");
  const crossed = await attempt(undo(open, open.mine.updated_at));
  check("a report that began before the tick and was written after it counts as well", saysOthers(crossed) && (await stands(open)), crossed.error);
  await apply(undo(open, (await lineOf(open)).updated_at));
  check("with that line in view, the undo is taken", await gone(open));

  // Nobody else gave it: an undo needs no exact version, only its own care.
  await apply(undo(single, single.line.updated_at));
  check("without another report, an undo of a tick whose reply was lost is taken", (await gone(single)) && (await lineOf(single)).done_at === null);

  // The reply of the tick was lost, and the plan had changed when it arrived.
  const replanned = await prepared("U-6");
  await asOwner("update public.farm_tasks set health_withdrawal_until='2027-01-20' where id=$1", [replanned.task]);
  await replanned.tick();
  check(
    "a tick of an older plan opens a question",
    (await eventOf(replanned)).plan_review !== null && (await eventOf(replanned)).withdrawal_until === "2027-01-20",
  );
  await apply(undo(replanned, replanned.line.updated_at));
  check("the person who gave it can undo it without having seen that question", await gone(replanned));
  const corrected = await prepared("U-7");
  await corrected.tick();
  await asOwner("update public.sheep_health_records set withdrawal_until='2027-01-20' where id=$1", [corrected.event]);
  const blind = await attempt(undo(corrected, corrected.line.updated_at));
  check(
    "a correction by someone else since is not undone with it",
    !blind.ok && /corrected since/.test(blind.error) && (await stands(corrected)) && (await eventOf(corrected)).withdrawal_until === "2027-01-20",
    blind.error,
  );

  // A task that was removed plans nothing, and its care is removed on the card.
  const [alone, both] = [moved, await prepared("U-8")];
  await both.tick();
  const kept = await remove(both);
  check("while its task is there, the care is undone on the checklist", !kept.ok && /undo the checklist/.test(kept.error), kept.error);
  await apply(both.report());
  for (const one of [alone, both]) await removeTask(one);
  const quiet = await remove(both);
  const older = await remove(both, both.mine.updated_at);
  check("a removal on the card does not take the report of someone else with it", saysOthers(quiet) && saysOthers(older) && (await stands(both)), older.error);
  const seen = await remove(both, (await lineOf(both)).updated_at);
  check("with the line as it stands in view, it is taken", seen.ok && (await gone(both)), seen.error);
  check("and leaves no question behind", (await rowOf("sheep_health_records", both.event)).plan_review === null);
  const plain = await remove(alone);
  check("without another report, a removal is taken as before", plain.ok && (await gone(alone)), plain.error);

  // Dates that a person corrected on the card before the tick was ever sent. They
  // are what that person reports, not a difference with the plan the person saw.
  const datesOf = async (one) => {
    const care = await eventOf(one);
    const { id: _, ...sides } = JSON.parse(care.plan_review ?? "{}");
    return { due: care.next_due_on, until: care.withdrawal_until, sides };
  };
  const same = (first, second) => {
    const sorted = (value) => JSON.stringify(value, (_, part) => (part && typeof part === "object" ? Object.fromEntries(Object.entries(part).sort()) : part));
    return sorted(first) === sorted(second);
  };
  const sidesOf = (was, now) => ({ wasDue: was.due, wasUntil: was.until, nowDue: now.due, nowUntil: now.until });
  const latest = (...days) => days.filter(Boolean).sort().at(-1) ?? null;
  const earliest = (...days) => days.filter(Boolean).sort()[0] ?? null;
  for (const [number, [what, typed]] of Object.entries([
    ["a later withdrawal", { withdrawal_until: "2027-01-20" }],
    ["an earlier withdrawal", { withdrawal_until: "2026-12-22" }],
    ["no withdrawal", { withdrawal_until: null }],
    ["another next care, and a later withdrawal", { next_due_on: "2026-12-28", withdrawal_until: "2027-01-20" }],
    ["no next care", { next_due_on: null }],
  ])) {
    const own = {
      due: planned.due,
      until: planned.until,
      ...Object.fromEntries(Object.entries(typed).map(([name, day]) => [name === "next_due_on" ? "due" : "until", day])),
    };
    const holds = { due: earliest(own.due, planned.due), until: latest(own.until, planned.until) };
    const first = await prepared(`U-own-${number}`);
    await first.tick(typed);
    const taken = await datesOf(first);
    check(`${what}, typed before the tick was sent, is taken as typed and asks nothing`, same(taken, { ...own, sides: {} }), JSON.stringify(taken));
    await apply(first.report());
    const met = await datesOf(first);
    check(
      "someone else who gave the same care with the dates of the task is not passed over",
      same(met, { ...holds, sides: sidesOf(planned, own) }),
      JSON.stringify(met),
    );

    const second = await prepared(`U-own-second-${number}`);
    await second.tick();
    const late = second.report(typed);
    const said = await apply(late);
    const beside = await datesOf(second);
    check("nor are those dates when they arrive second: the same ones hold", same(beside, { ...holds, sides: sidesOf(own, planned) }), JSON.stringify(beside));
    check("the phone learns that its report was weighed", said.weighed === true && said.health_record_id === second.event, JSON.stringify(said.weighed));
    const rows = JSON.stringify([await eventOf(second), await lineOf(second)]);
    const again = await apply(late);
    check("sent again, it adds nothing", again.weighed === true && JSON.stringify([await eventOf(second), await lineOf(second)]) === rows);
  }
  const replan = (one, until) => asOwner("update public.farm_tasks set health_withdrawal_until=$2 where id=$1", [one.task, until]);
  const between = await prepared("U-own-replanned");
  await replan(between, "2027-01-12");
  await between.tick({ withdrawal_until: "2026-12-22" });
  const asked = await datesOf(between);
  check(
    "when the plan changed as well, the question sets the dates of the person beside it",
    same(asked, { due: planned.due, until: "2027-01-12", sides: { wasDue: planned.due, wasUntil: "2026-12-22", nowDue: planned.due, nowUntil: "2027-01-12" } }),
    JSON.stringify(asked),
  );
  const agreed = await prepared("U-own-agreed");
  await replan(agreed, "2027-01-12");
  await agreed.tick({ withdrawal_until: "2027-01-12" });
  const alike = await datesOf(agreed);
  check("and there is none when both changed it to the same", same(alike, { due: planned.due, until: "2027-01-12", sides: {} }), JSON.stringify(alike));
  // A tick that waited since an earlier version of the app does not say what the task planned.
  const unsaid = await prepared("U-own-unsaid");
  await apply({ ...unsaid.report({ withdrawal_until: "2026-12-22" }), observed_plan: undefined });
  const doubtful = await datesOf(unsaid);
  check(
    "where nobody knows which plan the person saw, other dates are still asked about",
    doubtful.until === planned.until && doubtful.sides.wasUntil === "2026-12-22" && doubtful.sides.nowUntil === planned.until,
    JSON.stringify(doubtful),
  );
  await old.close();
}
// A project on 0022 with feed to buy. From 0023 on the farm has its equipment and its
// cleaning, and the morning summary counts what is due of them.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0023_"));
  const old = await createDatabase(step < 0 ? migrationFiles : migrationFiles.slice(0, step), projectDefaults.current);
  const asOwner = async (sql, values = []) => {
    const outcome = await asUser(old, userA, () => old.query(sql, values));
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result.rows;
  };
  const [{ id: farmId }] = await asOwner("insert into public.farms(name) values ('North') returning id");
  await asOwner("insert into public.feed_items(farm_id,name,unit) values ($1,'Straw','kg')", [farmId]);
  await asOwner("insert into public.sheep(farm_id,tag_number,sex) values ($1,'S-1','female')", [farmId]);
  await asOwner("insert into public.push_tokens(user_id,farm_id,device_id,token,platform) values ($1,$2,'own','owner-phone','android')", [userA, farmId]);
  const summary = async (columns = "care,births,feed") => {
    const outcome = await asRole(old, "service_role", null, () => old.query(`select ${columns} from public.daily_reminders()`));
    return outcome.ok
      ? Object.values(outcome.result.rows[0] ?? {})
          .map(Number)
          .join(" ")
      : outcome.error;
  };
  const tables = ["farms", "farm_members", "sheep", "feed_items", "farm_tasks", "sheep_health_records"];
  const everything = async () => {
    const rows = [];
    for (const table of tables) rows.push((await old.query(`select to_jsonb(t)::text as row from public.${table} t order by 1`)).rows);
    return JSON.stringify(rows);
  };
  const before = await everything();
  check("before the upgrade, the summary counts the feed that is out", (await summary()) === "0 0 1", await summary());

  if (step >= 0) await applyMigration(old, migrationFiles[step]);
  check("the upgrade to 0023 rewrites no row of the farm", (await everything()) === before);
  check("the summary says the same as before, with nothing to clean or to service", (await summary("care,births,feed,cleaning,equipment")) === "0 0 1 0 0");
  expectError(
    "a member still cannot ask for the summary",
    await asUser(old, userA, () => old.query("select * from public.daily_reminders()")),
    "permission denied",
  );

  if (step >= 0) {
    // An entry first due that many days from today, and what was recorded of it, by days from today.
    const add = async (kind, days, every, ...records) => {
      const [{ id }] = await asOwner(
        "insert into public.upkeep_items(farm_id,kind,name,every_days,first_due_on) values ($1,$2,'Entry',$3,current_date+$4::int) returning id",
        [farmId, kind, every, days],
      );
      for (const [what, on] of records) {
        await asOwner("insert into public.upkeep_records(farm_id,item_id,kind,done_on) values ($1,$2,$3,current_date+$4::int)", [farmId, id, what, on]);
        // The clock here counts in thousandths: the next record has a later moment.
        await old.query("select pg_sleep(0.002)");
      }
      return id;
    };
    const due = async () => summary("cleaning,equipment");
    const counts = async (label, expected, kind, days, every, ...records) => {
      const id = await add(kind, days, every, ...records);
      check(label, (await due()) === expected, await due());
      await asOwner("update public.upkeep_items set deleted_at=now() where id=$1", [id]);
    };
    await counts("a cleaning first due today is counted", "1 0", "cleaning", 0, 14);
    await counts("one that is late is counted", "1 0", "cleaning", -30, 14);
    await counts("one that is due tomorrow is not", "0 0", "cleaning", 1, 14);
    await counts("cleaned today, it is not due any more", "0 0", "cleaning", -30, 14, ["done", 0]);
    await counts("cleaned as many days ago as it has, it is due today", "1 0", "cleaning", -30, 14, ["done", -14]);
    await counts("the last day it was done counts, in whatever order they were entered", "0 0", "cleaning", -30, 14, ["done", -2], ["done", -20]);
    await counts("a service is counted three days ahead", "0 1", "equipment", 3, 90);
    await counts("and not before", "0 0", "equipment", 4, 90);
    await counts("a tool without a service is never due", "0 0", "equipment", -30, null);
    await counts("a tool with a problem is counted", "0 1", "equipment", 30, null, ["problem", -5]);
    await counts("one that was repaired since is not", "0 0", "equipment", 30, null, ["problem", -5], ["repair", -1]);
    await counts("one that broke again the day of its repair is", "0 1", "equipment", 30, null, ["repair", -1], ["problem", -1]);
    await counts("a service does not repair a problem", "0 1", "equipment", 30, 90, ["problem", -5], ["done", -1]);
    await counts("a service that is due on a tool with a problem counts once", "0 1", "equipment", 0, 90, ["problem", -5]);

    // The feed that is out is one of the low stocks: a supply to buy makes two.
    const stocks = async () => summary("feed,cleaning,equipment");
    const supply = async (label, expected, warning, ...records) => {
      const [{ id }] = await asOwner("insert into public.upkeep_items(farm_id,kind,name,unit,low_stock) values ($1,'supply','Diesel','L',$2) returning id", [
        farmId,
        warning,
      ]);
      for (const [what, quantity, removed] of records) {
        await asOwner("insert into public.upkeep_records(farm_id,item_id,kind,quantity,deleted_at) values ($1,$2,$3,$4,$5)", [
          farmId,
          id,
          what,
          quantity,
          removed ?? null,
        ]);
      }
      check(label, (await stocks()) === expected, await stocks());
      await asOwner("update public.upkeep_items set deleted_at=now() where id=$1", [id]);
    };
    await supply("a supply nothing was bought of is counted with the low stocks", "2 0 0", null);
    await supply("one with something left is not, when it has no warning", "1 0 0", null, ["purchase", 20], ["usage", 19.5]);
    await supply("one that is used up is", "2 0 0", null, ["purchase", 20], ["usage", 12.5], ["usage", 7.5]);
    await supply("and one of which more was used than bought", "2 0 0", null, ["purchase", 1], ["usage", 2]);
    await supply("one that is at its warning is", "2 0 0", 5, ["purchase", 20], ["usage", 15]);
    await supply("one that is over it is not", "1 0 0", 5, ["purchase", 20], ["usage", 14.99]);
    await supply("what was taken back of it does not count", "1 0 0", 5, ["purchase", 20], ["usage", 18, "2026-12-20T10:00:00Z"]);
    const [{ id: unused }] = await asOwner(
      "insert into public.upkeep_items(farm_id,kind,name,unit,stopped_on) values ($1,'supply','Petrol','L',current_date) returning id",
      [farmId],
    );
    check("nor does a supply the farm no longer uses", (await stocks()) === "1 0 0", await stocks());
    await asOwner("update public.upkeep_items set deleted_at=now() where id=$1", [unused]);

    const stopped = await add("cleaning", 0, 14);
    await asOwner("update public.upkeep_items set stopped_on=current_date where id=$1", [stopped]);
    check("what the farm no longer cleans is not counted", (await due()) === "0 0", await due());
    const mistaken = await add("cleaning", 0, 14, ["done", 0]);
    await asOwner("update public.upkeep_records set deleted_at=now() where item_id=$1", [mistaken]);
    check("a record taken back does not count", (await due()) === "1 0", await due());
    await asOwner("update public.feed_items set deleted_at=now()");
    check("a farm with only a cleaning due gets its summary", (await summary("feed,cleaning")) === "0 1", await summary("feed,cleaning"));
    await asOwner("insert into public.upkeep_records(farm_id,item_id,kind) values ($1,$2,'done')", [farmId, mistaken]);
    check("and none once it is done", (await summary("feed,cleaning")) === "", await summary("feed,cleaning"));
    await asOwner("insert into public.upkeep_items(farm_id,kind,name,unit) values ($1,'supply','Diesel','L')", [farmId]);
    check("so does one with only a supply to buy", (await summary("feed,cleaning")) === "1 0", await summary("feed,cleaning"));
  }
  await old.close();
}
// A project on 0023 with its cleaning and with work that is done. From 0024 on the
// farm washes its sheep, and what is done says who did it.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0024_"));
  const old = await createDatabase(step < 0 ? migrationFiles : migrationFiles.slice(0, step), projectDefaults.current);
  const as = async (user, sql, values = []) => {
    const outcome = await asUser(old, user, () => old.query(sql, values));
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result.rows;
  };
  const asOwner = (sql, values) => as(userA, sql, values);
  const [{ id: farmId }] = await asOwner("insert into public.farms(name) values ('North') returning id");
  await old.query("insert into public.farm_members(farm_id,user_id,role,name) values ($1,$2,'worker','Moussa')", [farmId, userB]);
  const addAnimal = async (tag, sex, bornDaysAgo) =>
    (
      await asOwner(
        "insert into public.sheep(farm_id,tag_number,sex,birth_date) values ($1,$2,$3,case when $4::int is null then null else current_date-$4::int end) returning id",
        [farmId, tag, sex, bornDaysAgo],
      )
    )[0].id;
  const flock = { ewe: await addAnimal("E-1", "female", 900), unknown: await addAnimal("E-2", "female", null), ram: await addAnimal("R-1", "male", 900) };
  const lamb = await addAnimal("L-1", "female", 100);
  const sold = await addAnimal("S-1", "female", 900);
  await asOwner("update public.sheep set status='sold',sale_date=current_date where id=$1", [sold]);
  const [{ id: shelterId }] = await asOwner(
    "insert into public.upkeep_items(farm_id,kind,name,every_days,first_due_on) values ($1,'cleaning','Shelter A',14,current_date-30) returning id",
    [farmId],
  );
  const [{ id: cleaned }] = await asOwner("insert into public.upkeep_records(farm_id,item_id,kind,done_on) values ($1,$2,'done',current_date-2) returning id", [
    farmId,
    shelterId,
  ]);
  const [{ id: done }] = await asOwner(
    "insert into public.farm_tasks(farm_id,title,kind,due_on,completed_at) values ($1,'Clean the barn','cleaning',current_date-3,now()) returning id",
    [farmId],
  );
  const [{ id: list }] = await asOwner(
    "insert into public.farm_tasks(farm_id,title,kind,due_on) values ($1,'Wash the sheep','cleaning',current_date) returning id",
    [farmId],
  );
  const [{ id: ticked }] = await asOwner("insert into public.farm_task_animals(task_id,sheep_id,farm_id,done_at) values ($1,$2,$3,now()) returning id", [
    list,
    flock.ewe,
    farmId,
  ]);
  const [{ id: open }] = await asOwner("insert into public.farm_task_animals(task_id,sheep_id,farm_id) values ($1,$2,$3) returning id", [
    list,
    flock.ram,
    farmId,
  ]);
  await asOwner("insert into public.push_tokens(user_id,farm_id,device_id,token,platform) values ($1,$2,'own','owner-phone','android')", [userA, farmId]);

  const tables = ["farms", "farm_members", "sheep", "farm_tasks", "farm_task_animals", "upkeep_items", "upkeep_records", "push_tokens"];
  // The rows as they were written, with the moments they last changed: a phone reads none of them again.
  const everything = async () => {
    const rows = [];
    for (const table of tables) {
      rows.push((await old.query(`select (to_jsonb(t) - 'done_by' - 'completed_by' - 'flock_group')::text as row from public.${table} t order by 1`)).rows);
    }
    return JSON.stringify(rows);
  };
  const before = await everything();

  if (step >= 0) await applyMigration(old, migrationFiles[step]);
  check("the upgrade to 0024 is there", step >= 0);
  if (step >= 0) {
    check("it rewrites no row of the farm", (await everything()) === before);
    const names = await old.query(
      `select (select completed_by from public.farm_tasks where id=$1) as task, (select done_by from public.farm_task_animals where id=$2) as animal,
         (select done_by from public.upkeep_records where id=$3) as record, (select flock_group from public.upkeep_items where id=$4) as sheep`,
      [done, ticked, cleaned, shelterId],
    );
    check(
      "work from before it has no name, and a cleaning no sheep",
      Object.values(names.rows[0]).every((value) => value === null),
      JSON.stringify(names.rows[0]),
    );
    await as(userB, "update public.farm_tasks set notes='With the hose' where id=$1", [done]);
    const later = await old.query("select completed_by from public.farm_tasks where id=$1", [done]);
    check("nor does a correction give it one", later.rows[0].completed_by === null);
    // The version of the app from before the upgrade ticks as it always did.
    await as(userB, "select public.apply_task_check(to_jsonb(a) || jsonb_build_object('done_at', now())) from public.farm_task_animals a where a.id=$1", [
      open,
    ]);
    const signed = await old.query(
      "select (select done_by from public.farm_task_animals where id=$1) as animal, (select completed_by from public.farm_tasks where id=$2) as task",
      [open, list],
    );
    check("a tick from then on has its name", signed.rows[0].animal === userB, JSON.stringify(signed.rows[0]));

    const due = async () => {
      const outcome = await asRole(old, "service_role", null, () => old.query("select cleaning from public.daily_reminders()"));
      return outcome.ok ? Number(outcome.result.rows[0]?.cleaning ?? 0) : outcome.error;
    };
    check("the morning summary counts no more than before", (await due()) === 0, String(await due()));
    const herd = [flock.ewe, flock.unknown, flock.ram, lamb];
    // A washing of these sheep, first due that many days from today, with the days it was
    // over, and what was washed for it. Every day is counted from today.
    const counts = async (label, expected, { group = "all", days = 0, every = 14, over = [], washes = [], picks = [], column = null }) => {
      const [{ id }] = await asOwner(
        "insert into public.upkeep_items(farm_id,kind,name,species,flock_group,every_days,first_due_on) values ($1,'washing',$2,'sheep',$2,$3,current_date+$4::int) returning id",
        [farmId, group, every, days],
      );
      for (const day of over) {
        await asOwner("insert into public.upkeep_records(farm_id,item_id,kind,done_on) values ($1,$2,'done',current_date+$3::int)", [farmId, id, day]);
      }
      for (const [sheep, day, removed] of washes) {
        await asOwner("insert into public.sheep_washes(farm_id,item_id,sheep_id,washed_on,deleted_at) values ($1,$2,$3,current_date+$4::int,$5)", [
          farmId,
          id,
          sheep,
          day,
          removed ?? null,
        ]);
      }
      for (const [sheep, removed] of picks) {
        await asOwner("insert into public.upkeep_item_animals(farm_id,item_id,sheep_id,deleted_at) values ($1,$2,$3,$4)", [farmId, id, sheep, removed ?? null]);
      }
      if (column) await asOwner(`update public.upkeep_items set ${column}=current_date where id=$1`, [id]);
      const found = await due();
      check(label, found === expected, String(found));
      await asOwner("update public.upkeep_items set deleted_at=now() where id=$1", [id]);
    };
    const all = (day) => herd.map((sheep) => [sheep, day]);
    const gone = "2026-12-20T10:00:00Z";
    await counts("a washing first due today is counted with the cleanings", 1, {});
    await counts("one that is late is counted", 1, { days: -30 });
    await counts("one that is due tomorrow is not", 0, { days: 1 });
    await counts("one that was over today is not", 0, { days: -30, over: [0], washes: all(0) });
    await counts("one that was over as many days ago as it has is due today", 1, { days: -30, over: [-14], washes: all(-14) });
    await counts("the last time it was over counts, in whatever order they were entered", 0, { days: -30, over: [-2, -20] });
    await counts("with every sheep washed it asks for nobody, even before it is said to be over", 0, { washes: all(0) });
    await counts("with one sheep left it does", 1, { washes: all(0).slice(1) });
    await counts("a wash that was taken back does not count", 1, { washes: [...all(0).slice(1), [flock.ewe, 0, gone]] });
    await counts("a sheep that was late for the last time is to wash again", 1, { days: -30, over: [-14], washes: all(-10) });
    await counts("one that was washed early for this time is not", 0, { days: -30, over: [-14], washes: all(-3) });
    await counts("a wash is worth the days between two washings, and no longer", 1, { days: -30, washes: all(-14) });
    await counts("one more day and it still is", 0, { days: -30, washes: all(-13) });
    await counts("one to do once is counted on its day", 1, { every: null });
    await counts("and stays until it is over", 1, { every: null, days: -30, washes: all(-20).slice(1) });
    await counts("its washes do not age", 0, { every: null, days: -30, washes: all(-20) });
    await counts("once it is over it never comes back", 0, { every: null, days: -90, over: [-60] });
    await counts("the ewes are the grown females, those of an unknown age included", 0, {
      group: "ewes",
      washes: [
        [flock.ewe, 0],
        [flock.unknown, 0],
      ],
    });
    await counts("and each of them counts", 1, {
      group: "ewes",
      washes: [
        [flock.ewe, 0],
        [lamb, 0],
        [flock.ram, 0],
      ],
    });
    await counts("the rams are the grown males", 0, { group: "rams", washes: [[flock.ram, 0]] });
    await counts("the lambs are those born less than a year ago", 0, { group: "lambs", washes: [[lamb, 0]] });
    await counts("of picked sheep only those count", 0, { group: "picked", picks: [[flock.ewe]], washes: [[flock.ewe, 0]] });
    await counts("whoever washed the others", 1, {
      group: "picked",
      picks: [[flock.ewe], [flock.ram]],
      washes: [
        [flock.ewe, 0],
        [lamb, 0],
      ],
    });
    await counts("a sheep that is no longer picked does not", 0, { group: "picked", picks: [[flock.ewe], [flock.ram, gone]], washes: [[flock.ewe, 0]] });
    await counts("a washing with nobody left to wash is never due", 0, { group: "picked", picks: [[sold]] });
    await counts("nor is one the farm has stopped", 0, { column: "stopped_on" });
    // A wash of the sheep by itself is not one of the group.
    await asOwner("insert into public.sheep_washes(farm_id,sheep_id,washed_on) select $1, s, current_date from unnest($2::uuid[]) s", [farmId, herd]);
    await counts("sheep that were washed by themselves are washed again with the group", 1, {});

    await asOwner("insert into public.upkeep_items(farm_id,kind,name,every_days,first_due_on) values ($1,'cleaning','Troughs',7,current_date)", [farmId]);
    await counts("a washing and a cleaning due the same day make two", 2, {});
    expectError(
      "a member still cannot ask for the summary",
      await asUser(old, userA, () => old.query("select * from public.daily_reminders()")),
      "permission denied",
    );
  }
  await old.close();
}
// A project on 0024 with the amounts it has already. From 0025 on the owner sees all
// the money of the farm, and a buyer can pay a part.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0025_"));
  const old = await createDatabase(step < 0 ? migrationFiles : migrationFiles.slice(0, step), projectDefaults.current);
  const asOwner = async (sql, values = []) => {
    const outcome = await asUser(old, userA, () => old.query(sql, values));
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result.rows;
  };
  const [{ id: farmId }] = await asOwner("insert into public.farms(name) values ('North') returning id");
  const addAnimal = async (tag) =>
    (await asOwner("insert into public.sheep(farm_id,tag_number,sex,purchase_date) values ($1,$2,'female',current_date-90) returning id", [farmId, tag]))[0].id;
  const sold = await addAnimal("S-1");
  const kept = await addAnimal("S-2");
  const [{ sale_id: sale }] = await asOwner("update public.sheep set status='sold',sale_date=current_date-5 where id=$1 returning sale_id", [sold]);
  await asOwner("insert into public.sheep_prices(sheep_id,farm_id,purchase_price,sale_price,sale_id) values ($1,$2,35000,80000,$3)", [sold, farmId, sale]);
  await asOwner("insert into public.sheep_prices(sheep_id,farm_id,purchase_price) values ($1,$2,42000)", [kept, farmId]);
  const [{ id: dose }] = await asOwner(
    "insert into public.sheep_health_records(farm_id,sheep_id,kind,title) values ($1,$2,'treatment','Ivermectin') returning id",
    [farmId, kept],
  );
  const [{ id: tractor }] = await asOwner("insert into public.upkeep_items(farm_id,kind,name,every_days) values ($1,'equipment','Tractor',90) returning id", [
    farmId,
  ]);
  const [{ id: service }] = await asOwner("insert into public.upkeep_records(farm_id,item_id,kind) values ($1,$2,'done') returning id", [farmId, tractor]);

  const tables = ["farms", "farm_members", "sheep", "sheep_prices", "sheep_health_records", "upkeep_items", "upkeep_records"];
  // The rows as they were written, with the moments they last changed: a phone reads none of them again.
  const everything = async () => {
    const rows = [];
    for (const table of tables) {
      rows.push((await old.query(`select (to_jsonb(t) - 'sale_terms')::text as row from public.${table} t order by 1`)).rows);
    }
    return JSON.stringify(rows);
  };
  const before = await everything();

  if (step >= 0) await applyMigration(old, migrationFiles[step]);
  check("the upgrade to 0025 is there", step >= 0);
  if (step >= 0) {
    check("the upgrade to 0025 rewrites no row of the farm", (await everything()) === before);
    const terms = await old.query("select count(*)::int as n from public.sheep_prices where sale_terms is not null");
    check("a sale from before it has no terms: it was paid", terms.rows[0].n === 0);
    for (const [label, column, id, other] of [
      ["a treatment from before it can have a cost", "health_record_id", dose, {}],
      ["so can a service", "upkeep_record_id", service, {}],
      ["and a tool", "upkeep_item_id", tractor, { entered_on: "2026-01-02" }],
    ]) {
      const values = { id, farm_id: farmId, kind: "expense", category: "equipment", amount: 9000, [column]: id, ...other };
      const columns = Object.keys(values);
      const added = await asUser(old, userA, () =>
        old.query(
          `insert into public.finance_entries (${columns.join(",")}) values (${columns.map((_, index) => `$${index + 1}`).join(",")})`,
          Object.values(values),
        ),
      );
      expectOk(label, added);
    }
    // The version of the app from before the upgrade knows nothing of the terms.
    await asOwner("update public.sheep_prices set sale_price=82000 where sheep_id=$1", [sold]);
    await asOwner("update public.sheep set status='alive',sale_date=null where id=$1", [sold]);
    const [price] = (await old.query("select * from public.sheep_prices where sheep_id=$1", [sold])).rows;
    check(
      "it corrects a price and takes a sale back as before",
      price.sale_price === null && Number(price.purchase_price) === 35000 && price.sale_terms === null,
    );
  }
  await old.close();
}
// A project on 0025 with its farms, its phones and a morning summary of its own. From
// 0026 on people are told of each thing, as they choose.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0026_"));
  const old = await createDatabase(step < 0 ? migrationFiles : migrationFiles.slice(0, step), projectDefaults.current);
  const as = async (user, sql, values = []) => {
    const outcome = await asUser(old, user, () => old.query(sql, values));
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result.rows;
  };
  const [{ id: farmId }] = await as(userA, "insert into public.farms(name) values ('North') returning id");
  const [{ id: otherFarm }] = await as(userC, "insert into public.farms(name) values ('Elsewhere') returning id");
  const [{ code }] = await as(userA, "insert into public.farm_invites(farm_id,member_name) values ($1,'Moussa') returning code", [farmId]);
  await as(userB, "select public.accept_farm_invite($1)", [code]);
  const [{ id: ewe }] = await as(userA, "insert into public.sheep(farm_id,tag_number,sex) values ($1,'S-1','female') returning id", [farmId]);
  await as(userA, "insert into public.sheep_health_records(farm_id,sheep_id,kind,title,next_due_on) values ($1,$2,'vaccination','PPR',current_date)", [
    farmId,
    ewe,
  ]);
  const [{ id: hay }] = await as(userA, "insert into public.feed_items(farm_id,name,unit) values ($1,'Hay','kg') returning id", [farmId]);
  await as(userA, "insert into public.feed_movements(farm_id,feed_item_id,kind,quantity) values ($1,$2,'purchase',10),($1,$2,'usage',10)", [farmId, hay]);
  await as(userA, "insert into public.farm_tasks(farm_id,title,kind,due_on) values ($1,'Fix the gate','general',current_date)", [farmId]);
  for (const [user, token] of [
    [userA, "owner-phone"],
    [userB, "worker-phone"],
  ]) {
    await as(user, "insert into public.push_tokens(user_id,farm_id,device_id,token,platform,language) values ($1,$2,'own',$3,'android','en')", [
      user,
      farmId,
      token,
    ]);
  }
  const tables = ["farms", "farm_members", "sheep", "sheep_health_records", "feed_items", "feed_movements", "farm_tasks", "push_tokens"];
  const added = [
    "due_at",
    "remind_before",
    "repeat_days",
    "important",
    "assigned_to",
    "assigned_by",
    "emergency",
    "app_level",
    "time_zone",
    "sound",
    "vibration",
    "own_reminders",
    "pack_unit",
    "pack_size",
    "done_by",
    "note_id",
    "also_noted",
    "noted_with",
    "my_word",
    "counted_after",
    ...addedSince0041,
  ];
  const everything = async () => {
    const rows = [];
    for (const table of tables) rows.push((await old.query(`select (to_jsonb(t) - $1::text[])::text as row from public.${table} t order by 1`, [added])).rows);
    return JSON.stringify(rows);
  };
  const before = await everything();
  const summaryBefore = JSON.stringify((await asRole(old, "service_role", null, () => old.query("select * from public.daily_reminders()"))).result.rows);

  check("the upgrade to 0026 is there", step >= 0);
  if (step >= 0) {
    for (const file of migrationFiles.slice(step)) await applyMigration(old, file);
    check("the upgrade from 0025 rewrites no row of the farm", (await everything()) === before);
    const after = await asRole(old, "service_role", null, () => old.query("select * from public.daily_reminders()"));
    check("the summary of before counts the same, as the way back", JSON.stringify(after.result.rows) === summaryBefore, summaryBefore);

    // The next morning, at the hour it always came: everybody has their summary, and nobody a second one.
    const [{ next }] = (
      await old.query(`select (date_trunc('day', now() at time zone 'UTC') + interval '7 hours'
        + case when (now() at time zone 'UTC')::time < '07:00' then interval '0 days' else interval '1 day' end) at time zone 'UTC' as next`)
    ).rows;
    const tick = (moment) => old.query("select private.notifications_tick($1)", [moment]);
    await tick(new Date());
    const planned = await old.query("select distinct next_at, slot from private.notification_people");
    check(
      "everyone who is in a farm is told at 07:00 universal time from the day after",
      planned.rows.length === 1 && planned.rows[0].slot === "morning" && planned.rows[0].next_at.getTime() === next.getTime(),
      JSON.stringify(planned.rows),
    );
    check("nothing was sent by the upgrade itself", (await old.query("select 1 from private.notification_deliveries")).rows.length === 0);
    await tick(next);
    await tick(new Date(next.getTime() + 60000));
    const sent = await asRole(old, "service_role", null, () =>
      old.query("select token, app_level, kind from public.claim_notification_deliveries(500, $1)", [next]),
    );
    check(
      "each phone gets one summary, written for the app it has",
      JSON.stringify(sent.result.rows.map((row) => [row.token, row.app_level, row.kind]).sort()) ===
        JSON.stringify([
          ["owner-phone", 1, "summary"],
          ["worker-phone", 1, "summary"],
        ]),
      JSON.stringify(sent.result.rows),
    );
    const lines = await old.query("select details::jsonb -> 'lines' as lines from public.notifications where kind = 'summary' limit 1");
    check(
      "with what the old one counted, and the tasks",
      JSON.stringify(lines.rows[0].lines.map((line) => line.kind).sort()) === JSON.stringify(["care", "feed", "task"]),
      JSON.stringify(lines.rows[0].lines),
    );

    // An app of before this goes on writing as it did.
    expectOk(
      "an app of before registers its phone again",
      await asUser(old, userA, () =>
        old.query(
          `insert into public.push_tokens(user_id,farm_id,device_id,token,platform,language) values ($1,$2,'own','another','android','fr')
         on conflict (user_id,farm_id,device_id) do update set token = excluded.token, language = excluded.language`,
          [userA, farmId],
        ),
      ),
    );
    const [{ id: task }] = await as(
      userB,
      "insert into public.farm_tasks(farm_id,title,kind,due_on) values ($1,'Old app','general',current_date) returning id",
      [farmId],
    );
    expectOk("and corrects a task", await asUser(old, userB, () => old.query("update public.farm_tasks set title='Older app' where id=$1", [task])));

    // Who may see and change what ------------------------------------------------------
    const [mine] = await as(userA, "select id, user_id, updated_at from public.notifications where kind = 'care'");
    check("a person sees what they were told", mine?.user_id === userA);
    check("and nothing of what another member was", (await as(userA, "select 1 from public.notifications where user_id <> $1", [userA])).length === 0);
    check("somebody of another farm sees none of it", (await as(userC, "select 1 from public.notifications where farm_id = $1", [farmId])).length === 0);
    const read = await as(userA, "update public.notifications set read_at = now() where id = $1 returning read_at", [mine.id]);
    check("they say that they have read it", read.length === 1 && read[0].read_at !== null);
    check("nobody says so for them", (await as(userB, "update public.notifications set read_at = null where id = $1 returning id", [mine.id])).length === 0);
    for (const column of ["details", "priority", "resolved_at", "user_id", "created_at"]) {
      expectError(
        `the ${column} of a notification are the server's`,
        await asUser(old, userA, () => old.query(`update public.notifications set ${column} = ${column} where id = $1`, [mine.id])),
        "permission denied",
      );
    }
    expectError(
      "nobody writes a notification",
      await asUser(old, userA, () =>
        old.query(
          "insert into public.notifications(farm_id,user_id,kind,category,priority,item_key,stage,details) values ($1,$2,'care','health','high','x','today','{}')",
          [farmId, userA],
        ),
      ),
      "permission denied",
    );
    expectError(
      "or takes one away",
      await asUser(old, userA, () => old.query("delete from public.notifications where id = $1", [mine.id])),
      "permission denied",
    );

    const prefer = (user, farm, person, values = {}) => {
      const row = { farm_id: farm, user_id: person, ...values };
      const columns = Object.keys(row);
      return asUser(old, user, () =>
        old.query(
          `insert into public.notification_preferences(${columns.join(",")}) values (${columns.map((_, index) => `$${index + 1}`).join(",")})`,
          Object.values(row),
        ),
      );
    };
    expectOk("a person chooses what they are told", await prefer(userB, farmId, userB, { cleaning: false, morning_at: "05:30", time_zone: "Africa/Dakar" }));
    expectError("not for somebody else", await prefer(userA, farmId, userB), "row-level security");
    expectError("nor in a farm they are not in", await prefer(userA, otherFarm, userA), "row-level security");
    check("the owner does not see what a worker chose", (await as(userA, "select 1 from public.notification_preferences")).length === 0);
    for (const [column, value] of [
      ["morning_at", "7:00"],
      ["morning_at", "24:00"],
      ["evening_at", "19:60"],
      ["quiet_from", "late"],
      ["health_days", 15],
      ["money_days", -1],
      ["keep_days", 1],
      ["time_zone", ""],
    ]) {
      expectError(
        `"${value}" is no ${column}`,
        await asUser(old, userB, () => old.query(`update public.notification_preferences set ${column} = $1`, [value])),
        "check",
      );
    }

    // What is said of a task and of what cannot wait ------------------------------------
    const change = (sql, values) => asUser(old, userB, () => old.query(sql, values));
    expectOk(
      "a task has an hour, a reminder, and someone who does it",
      await change("update public.farm_tasks set due_at='15:00', remind_before=60, repeat_days=7, important=true, assigned_to=$2 where id=$1", [task, userA]),
    );
    const [given] = (await old.query("select assigned_to, assigned_by from public.farm_tasks where id=$1", [task])).rows;
    check("the server writes who gave it to them", given.assigned_to === userA && given.assigned_by === userB);
    await change("update public.farm_tasks set assigned_by=$2, title='Same task' where id=$1", [task, userA]);
    check("whatever the phone says", (await old.query("select assigned_by from public.farm_tasks where id=$1", [task])).rows[0].assigned_by === userB);
    expectError(
      "only a member of the farm can be given a task",
      await change("update public.farm_tasks set assigned_to=$2 where id=$1", [task, userC]),
      "foreign key",
    );
    for (const [column, value] of [
      ["due_at", "3 pm"],
      ["remind_before", 10081],
      ["repeat_days", 0],
    ]) {
      expectError(`"${value}" is no ${column} of a task`, await change(`update public.farm_tasks set ${column}=$2 where id=$1`, [task, value]), "check");
    }
    expectError("an emergency is open or over", await change("update public.sheep_health_records set emergency='maybe'"), "check");

    // An account that is deleted -------------------------------------------------------
    await change("update public.farm_tasks set assigned_to=$2 where id=$1", [task, userB]);
    await old.query("delete from public.farm_invites where accepted_by = $1", [userB]);
    await old.query("delete from auth.users where id = $1", [userB]);
    const left = (await old.query("select assigned_to, completed_at from public.farm_tasks where id=$1", [task])).rows;
    check("the task of an account that is deleted stays, and is everyone's", left.length === 1 && left[0].assigned_to === null);
    check(
      "and nothing of what that person was told is left",
      (await old.query("select 1 from public.notifications where user_id=$1", [userB])).rows.length === 0,
    );
  }
  await old.close();
}
// A project on 0030 with feed that it buys and gives. From 0031 on a feed can come in
// packs, whoever gave it is named, and what is given each day can be kept as a round.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0031_"));
  const old = await createDatabase(step < 0 ? migrationFiles : migrationFiles.slice(0, step), projectDefaults.current);
  const ask = (user, sql, values = []) => asUser(old, user, async () => (await old.query(sql, values)).rows);
  const as = async (user, sql, values = []) => {
    const outcome = await ask(user, sql, values);
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result;
  };
  const [{ id: farmId }] = await as(userA, "insert into public.farms(name) values ('North') returning id");
  const [{ id: otherFarm }] = await as(userC, "insert into public.farms(name) values ('Elsewhere') returning id");
  const [{ code }] = await as(userA, "insert into public.farm_invites(farm_id,member_name) values ($1,'Moussa') returning code", [farmId]);
  await as(userB, "select public.accept_farm_invite($1)", [code]);
  // What the app of before says of a feed and of a movement.
  const newFeed = (user, farm, name) => as(user, "insert into public.feed_items(farm_id,name,unit) values ($1,$2,'kg') returning id", [farm, name]);
  const newMovement = (user, feed, kind, quantity) =>
    as(user, "insert into public.feed_movements(farm_id,feed_item_id,kind,quantity) values ($1,$2,$3,$4) returning *", [farmId, feed, kind, quantity]);
  const [{ id: hay }] = await newFeed(userA, farmId, "Hay");
  const [{ id: grain }] = await newFeed(userB, farmId, "Grain");
  const [{ id: elsewhere }] = await newFeed(userC, otherFarm, "Straw");
  const [bought] = await newMovement(userA, hay, "purchase", 500);
  const [given] = await newMovement(userB, hay, "usage", 23.5);
  await as(userA, "insert into public.feed_purchase_costs(movement_id,farm_id,total_cost) values ($1,$2,150000)", [bought.id, farmId]);
  const everything = async () => {
    const rows = [];
    for (const table of ["farms", "farm_members", "feed_items", "feed_movements", "feed_purchase_costs"]) {
      // What this one adds, and what those after it do.
      const added = ["pack_unit", "pack_size", "done_by", "note_id", "also_noted", "noted_with", "my_word", "counted_after", ...addedSince0041];
      rows.push((await old.query(`select (to_jsonb(t) - $1::text[])::text as row from public.${table} t order by 1`, [added])).rows);
    }
    return JSON.stringify(rows);
  };
  const before = await everything();

  check("the upgrade to 0031 is there", step >= 0);
  if (step >= 0) {
    for (const file of migrationFiles.slice(step)) await applyMigration(old, file);
    check("the upgrade from 0030 rewrites no row of the feed", (await everything()) === before);
    const [first] = (await old.query("select done_by from public.feed_movements where id = $1", [given.id])).rows;
    check("nobody is named for what was given before it", first.done_by === null);

    // An app of before goes on as it did, and has its person named too ------------------
    const [later] = await newMovement(userB, hay, "usage", 20);
    check("whoever gives a feed is named, also by an app of before", later.done_by === userB);
    const [corrected] = await as(userA, "update public.feed_movements set quantity = 21 where id = $1 returning *", [later.id]);
    check("a correction by someone else leaves the name", corrected.done_by === userB && Number(corrected.quantity) === 21);
    const [signed] = await as(
      userB,
      "insert into public.feed_movements(farm_id,feed_item_id,kind,quantity,done_by) values ($1,$2,'usage',1,$3) returning id, done_by",
      [farmId, hay, userA],
    );
    check("nobody signs for someone else", signed.done_by === userB);
    const [again] = await as(userA, "update public.feed_movements set done_by = $2, notes = 'Mine' where id = $1 returning done_by", [signed.id, userA]);
    check("nor afterwards", again.done_by === userB);
    await as(userB, "update public.feed_movements set deleted_at = now() where id = $1", [signed.id]);
    const [back] = await as(userA, "update public.feed_movements set deleted_at = null where id = $1 returning done_by", [signed.id]);
    check("one that was taken back is of whoever notes it again", back.done_by === userA);

    // The packs ------------------------------------------------------------------------
    const pack = (user, unit, size, feed = hay) =>
      ask(user, "update public.feed_items set pack_unit = $2, pack_size = $3 where id = $1 returning pack_unit, pack_size::float8 as pack_size", [
        feed,
        unit,
        size,
      ]);
    const inBags = expectOk("a worker says that hay comes in bags of 50 kg", await pack(userB, "bag", 50));
    check("the pack is kept", inBags?.[0]?.pack_unit === "bag" && inBags[0].pack_size === 50);
    const half = expectOk("a pack keeps its hundredths", await pack(userA, "bag", "12.345"));
    check("and no more than that", half?.[0]?.pack_size === 12.35, JSON.stringify(half));
    for (const [what, unit, size] of [
      ["a pack without a size", "bag", null],
      ["a size without a pack", null, 50],
      ["a pack without a name", "  ", 50],
      ["a pack with a name of 21 letters", "b".repeat(21), 50],
      ["a pack of nothing", "bag", 0],
      ["a pack of less than nothing", "bag", -1],
      ["a pack of what is no number", "bag", "NaN"],
      ["a pack larger than any quantity", "bag", 1000000],
    ]) {
      expectError(`${what} is refused`, await pack(userA, unit, size), "feed_items_pack");
    }
    const loose = expectOk("a feed is no longer bought in packs", await pack(userA, null, null));
    check("both go together", loose?.[0]?.pack_unit === null && loose[0].pack_size === null);
    check("nobody else's feed has a pack from here", (await pack(userC, "bag", 50)).result?.length === 0);
    await pack(userA, "bag", 50);
    const [unit] = await as(userB, "update public.feed_items set low_stock_days = 7 where id = $1 returning *", [hay]);
    check("an app of before corrects the feed and leaves its pack", unit.pack_unit === "bag" && Number(unit.pack_size) === 50);
    const [{ stock }] = (
      await old.query(
        "select sum(case when kind = 'purchase' then quantity else -quantity end)::float8 as stock from public.feed_movements where feed_item_id = $1 and deleted_at is null",
        [hay],
      )
    ).rows;
    check("what is left is counted in kilograms, whatever a bag holds", stock === 500 - 23.5 - 21 - 1, String(stock));

    // The rounds -----------------------------------------------------------------------
    const newRound = (user, farm, name, species = null, notes = null) =>
      ask(user, "insert into public.feed_rounds(farm_id,name,species,notes) values ($1,$2,$3,$4) returning *", [farm, name, species, notes]);
    const newLine = (user, farm, round, feed, quantity, place = 0) =>
      ask(user, "insert into public.feed_round_items(farm_id,round_id,feed_item_id,quantity,place) values ($1,$2,$3,$4,$5) returning *", [
        farm,
        round,
        feed,
        quantity,
        place,
      ]);
    const morning = expectOk("a worker keeps a round", await newRound(userB, farmId, "Morning sheep round", "sheep", "Water first"))?.[0];
    const evening = expectOk("so does the owner, for the whole farm", await newRound(userA, farmId, "Evening round"))?.[0];
    check("it is dated by the server", morning?.deleted_at === null && new Date(morning?.updated_at).getFullYear() > 2020 && evening?.species === null);
    expectError("a round has a name", await newRound(userA, farmId, "   "), "feed_rounds_name_check");
    expectError("of 60 letters at most", await newRound(userA, farmId, "r".repeat(61)), "feed_rounds_name_check");
    expectError("it is for animals that the app knows", await newRound(userA, farmId, "Goats", "goats"), "feed_rounds_species_check");
    expectError("its notes have an end", await newRound(userA, farmId, "Long", null, "n".repeat(1001)), "feed_rounds_notes_check");
    expectError("nobody adds a round to a farm they are not in", await newRound(userC, farmId, "Mine"), "row-level security");
    const inMorning = expectOk("a feed is put in the round", await newLine(userB, farmId, morning?.id, hay, 23.5, 0))?.[0];
    expectOk("and another one after it", await newLine(userA, farmId, morning?.id, grain, 6, 1));
    expectOk("the same feed is in another round too", await newLine(userA, farmId, evening?.id, hay, 20, 0));
    expectError("one round has a feed once", await newLine(userA, farmId, morning?.id, hay, 5, 2), "feed_round_items_once_idx");
    expectError("a line gives something", await newLine(userA, farmId, evening?.id, grain, 0), "feed_round_items_quantity_check");
    expectError("a line has its place", await newLine(userA, farmId, evening?.id, grain, 1, -1), "feed_round_items_place_check");
    expectError("not with a feed of another farm", await newLine(userA, farmId, evening?.id, elsewhere, 1), "feed_round_items_item_fkey");
    expectError("nor in a round of another farm", await newLine(userC, otherFarm, morning?.id, elsewhere, 1), "feed_round_items_round_fkey");
    expectError("nobody adds to a round of a farm they are not in", await newLine(userC, farmId, evening?.id, grain, 1), "row-level security");
    const change = expectOk(
      "a line is corrected and moved",
      await ask(userA, "update public.feed_round_items set quantity = 25, place = 3 where id = $1 returning quantity::float8 as quantity, place", [
        inMorning?.id,
      ]),
    );
    check("as it was said", change?.[0]?.quantity === 25 && change[0].place === 3);
    expectOk("a line is taken out", await ask(userB, "update public.feed_round_items set deleted_at = now() where id = $1", [inMorning?.id]));
    expectOk("and the feed can be put in again", await newLine(userB, farmId, morning?.id, hay, 30, 0));
    for (const table of ["feed_rounds", "feed_round_items"]) {
      expectError(`a row of ${table} is never hard-deleted`, await ask(userA, `delete from public.${table}`), "permission denied");
      check(`somebody of another farm sees nothing of ${table}`, (await as(userC, `select 1 from public.${table} where farm_id = $1`, [farmId])).length === 0);
      check(`and changes nothing there`, (await as(userC, `update public.${table} set deleted_at = now() returning id`)).length === 0);
      expectError(`a visitor cannot ask for ${table}`, await asRole(old, "anon", null, () => old.query(`select 1 from public.${table}`)), "permission denied");
    }
    const seen = await as(
      userB,
      "select r.name, i.quantity::float8 as quantity from public.feed_rounds r join public.feed_round_items i on i.round_id = r.id where i.deleted_at is null",
    );
    check("a worker reads the rounds of the farm", seen.length === 3, JSON.stringify(seen));
    check(
      "and nothing of what the feed cost",
      (await as(userB, "select 1 from public.feed_purchase_costs")).length === 0 &&
        !(await old.query("select 1 from information_schema.columns where table_name like 'feed_round%' and column_name ~ 'cost|price|amount'")).rows.length,
    );

    // How long a stock lasts ------------------------------------------------------------
    // By its feedings: [how many days ago, from ... to ..., how much a day].
    const lasts = async (stock, feedings, warning = 365) => {
      const [{ id }] = await as(userA, "insert into public.feed_items(farm_id,name,unit,low_stock_days) values ($1,'Counted','kg',$2) returning id", [
        farmId,
        warning,
      ]);
      let used = 0;
      for (const [from, to, quantity] of feedings) {
        for (let ago = from; ago >= to; ago -= 1) {
          await old.query(
            "insert into public.feed_movements(farm_id,feed_item_id,kind,quantity,recorded_on) values ($1,$2,'usage',$3,'2026-12-28'::date - $4::int)",
            [farmId, id, quantity, ago],
          );
          used += quantity;
        }
      }
      await old.query("insert into public.feed_movements(farm_id,feed_item_id,kind,quantity,recorded_on) values ($1,$2,'purchase',$3,'2026-10-01')", [
        farmId,
        id,
        stock + used,
      ]);
      const found = await old.query(
        "select state, details -> 'days' as days from private.reminder_items($1, '2026-12-28', 14) where item_key = 'feed:' || $2",
        [farmId, id],
      );
      await old.query("update public.feed_items set deleted_at = now() where id = $1", [id]);
      return found.rows[0]?.days ?? null;
    };
    for (const [what, stock, feedings, days, warning] of [
      ["the same every day, once today's is given", 200, [[40, 0, 10]], 20],
      ["and before it is given: the day is not over", 200, [[40, 1, 10]], 20],
      [
        "a part of today's feed changes nothing yet",
        200,
        [
          [40, 1, 10],
          [0, 0, 5],
        ],
        20,
      ],
      [
        "twice as much for a week counts three times",
        240,
        [
          [40, 7, 10],
          [6, 0, 20],
        ],
        17,
      ],
      [
        "half as much for a week, after some sheep were sold",
        240,
        [
          [40, 7, 20],
          [6, 0, 10],
        ],
        14,
      ],
      ["on the first day, what was given on it", 100, [[0, 0, 10]], 10],
      ["on the second morning, what was given on the first", 90, [[1, 1, 10]], 9],
      [
        "a block now and then",
        5,
        [
          [20, 20, 1],
          [0, 0, 1],
        ],
        52,
      ],
      ["nothing for a month says nothing", 5, [[31, 31, 1]], null],
      ["a warning at that very day", 200, [[40, 0, 10]], 20, 20],
      ["and none a day before", 200, [[40, 0, 10]], null, 19],
    ]) {
      const found = await lasts(stock, feedings, warning);
      check(`a stock lasts by what is given: ${what}`, found === days, `${found} days`);
    }
  }
  await old.close();
}
// A project on 0031 whose owner has a payment left from a sale that was taken back. From 0032
// on what it was is said once, whoever says it and with whichever app.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0032_"));
  const old = await createDatabase(step < 0 ? migrationFiles : migrationFiles.slice(0, step), projectDefaults.current);
  const ask = (user, sql, values = []) => asUser(old, user, async () => (await old.query(sql, values)).rows);
  const as = async (user, sql, values = []) => {
    const outcome = await ask(user, sql, values);
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result;
  };
  const [{ id: farmId }] = await as(userA, "insert into public.farms(name) values ('North') returning id");
  const [{ id: otherFarm }] = await as(userC, "insert into public.farms(name) values ('Elsewhere') returning id");
  const [{ code }] = await as(userA, "insert into public.farm_invites(farm_id,member_name) values ($1,'Moussa') returning code", [farmId]);
  await as(userB, "select public.accept_farm_invite($1)", [code]);
  const newRam = async (user, farm, tag) =>
    (await as(user, "insert into public.sheep(farm_id,tag_number,sex) values ($1,$2,'male') returning id", [farm, tag]))[0].id;
  // Sells it for 80,000 of which 50,000 are paid, and gives the id of what is owed.
  const sells = async (user, farm, ram, terms = crypto.randomUUID()) => {
    const [{ sale_id: sale }] = await as(user, "update public.sheep set status='sold', sale_date='2026-10-01' where id=$1 returning sale_id", [ram]);
    const said = JSON.stringify({ id: terms, sale, received: 50000, buyer: "Ousmane" });
    await as(
      user,
      `insert into public.sheep_prices(sheep_id,farm_id,sale_price,sale_id,sale_terms) values ($1,$2,80000,$3,$4)
       on conflict (sheep_id) do update set sale_price=80000, sale_id=$3, sale_terms=$4, deleted_at=null`,
      [ram, farm, sale, said],
    );
    return terms;
  };
  const takesBack = (ram) => as(userB, "update public.sheep set status='alive', sale_date=null, sale_id=null where id=$1", [ram]);
  const pays = async (user, farm, ram, terms, amount) =>
    (
      await as(
        user,
        "insert into public.finance_entries(farm_id,kind,category,amount,entered_on,species,sheep_id,sale_terms_id) values ($1,'income','animals',$2,'2026-10-10','sheep',$3,$4) returning id",
        [farm, amount, ram, terms],
      )
    )[0].id;
  // A ram whose sale was taken back, with the payment that is left of it.
  let tags = 0;
  const loosePayment = async (amount = 20000) => {
    const ram = await newRam(userA, farmId, `R-${(tags += 1)}`);
    const payment = await pays(userA, farmId, ram, await sells(userA, farmId, ram), amount);
    await takesBack(ram);
    return { ram, payment };
  };
  const first = await loosePayment();
  const milk = (
    await as(userA, "insert into public.finance_entries(farm_id,kind,category,amount,entered_on) values ($1,'income','milk',9000,'2026-12-01') returning id", [
      farmId,
    ])
  )[0].id;
  // Until then two phones could each say what a payment was. The review before the upgrade names it.
  const said = await loosePayment(15000);
  for (let phone = 0; phone < 2; phone += 1) {
    await as(
      userA,
      "insert into public.finance_entries(farm_id,kind,category,amount,entered_on,species,sheep_id) values ($1,'income','other',15000,'2026-10-10','sheep',$2)",
      [farmId, said.ram],
    );
  }
  await as(userA, "update public.finance_entries set deleted_at=now() where id=$1", [said.payment]);
  const review = readFileSync(path.join(migrationsFolder, "..", "tests", "contradictions-preflight.sql"), "utf8");
  const reviewed = (await old.query(review)).rows.map(({ issue }) => issue);
  check(
    "a payment that was said twice is named for review, and nothing else",
    reviewed.join() === "possible_payment_twice,possible_payment_twice",
    reviewed.join(),
  );
  const everything = async () =>
    (await old.query("select (to_jsonb(f) - 'replaces_id')::text as row from public.finance_entries f order by id")).rows.map((one) => one.row).join();
  const before = await everything();

  check("the upgrade to 0032 is there", step >= 0);
  if (step >= 0) {
    for (const file of migrationFiles.slice(step)) await applyMigration(old, file);
    check("the upgrade from 0031 rewrites no entry", (await everything()) === before);
    check(
      "and none of them takes the place of another",
      (await old.query("select 1 from public.finance_entries where replaces_id is not null")).rows.length === 0,
    );

    // What the new app sends: a row that names the payment. Without a value the column says that an app of before wrote it.
    const answer = (user, { ram, payment, terms = null, amount = 20000, removed = null, id = crypto.randomUUID(), farm = farmId, on = "2026-10-10" }) =>
      ask(
        user,
        `insert into public.finance_entries(id,farm_id,kind,category,amount,entered_on,species,sheep_id,sale_terms_id,replaces_id,deleted_at)
         values ($1,$2,'income',$3,$4,$5,'sheep',$6,$7,$8,$9) on conflict (id) do nothing returning *`,
        [id, farm, terms ? "animals" : "other", amount, on, ram, terms, payment, removed],
      );
    const older = (user, { ram, amount = 20000, terms = null, on = "2026-10-10", notes = null }) =>
      ask(
        user,
        "insert into public.finance_entries(farm_id,kind,category,amount,entered_on,species,sheep_id,sale_terms_id,notes) values ($1,'income',$2,$3,$4,'sheep',$5,$6,$7) returning *",
        [farmId, terms ? "animals" : "other", amount, on, ram, terms, notes],
      );
    const active = async (ram) =>
      (await old.query("select id, amount::int as amount, replaces_id from public.finance_entries where sheep_id=$1 and deleted_at is null order by id", [ram]))
        .rows;

    const [settled] = expectOk("the owner says what the payment was", await answer(userA, first)) ?? [];
    check("it takes the place of the payment", settled?.replaces_id === first.payment && (await active(first.ram)).length === 1);
    const again = expectOk("the same row sent again writes nothing", await answer(userA, { ...first, id: settled?.id }));
    check("and is there once", again?.length === 0 && (await active(first.ram)).length === 1);
    expectError("another answer to it is refused", await answer(userA, first), "the payment was settled");
    expectError("also when it was given back", await answer(userA, { ...first, removed: "2026-12-29T10:00:00Z" }), "the payment was settled");
    expectError(
      "the payment does not come back beside its answer",
      await ask(userA, "update public.finance_entries set deleted_at=null where id=$1", [first.payment]),
      "the payment was settled",
    );
    const [other] = await as(userA, "update public.finance_entries set replaces_id=$2, notes='Cash' where id=$1 returning replaces_id", [settled.id, milk]);
    check("what it takes the place of is said once", other.replaces_id === first.payment);
    await as(userA, "update public.finance_entries set deleted_at=now() where id=$1", [settled.id]);
    expectOk(
      "an answer that was a mistake is taken back and given anew, as the row it is",
      await ask(userA, "update public.finance_entries set deleted_at=null where id=$1 returning id", [settled.id]),
    );
    check("one payment is one income through all of it", (await active(first.ram)).map((one) => one.amount).join() === "20000");

    const back = await loosePayment();
    expectOk("that the money was given back is an answer too", await answer(userA, { ...back, removed: "2026-12-29T10:00:00Z" }));
    check("nothing of it counts", (await active(back.ram)).length === 0);
    expectError("and nobody makes an income of it after that", await answer(userA, back), "the payment was settled");
    expectError(
      "nor brings it back",
      await ask(userA, "update public.finance_entries set deleted_at=null, amount=25000 where id=$1", [back.payment]),
      "the payment was settled",
    );

    // The sale it is for ---------------------------------------------------------------
    const stands = await newRam(userA, farmId, "Sold");
    const terms = await sells(userA, farmId, stands);
    const part = await pays(userA, farmId, stands, terms, 20000);
    expectError("a payment of a sale that stands is not another income", await answer(userA, { ram: stands, payment: part }), "the sale of the payment stands");
    expectError(
      "nor was it given back",
      await answer(userA, { ram: stands, payment: part, removed: "2026-12-29T10:00:00Z" }),
      "the sale of the payment stands",
    );
    check("it is where it was", (await active(stands)).map((one) => one.id).join() === part);
    const moved = await loosePayment();
    const now = await sells(userA, farmId, moved.ram);
    expectError("it goes to no sale that the animal does not have", await answer(userA, { ...moved, terms }), "the payment is for no sale that stands");
    check("and the payment waits as before", (await active(moved.ram)).map((one) => one.id).join() === moved.payment);
    const [onSale] = expectOk("it goes to the sale that the animal has now", await answer(userA, { ...moved, terms: now })) ?? [];
    check("in one piece", onSale?.sale_terms_id === now && (await active(moved.ram)).length === 1);
    const corrected = await loosePayment();
    await as(userA, "update public.finance_entries set amount=21000 where id=$1", [corrected.payment]);
    expectError("an answer to an amount that was corrected since is refused", await answer(userA, corrected), "the payment was corrected since");
    expectOk("and one to the amount there is, is not", await answer(userA, { ...corrected, amount: 21000 }));

    // Who may, and of what ---------------------------------------------------------------
    const mine = await loosePayment();
    expectError("a worker says nothing of the money", await answer(userB, mine), "row-level security");
    expectError("nor does somebody of another farm", await answer(userC, mine), "row-level security");
    const theirs = await newRam(userC, otherFarm, "X");
    expectError(
      "an entry of another farm is no payment of this one",
      await answer(userC, { ram: theirs, payment: mine.payment, farm: otherFarm }),
      "unknown payment",
    );
    expectError("an income of milk is no payment either", await answer(userA, { ram: mine.ram, payment: milk }), "unknown payment");
    expectError(
      "only an income answers",
      await ask(
        userA,
        "insert into public.finance_entries(farm_id,kind,category,amount,entered_on,species,sheep_id,replaces_id) values ($1,'expense','other',20000,'2026-10-10','sheep',$2,$3)",
        [farmId, mine.ram, mine.payment],
      ),
      "finance_entries_replaces_check",
    );
    check("the payment is untouched by all of them", (await active(mine.ram)).map((one) => one.id).join() === mine.payment);

    // An app of before ---------------------------------------------------------------------
    expectOk("it takes the payment back", await ask(userA, "update public.finance_entries set deleted_at=now() where id=$1", [mine.payment]));
    const [linked] = expectOk("and writes the income", await older(userA, mine)) ?? [];
    check("which the farm knows for the answer", linked?.replaces_id === mine.payment);
    expectError("a second phone with such an app is refused its own", await older(userA, mine), "the payment was settled");
    expectError("and so is the new app", await answer(userA, mine), "the payment was settled");
    const [free] = expectOk("an income of another amount is an income of its own", await older(userA, { ...mine, amount: 500 })) ?? [];
    check("that takes the place of nothing", free?.replaces_id === null);
    const [sale] =
      expectOk(
        "so is what it writes of anything else",
        await ask(userA, "insert into public.finance_entries(farm_id,kind,category,amount,entered_on) values ($1,'income','milk',1,'2026-12-02') returning *", [
          farmId,
        ]),
      ) ?? [];
    check("without a trace of the default", sale?.replaces_id === null);
  }
  await old.close();
}
// A project on 0032 with feedings and tasks. From 0033 on a row remembers who else noted the
// same, and whoever takes theirs back takes back no other one's.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0033_"));
  const old = await createDatabase(step < 0 ? migrationFiles : migrationFiles.slice(0, step), projectDefaults.current);
  const ask = (user, sql, values = []) => asUser(old, user, async () => (await old.query(sql, values)).rows);
  const as = async (user, sql, values = []) => {
    const outcome = await ask(user, sql, values);
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result;
  };
  const [{ id: farmId }] = await as(userA, "insert into public.farms(name) values ('North') returning id");
  const [{ code }] = await as(userA, "insert into public.farm_invites(farm_id,member_name) values ($1,'Moussa') returning code", [farmId]);
  await as(userB, "select public.accept_farm_invite($1)", [code]);
  await as(userC, "insert into public.farms(name) values ('Elsewhere')");
  const [{ id: hay }] = await as(userA, "insert into public.feed_items(farm_id,name,unit) values ($1,'Hay','kg') returning id", [farmId]);
  await as(userA, "insert into public.feed_movements(farm_id,feed_item_id,kind,quantity) values ($1,$2,'usage',5)", [farmId, hay]);
  await as(userA, "insert into public.farm_tasks(farm_id,title,kind,due_on,completed_at) values ($1,'Old','general','2026-12-01',now())", [farmId]);
  await as(userA, "insert into public.upkeep_items(farm_id,kind,name,every_days) values ($1,'cleaning','Shelter A',7)", [farmId]);
  const everything = async () => {
    const rows = [];
    for (const table of ["feed_movements", "farm_tasks", "upkeep_items"]) {
      const added = ["note_id", "also_noted", "noted_with", "my_word", "from_task_id", "counted_after", ...addedSince0041];
      rows.push((await old.query(`select (to_jsonb(t) - $1::text[])::text as row from public.${table} t order by 1`, [added])).rows);
    }
    return JSON.stringify(rows);
  };
  const before = await everything();

  check("the upgrade to 0033 is there", step >= 0);
  if (step >= 0) {
    for (const file of migrationFiles.slice(step)) await applyMigration(old, file);
    check("the upgrade from 0032 rewrites no feeding and no task", (await everything()) === before);

    // A feeding under an id that two phones work out alike: the line, then which feeding of the day.
    let lines = 0;
    const newLine = () => `aaaaaaaa-0000-8000-8000-${String((lines += 1)).padStart(8, "0")}`;
    const notes = (user, id, note, quantity = 23, more = {}) =>
      ask(
        user,
        `insert into public.feed_movements(id,farm_id,feed_item_id,kind,quantity,note_id,deleted_at) values ($1,$2,$3,$4,$5,$6,$7)
         on conflict (id) do nothing returning *`,
        [id, farmId, hay, more.kind ?? "usage", quantity, note, more.deleted ?? null],
      );
    const asks = (user, id, word, removed = null) =>
      ask(user, "update public.feed_movements set my_word=$2, deleted_at=$3 where id=$1 returning *", [id, word, removed]);
    const feeding = async (id) =>
      (await old.query("select done_by, note_id, also_noted, deleted_at is null as stands, my_word from public.feed_movements where id=$1", [id])).rows[0];
    const [noteA, noteB, noteC] = Array.from({ length: 3 }, () => crypto.randomUUID());
    const is = (row, stands, by, note, also) =>
      row?.stands === stands && row.done_by === by && row.note_id === note && row.also_noted === also && row.my_word === null;

    const one = `${newLine()}0001`;
    expectOk("the owner notes a feeding", await notes(userA, one, noteA));
    const second = expectOk("a worker notes the same", await notes(userB, one, noteB));
    check(
      "no second row is written, and the first remembers both",
      second?.length === 0 && is(await feeding(one), true, userA, noteA, `${userB}/${noteB}`),
      JSON.stringify(await feeding(one)),
    );
    const was = (await old.query("select updated_at from public.feed_movements where id=$1", [one])).rows[0].updated_at;
    await notes(userB, one, noteB);
    check(
      "the same request again changes nothing",
      (await old.query("select updated_at from public.feed_movements where id=$1", [one])).rows[0].updated_at.getTime() === was.getTime(),
    );
    expectOk("the worker takes theirs back", await asks(userB, one, `back ${noteB}`, "2026-12-29T10:00:00Z"));
    check("the feeding is the owner's as before", is(await feeding(one), true, userA, noteA, null), JSON.stringify(await feeding(one)));
    await asks(userB, one, `back ${noteB}`);
    check("asked again, nothing changes", is(await feeding(one), true, userA, noteA, null));
    await asks(userB, one, `back ${noteA}`);
    check("nobody takes back the note of somebody else", is(await feeding(one), true, userA, noteA, null));
    await asks(userB, one, `also ${noteB}`);
    await asks(userB, one, `also ${noteB}`);
    check("said twice, it is remembered once", is(await feeding(one), true, userA, noteA, `${userB}/${noteB}`), JSON.stringify(await feeding(one)));
    await asks(userA, one, `back ${noteA}`, "2026-12-29T10:00:00Z");
    check("when the owner takes theirs back it is the worker's", is(await feeding(one), true, userB, noteB, null), JSON.stringify(await feeding(one)));
    await asks(userB, one, `back ${noteB}`);
    check("and with the last note it goes", (await feeding(one)).stands === false);
    await as(userA, "update public.feed_movements set my_word=$2 where id=$1", [one, `also ${noteC}`]);
    check("a word on a feeding that is gone does not bring it back", (await feeding(one)).stands === false);
    await as(userA, "update public.feed_movements set deleted_at=null, note_id=$2 where id=$1", [one, noteC]);
    check("noted anew it is of whoever did", is(await feeding(one), true, userA, noteC, null));

    const three = `${newLine()}0001`;
    await notes(userA, three, noteA);
    await notes(userA, three, noteB);
    check("one person on two phones has two notes", is(await feeding(three), true, userA, noteA, `${userA}/${noteB}`));
    await asks(userA, three, `back ${noteB}`);
    check("and takes back the one they mean", is(await feeding(three), true, userA, noteA, null));
    const several = `${newLine()}0001`;
    await notes(userA, several, noteA);
    await notes(userA, several, noteB);
    await asks(userA, several, `back ${noteA} ${noteB}`, "2026-12-29T10:00:00Z");
    check("of two notes in one word the first one goes", is(await feeding(several), true, userA, noteB, null), JSON.stringify(await feeding(several)));
    await asks(userA, several, `back ${noteB}`, "2026-12-29T10:00:00Z");
    check("and the other one when the phone asks for it after that", (await feeding(several)).stands === false);

    // An app of before says no word, and its notes have no id.
    const plain = `${newLine()}0001`;
    await notes(userA, plain, null);
    await notes(userB, plain, null);
    check("the notes of an app of before count too", is(await feeding(plain), true, userA, null, `${userB}/-`), JSON.stringify(await feeding(plain)));
    await as(userB, "update public.feed_movements set deleted_at=now() where id=$1", [plain]);
    check("when it removes the row, that is first what its own person noted", is(await feeding(plain), true, userA, null, null));
    await as(userB, "update public.feed_movements set deleted_at=now() where id=$1", [plain]);
    check("and then what they looked at", (await feeding(plain)).stands === false);
    const whole = `${newLine()}0001`;
    await notes(userA, whole, noteA);
    await notes(userB, whole, noteB);
    await asks(userA, whole, "all", "2026-12-29T10:00:00Z");
    check("somebody who saw both notes and ends it does so for both", (await feeding(whole)).stands === false);

    // The same turn of the day under two ids: one of them was taken back and noted anew.
    const turn = newLine();
    await notes(userA, `${turn}0101`, noteA);
    const [aside] = expectOk("the same turn under another id is no second feeding", await notes(userB, `${turn}0001`, noteB)) ?? [];
    check(
      "it is put away, and its note goes to the first",
      aside?.deleted_at !== null && is(await feeding(`${turn}0101`), true, userA, noteA, `${userB}/${noteB}`),
    );
    // It is taken back by way of its own row: a phone need not have heard of the other one.
    const theOwners = () => feeding(`${turn}0101`);
    const word = (user, id, word) => ask(user, "update public.feed_movements set my_word=$2 where id=$1 returning *", [id, word]);
    await word(userA, `${turn}0001`, `back ${noteB}`);
    await word(userC, `${turn}0001`, `back ${noteB}`);
    check("nobody else takes it back there", is(await theOwners(), true, userA, noteA, `${userB}/${noteB}`), JSON.stringify(await theOwners()));
    expectOk("whoever noted it takes it back by way of the row that was put away", await word(userB, `${turn}0001`, `back ${noteB}`));
    check(
      "it goes from where it is counted, and that feeding stays the owner's",
      is(await theOwners(), true, userA, noteA, null) && (await feeding(`${turn}0001`)).stands === false,
      JSON.stringify(await theOwners()),
    );
    for (const [what, correction] of [
      ["with the last note the feeding goes that way too", null],
      ["but not one that somebody has corrected since", "quantity=20"],
      ["nor one that was moved to another day", "recorded_on='2026-12-01'"],
    ]) {
      const line = newLine();
      await notes(userA, `${line}0101`, noteA);
      await notes(userB, `${line}0001`, null);
      await asks(userA, `${line}0101`, `back ${noteA}`);
      if (correction) await as(userA, `update public.feed_movements set ${correction} where id=$1`, [`${line}0101`]);
      const its = await feeding(`${line}0101`);
      await word(userB, `${line}0001`, "back -");
      check(what, is(its, true, userB, null, null) && (await feeding(`${line}0101`)).stands === (correction !== null), JSON.stringify(its));
    }
    expectError("with another quantity a person settles it", await notes(userB, `${turn}0201`, noteC, 25), "the feeding was noted otherwise");
    expectOk("the second turn of the day is a feeding of its own", await notes(userB, `${turn}0002`, noteC));
    check("it counts", (await feeding(`${turn}0002`)).stands === true);
    const [purchase] = expectOk("a purchase is never taken for a feeding", await notes(userA, `${turn}0301`, noteC, 23, { kind: "purchase" })) ?? [];
    check("nor put away", purchase?.deleted_at === null);
    const drawn = [crypto.randomUUID(), crypto.randomUUID()];
    for (const id of drawn) await notes(userA, id, noteA);
    check("feedings that were each typed are each a feeding", (await feeding(drawn[0])).stands && (await feeding(drawn[1])).stands);

    // Who may, and what is kept --------------------------------------------------------------
    expectError("nobody of another farm notes the same", await notes(userC, three, noteC), "row-level security");
    check("and nothing of it is remembered", (await feeding(three)).also_noted === null);
    check(
      "nor does their word change anything",
      (await asks(userC, three, `also ${noteC}`)).result?.length === 0 && (await feeding(three)).also_noted === null,
    );
    const [forged] = await as(
      userB,
      "update public.feed_movements set done_by=$2, note_id=$3, also_noted='x/y' where id=$1 returning done_by, note_id, also_noted",
      [three, userB, noteC],
    );
    check("nobody writes who noted it", forged.done_by === userA && forged.note_id === noteA && forged.also_noted === null);
    await asks(userB, three, "drop table");
    await asks(userB, three, "also anything ' or 1=1");
    check(
      "a word that the farm does not know changes nothing, and a note that is none has no id",
      is(await feeding(three), true, userA, noteA, `${userB}/-`),
      JSON.stringify(await feeding(three)),
    );
    const list = `${three} ${one}`;
    const [together] = await as(userA, "update public.feed_movements set noted_with=$2 where id=$1 returning noted_with", [three, list]);
    check("what was noted together is kept as it is said", together.noted_with === list);
    for (const wrong of ["", "hay grain", `${three},${one}`, `${three} `]) {
      expectError(
        `a list that is none is refused: "${wrong.slice(0, 12)}"`,
        await ask(userA, "update public.feed_movements set noted_with=$2 where id=$1", [three, wrong]),
        "feed_movements_noted_with_check",
      );
    }
    // Two rounds that share a feed: the rest of either can still be on its way.
    const [shared, more] = [`${newLine()}0001`, `${newLine()}0001`];
    const named = async () => (await old.query("select noted_with from public.feed_movements where id=$1", [shared])).rows[0].noted_with;
    await notes(userA, shared, noteA);
    await as(
      userB,
      `insert into public.feed_movements(id,farm_id,feed_item_id,kind,quantity,note_id,noted_with) values ($1,$2,$3,'usage',23,$4,$5) on conflict (id) do nothing returning id`,
      [shared, farmId, hay, noteB, `${more} ${shared}`],
    );
    check("a feeding that was given alone names the rest of the round it was given with too", (await named()) === `${more} ${shared}`, await named());
    await as(userA, "update public.feed_movements set my_word=$2, noted_with=$3 where id=$1 returning id", [shared, `also ${noteC}`, `${shared} ${three}`]);
    check("and that of a third press, each feeding once", (await named()) === `${more} ${shared} ${three}`, await named());
    await as(userB, "update public.feed_movements set my_word=$2, noted_with=$3 where id=$1 returning id", [shared, `back ${noteB}`, `${more} ${shared}`]);
    check("a note that is taken back leaves what the others named", (await named()) === `${more} ${shared} ${three}`, await named());
    await as(userA, "update public.feed_movements set noted_with=$2 where id=$1 returning id", [shared, `${more} ${shared}`]);
    check("one that is given up is no longer waited for", (await named()) === `${more} ${shared}`, await named());

    // The tasks -------------------------------------------------------------------------------
    const newTask = async (more = {}) =>
      (
        await as(userA, "insert into public.farm_tasks(farm_id,title,kind,due_on,repeat_days) values ($1,'Fence','general','2026-12-15',$2) returning id", [
          farmId,
          more.every ?? 7,
        ])
      )[0].id;
    const finishes = (user, id, note, at = "2026-12-15T08:00:00Z") =>
      as(user, "update public.farm_tasks set completed_at=$2, note_id=$3 where id=$1 returning *", [id, at, note]);
    const says = (user, id, word, completed = undefined) =>
      as(user, `update public.farm_tasks set my_word=$2 ${completed === undefined ? "" : ", completed_at=null"} where id=$1 returning *`, [id, word]);
    const task = async (id) =>
      (await old.query("select completed_by, note_id, also_noted, completed_at is not null as stands, my_word from public.farm_tasks where id=$1", [id]))
        .rows[0];
    const isTask = (row, stands, by, note, also) =>
      row.stands === stands && row.completed_by === by && row.note_id === note && row.also_noted === also && row.my_word === null;
    const nextOf = async (id) =>
      (await old.query("select 1 from public.farm_tasks where id=private.following_id($1) and deleted_at is null and completed_at is null", [id])).rows
        .length === 1;
    const fence = await newTask();
    await finishes(userA, fence, noteA);
    await says(userB, fence, `also ${noteB}`);
    check(
      "a task that is done remembers who else did it",
      isTask(await task(fence), true, userA, noteA, `${userB}/${noteB}`),
      JSON.stringify(await task(fence)),
    );
    await says(userB, fence, `back ${noteB}`, null);
    check("the other one takes theirs back: it is done, with the next one", isTask(await task(fence), true, userA, noteA, null) && (await nextOf(fence)));
    await says(userB, fence, `also ${noteB}`);
    await says(userA, fence, `back ${noteA}`, null);
    check(
      "the first one takes theirs back: it is the other one's",
      isTask(await task(fence), true, userB, noteB, null) && (await nextOf(fence)),
      JSON.stringify(await task(fence)),
    );
    await says(userB, fence, `back ${noteB}`, null);
    check("with the last note it is to do again, without the next one", isTask(await task(fence), false, null, null, null) && !(await nextOf(fence)));
    await says(userB, fence, `also ${noteB}`);
    check("a word on a task that is to do does not end it", (await task(fence)).stands === false);
    await finishes(userA, fence, noteA);
    await says(userB, fence, `also ${noteB}`);
    await says(userB, fence, "all", null);
    check("somebody who saw both puts it among those to do", (await task(fence)).stands === false);
    await finishes(userA, fence, noteA);
    await as(userB, "update public.farm_tasks set completed_at=null where id=$1", [fence]);
    check("so does somebody who did not do it, also with an app of before", (await task(fence)).stands === false);
    const [renamed] = await as(
      userB,
      "update public.farm_tasks set title='North fence', completed_by=$2, note_id=$3, also_noted='x/y' where id=$1 returning *",
      [fence, userB, noteC],
    );
    check("nobody signs a task that is not done", renamed.completed_by === null && renamed.note_id === null && renamed.also_noted === null);

    // One word has several notes when a person takes back more than one before the farm has heard of the first.
    const gate = await newTask();
    await finishes(userA, gate, noteA);
    for (const note of [noteB, noteC]) await says(userB, gate, `also ${note}`);
    await says(userB, gate, `back ${noteC} ${noteB}`);
    check(
      "of two notes in one word on a task the first one goes",
      isTask(await task(gate), true, userA, noteA, `${userB}/${noteB}`),
      JSON.stringify(await task(gate)),
    );
    await says(userB, gate, `back ${noteB}`);
    check("and the other one when the phone asks for it after that, and the task stays done", isTask(await task(gate), true, userA, noteA, null));

    // A list for several animals is done with the last of them, whatever is asked.
    const list2 = await newTask({ every: null });
    const [{ id: ewe }] = await as(userA, "insert into public.sheep(farm_id,tag_number,sex) values ($1,'1','female') returning id", [farmId]);
    const [{ id: line }] = await as(userA, "insert into public.farm_task_animals(task_id,sheep_id,farm_id) values ($1,$2,$3) returning id", [
      list2,
      ewe,
      farmId,
    ]);
    expectOk(
      "a task that nobody has begun can become a washing",
      await ask(userA, "update public.farm_tasks set deleted_at=now(), my_word='unbegun' where id=$1", [await newTask()]),
    );
    await as(userB, "update public.farm_task_animals set done_at=now() where id=$1", [line]);
    check("the list is done with its animal", (await task(list2)).stands === true);
    await says(userB, list2, `back ${noteB}`, null);
    check("nobody's word ends it while the animal is ticked", (await task(list2)).stands === true);
    expectError(
      "and one that was begun does not become a washing: what was done would be lost",
      await ask(userA, "update public.farm_tasks set deleted_at=now(), my_word='unbegun' where id=$1", [list2]),
      "the task was begun",
    );
    check("it is there as it was", (await old.query("select deleted_at from public.farm_tasks where id=$1", [list2])).rows[0].deleted_at === null);
    expectOk("removed by somebody who looked at it, it goes", await ask(userA, "update public.farm_tasks set deleted_at=now() where id=$1", [list2]));

    // A list that became a washing, and an animal that was ticked on it without knowing.
    await as(userB, "insert into public.notification_preferences(farm_id,user_id,time_zone) values ($1,$2,'Pacific/Auckland')", [farmId, userB]);
    const becomes = async ({ task: id, farm = farmId, by = userA, kind = "washing" }) =>
      (
        await as(
          by,
          `insert into public.upkeep_items(farm_id,kind,name,species,flock_group,every_days,from_task_id)
           values ($1,$2,'Wash two',$3,$4,14,$5) returning id`,
          [farm, kind, kind === "washing" ? "sheep" : null, kind === "washing" ? "picked" : null, id],
        )
      )[0].id;
    const listOf = async () => {
      const id = await newTask({ every: null });
      const row = await as(userA, "insert into public.farm_task_animals(task_id,sheep_id,farm_id) values ($1,$2,$3) returning id", [id, ewe, farmId]);
      return { id, row: row[0].id };
    };
    const ticks = (user, row, at) => as(user, "update public.farm_task_animals set done_at=$2 where id=$1 returning done_by", [row, at]);
    const washesOf = async (item) =>
      (
        await old.query(
          "select sheep_id, washed_on::text as day, done_by, deleted_at is null as stands from public.sheep_washes where item_id=$1 order by created_at",
          [item],
        )
      ).rows;
    const isWash = (rows, day, by, stands = true) =>
      rows.length === 1 && rows[0].sheep_id === ewe && rows[0].day === day && rows[0].done_by === by && rows[0].stands === stands;
    const gone = (id) => as(userA, "update public.farm_tasks set deleted_at=now(), my_word='unbegun' where id=$1", [id]);

    const late = await listOf();
    await gone(late.id);
    const washing = await becomes({ task: late.id });
    check("a list that becomes a washing brings no wash with it", (await washesOf(washing)).length === 0);
    // Noon in the server's time is the next day already where the worker is.
    await ticks(userB, late.row, "2026-12-15T12:00:00Z");
    check(
      "a tick that comes after it is a wash, by whoever ticked and on their day",
      isWash(await washesOf(washing), "2026-12-16", userB),
      JSON.stringify(await washesOf(washing)),
    );
    await ticks(userB, late.row, null);
    check("taken back, it is none", isWash(await washesOf(washing), "2026-12-16", userB, false));
    await ticks(userA, late.row, "2026-12-15T12:00:00Z");
    check("and ticked by somebody else it is theirs", isWash(await washesOf(washing), "2026-12-15", userA), JSON.stringify(await washesOf(washing)));
    const early = await listOf();
    await gone(early.id);
    await ticks(userB, early.row, "2026-12-15T08:00:00Z");
    const after = await becomes({ task: early.id });
    check(
      "a tick that comes before the washing does is there with it",
      isWash(await washesOf(after), "2026-12-15", userB),
      JSON.stringify(await washesOf(after)),
    );

    const kept = await listOf();
    await ticks(userB, kept.row, "2026-12-15T08:00:00Z");
    check(
      "as long as the list is there its ticks are its own",
      (await old.query("select 1 from public.sheep_washes where id=private.following_id($1)", [kept.row])).rows.length === 0,
    );
    const removed = await listOf();
    await as(userA, "update public.farm_tasks set deleted_at=now() where id=$1", [removed.id]);
    await ticks(userB, removed.row, "2026-12-15T08:00:00Z");
    check(
      "a list that was only removed washes nobody",
      (await old.query("select 1 from public.sheep_washes where washed_on='2026-12-15' and done_by=$1", [userB])).rows.length === 1,
    );
    const place = await becomes({ task: removed.id, kind: "cleaning" });
    check("nor does one that became the cleaning of a place", (await washesOf(place)).length === 0);
    // A wash that somebody removes stays away, whatever else is ticked on that list.
    const pair = await listOf();
    const [{ id: lamb }] = await as(userA, "insert into public.sheep(farm_id,tag_number,sex) values ($1,'L-2','female') returning id", [farmId]);
    const [{ id: lambsLine }] = await as(userA, "insert into public.farm_task_animals(task_id,sheep_id,farm_id) values ($1,$2,$3) returning id", [
      pair.id,
      lamb,
      farmId,
    ]);
    await gone(pair.id);
    const ofBoth = await becomes({ task: pair.id });
    await ticks(userB, pair.row, "2026-12-14T08:00:00Z");
    await as(userA, "update public.sheep_washes set deleted_at=now() where item_id=$1 and sheep_id=$2 returning id", [ofBoth, ewe]);
    await ticks(userB, lambsLine, "2026-12-14T09:00:00Z");
    await as(userA, "update public.upkeep_items set deleted_at=now() where id=$1", [ofBoth]);
    await becomes({ task: pair.id });
    check(
      "a wash that somebody removed is not there again with the next tick, nor with another washing",
      (await washesOf(ofBoth)).map(({ sheep_id: sheep, stands }) => `${sheep === ewe ? "ewe" : "lamb"} ${stands}`).join() === "ewe false,lamb true",
      JSON.stringify(await washesOf(ofBoth)),
    );
    // Two people made one list regular, neither knowing of the other: there is one washing, and the sheep was washed once.
    for (const [when, isLate] of [
      ["before them", false],
      ["after them", true],
    ]) {
      const list = await listOf();
      const tick = () => ask(userB, "update public.farm_task_animals set done_at='2026-12-15T08:00:00Z' where id=$1 returning done_by", [list.row]);
      await gone(list.id);
      if (!isLate) expectOk(`a tick on a list that is gone, ${when}`, await tick());
      const first = await becomes({ task: list.id });
      expectError(
        `a second washing of one list is not taken, ${when}`,
        await ask(
          userB,
          `insert into public.upkeep_items(farm_id,kind,name,species,flock_group,every_days,from_task_id)
           values ($1,'washing','Wash two','sheep','picked',7,$2) returning id`,
          [farmId, list.id],
        ),
        "the task was made regular already",
      );
      if (isLate) expectOk(`a tick on a list that became a washing, ${when}`, await tick());
      const all = (await old.query("select item_id from public.sheep_washes where id=private.following_id($1)", [list.row])).rows;
      check(
        `what was ticked ${when} counts for that washing, once`,
        isWash(await washesOf(first), "2026-12-15", userB) && all.length === 1 && all[0].item_id === first,
        JSON.stringify([await washesOf(first), all]),
      );
    }
    const [{ id: elsewhere }] = await as(userC, "select id from public.farms");
    const foreign = await becomes({ task: early.id, farm: elsewhere, by: userC });
    check("nobody has the ticks of another farm by naming its list", (await washesOf(foreign)).length === 0);
    const [signed] = await as(userB, "insert into public.sheep_washes(farm_id,sheep_id,item_id,done_by) values ($1,$2,$3,$4) returning done_by", [
      farmId,
      ewe,
      washing,
      userA,
    ]);
    check("nobody signs a wash for somebody else", signed.done_by === userB);
    const [renoted] = await as(userA, "update public.sheep_washes set done_by=$2, notes='Twice' where done_by=$2 and item_id=$1 returning done_by", [
      washing,
      userB,
    ]);
    check("nor by correcting it", renoted.done_by === userB);
  }
  await old.close();
}
// A project on 0033 with an animal whose birth contradicts what is noted of it. From 0034 on
// one is held against the other, for what is new or changes.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0034_"));
  const old = await createDatabase(step < 0 ? migrationFiles : migrationFiles.slice(0, step), projectDefaults.current);
  const ask = (user, sql, values = []) => asUser(old, user, async () => (await old.query(sql, values)).rows);
  const as = async (user, sql, values = []) => {
    const outcome = await ask(user, sql, values);
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result;
  };
  const [{ id: farmId }] = await as(userA, "insert into public.farms(name) values ('North') returning id");
  const [{ code }] = await as(userA, "insert into public.farm_invites(farm_id,member_name) values ($1,'Moussa') returning code", [farmId]);
  await as(userB, "select public.accept_farm_invite($1)", [code]);
  await as(userC, "insert into public.farms(name) values ('Elsewhere')");
  let tags = 0;
  const animal = async (values = {}) => {
    const row = { farm_id: farmId, tag_number: `T${(tags += 1)}`, sex: "female", ...values };
    const columns = Object.keys(row);
    const sql = `insert into public.sheep(${columns.join(",")}) values (${columns.map((_, index) => `$${index + 1}`).join(",")}) returning id`;
    return (await as(userA, sql, Object.values(row)))[0].id;
  };
  const [early, born] = ["2026-01-02", "2026-02-10"];
  const task = (await as(userA, "insert into public.farm_tasks(farm_id,title,kind,due_on) values ($1,'Hooves','general',$2) returning id", [farmId, early]))[0]
    .id;
  // What can be noted of an animal on a day: how it is entered, and how its day is corrected.
  const kinds = {
    "a weight": [
      "insert into public.sheep_weight_records(farm_id,sheep_id,measured_on,weight_kg) values ($1,$2,$3,21.5) returning id",
      "update public.sheep_weight_records set measured_on=$2 where id=$1",
    ],
    "a care": [
      "insert into public.sheep_health_records(farm_id,sheep_id,recorded_on,kind,title) values ($1,$2,$3,'vet_visit','Checkup') returning id",
      "update public.sheep_health_records set recorded_on=$2 where id=$1",
    ],
    "a mating of the ewe": [
      "insert into public.sheep_matings(farm_id,ewe_id,mated_on,expected_lambing_on) values ($1,$2,$3,'2026-12-01') returning id",
      "update public.sheep_matings set mated_on=$2 where id=$1",
    ],
    "a wash": [
      "insert into public.sheep_washes(farm_id,sheep_id,washed_on) values ($1,$2,$3) returning id",
      "update public.sheep_washes set washed_on=$2 where id=$1",
    ],
  };
  const tables = { "a weight": "sheep_weight_records", "a care": "sheep_health_records", "a mating of the ewe": "sheep_matings", "a wash": "sheep_washes" };
  const contradicted = await animal({ birth_date: born, name: "Awa" });
  const notes = {};
  for (const [name, [enter]] of Object.entries(kinds)) notes[name] = (await as(userB, enter, [farmId, contradicted, early]))[0].id;
  const everything = async () => {
    const rows = [];
    for (const table of ["sheep", "sheep_weight_records", "sheep_health_records", "sheep_matings", "sheep_washes", "farm_task_animals"]) {
      // What a later one adds.
      rows.push((await old.query(`select (to_jsonb(t) - 'mated_on_estimated')::text as row from public.${table} t order by 1`)).rows);
    }
    return JSON.stringify(rows);
  };
  const before = await everything();

  check("the upgrade to 0034 is there", step >= 0);
  if (step >= 0) {
    for (const file of migrationFiles.slice(step)) await applyMigration(old, file);
    check("a farm with a contradiction is upgraded, and nothing of it is touched", (await everything()) === before);
    const review = readFileSync(path.join(migrationsFolder, "..", "tests", "contradictions-preflight.sql"), "utf8");
    const contradictions = async () => (await old.query(review)).rows.map(({ issue, record_id: id }) => `${issue} ${id}`).sort();
    const named = Object.values(notes).map((id) => `before_birth ${id}`);
    check(
      "the review names each thing that is from before the birth",
      (await contradictions()).join() === named.sort().join(),
      (await contradictions()).join(),
    );

    const correct = (id, set, value, user = userA) => ask(user, `update public.sheep set ${set}=$2 where id=$1 returning id`, [id, value]);
    const birthOf = async (id) => (await old.query("select birth_date::text as day from public.sheep where id=$1", [id])).rows[0].day;
    const [unborn, against, parents] = [
      "the animal was not born yet",
      "the animal has records from before its birth",
      "an animal is not born before its parents",
    ];
    expectOk("the rest of that animal can be corrected", await correct(contradicted, "name", "Fama"));
    expectError("a birth that contradicts less still does", await correct(contradicted, "birth_date", "2026-01-20"), against);
    for (const [name, [, move]] of Object.entries(kinds)) {
      expectOk(
        `${name} that contradicts it can be corrected in what is not its day`,
        await ask(userB, `update public.${tables[name]} set notes='Seen' where id=$1`, [notes[name]]),
      );
      expectError(`${name} is not moved to another day before the birth`, await ask(userB, move, [notes[name], "2026-01-03"]), unborn);
    }
    expectOk("the birth can be put right", await correct(contradicted, "birth_date", early));
    check("and then nothing is left to review", (await contradictions()).length === 0);
    for (const [name, [, move]] of Object.entries(kinds)) {
      expectOk(`${name} can be moved to the day of the birth`, await ask(userB, move, [notes[name], early]));
    }

    for (const [name, [enter]] of Object.entries(kinds)) {
      const unknown = await animal();
      const [{ id }] = await as(userB, enter, [farmId, unknown, early]);
      expectError(`a birth after ${name} is refused`, await correct(unknown, "birth_date", born), against);
      check("and the animal is as it was", (await birthOf(unknown)) === null);
      expectOk("on the very day it is taken", await correct(unknown, "birth_date", early));
      await as(userA, `update public.${tables[name]} set deleted_at=now() where id=$1`, [id]);
      expectOk(`${name} that was removed stands in nobody's way`, await correct(unknown, "birth_date", born));
      expectError(
        `${name} is not brought back against the birth`,
        await ask(userA, `update public.${tables[name]} set deleted_at=null where id=$1`, [id]),
        unborn,
      );
      expectError(`${name} from before a birth is refused`, await ask(userB, enter, [farmId, unknown, early]), unborn);
      expectOk("from its day on it is taken", await ask(userB, enter, [farmId, unknown, born]));
      expectOk("nobody has to know the birth", await correct(unknown, "birth_date", null));
      expectOk("and then any day is taken", await ask(userB, enter, [farmId, unknown, "2026-01-05"]));
    }

    // A mating is one of two animals, a lamb is held against both its parents.
    const ram = await animal({ sex: "male", birth_date: born });
    const ewe = await animal({ birth_date: "2024-01-01" });
    const mate = "insert into public.sheep_matings(farm_id,ewe_id,ram_id,mated_on,expected_lambing_on) values ($1,$2,$3,$4,'2026-12-01') returning id";
    expectError("a mating with a ram that was born later is refused", await ask(userB, mate, [farmId, ewe, ram, early]), unborn);
    const [{ id: mating }] = await as(userB, mate, [farmId, ewe, ram, born]);
    expectError("the birth of the ram is held against it", await correct(ram, "birth_date", "2026-02-11"), against);
    expectOk(
      "a mating that lambs says nothing new of its day",
      await ask(userB, "update public.sheep_matings set status='lambed', lambed_on='2026-07-10' where id=$1", [mating]),
    );
    const lamb = "insert into public.sheep(farm_id,tag_number,sex,birth_date,sire_id,dam_id) values ($1,$2,'female',$3,$4,$5) returning id";
    expectError("no lamb is older than its sire", await ask(userB, lamb, [farmId, "L0", "2026-02-09", ram, ewe]), parents);
    const [{ id: child }] = await as(userB, lamb, [farmId, "L1", "2026-07-10", ram, ewe]);
    expectError("nor becomes it", await correct(child, "birth_date", "2026-02-09", userB), parents);
    expectError("a parent is not born after its lamb", await correct(ewe, "birth_date", "2026-07-11"), against);
    const young = await animal({ birth_date: "2026-07-11" });
    expectError("nor is one given to it that was", await correct(child, "dam_id", young), parents);
    expectOk("a parent whose birth nobody knows is taken", await correct(child, "dam_id", await animal()));
    expectError("a purchase is not before the birth either", await correct(ewe, "purchase_date", "2023-12-31"), against);
    expectError(
      "nor in an animal that is entered with it",
      await ask(userA, "insert into public.sheep(farm_id,tag_number,sex,birth_date,purchase_date) values ($1,'P1','female',$2,$3)", [farmId, born, early]),
      against,
    );
    expectOk("on the day of the birth it is taken", await correct(ewe, "purchase_date", "2024-01-01"));
    expectError(
      "a sale before the birth is refused as ever",
      await ask(userA, "update public.sheep set status='sold', sale_date='2023-01-01' where id=$1", [ewe]),
      "sheep_exit",
    );

    // A tick is a moment: with a day to spare it is before the birth wherever the person was.
    const ticked = await animal({ birth_date: born });
    const [{ id: line }] = await as(userA, "insert into public.farm_task_animals(task_id,sheep_id,farm_id) values ($1,$2,$3) returning id", [
      task,
      ticked,
      farmId,
    ]);
    const tick = (at) => ask(userB, "update public.farm_task_animals set done_at=$2 where id=$1 returning id", [line, at]);
    expectError("a tick from before the birth is refused", await tick("2026-02-08T23:59:00Z"), unborn);
    expectOk("the evening before can be the day itself somewhere else", await tick("2026-02-09T20:00:00Z"));
    expectError("and the birth is not moved past it", await correct(ticked, "birth_date", "2026-02-11"), against);
    await as(userA, "update public.farm_tasks set deleted_at=now() where id=$1", [task]);
    expectOk("the ticks of a list that is gone stand in nobody's way", await correct(ticked, "birth_date", "2026-02-11"));

    // Only the farm hears of a birth.
    const probe = await ask(userC, kinds["a weight"][0], [farmId, ram, early]);
    expectError("a stranger is told nothing of the birth", probe, "row-level security");
    check("nor that there is one", !probe.error.includes("born"));
  }
  await old.close();
}
// A project on 0034 on which a summary waits for the end of somebody's quiet hours. From 0035
// on it is looked at once more before it goes, also when it was written down before that.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0035_"));
  const old = await createDatabase(step < 0 ? migrationFiles : migrationFiles.slice(0, step), projectDefaults.current);
  const as = async (user, sql, values = []) => {
    const outcome = await asUser(old, user, async () => (await old.query(sql, values)).rows);
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result;
  };
  const claims = async (moment) =>
    (await asRole(old, "service_role", null, async () => (await old.query("select * from public.claim_notification_deliveries(500, $1)", [moment])).rows))
      .result;
  const [{ id: farmId }] = await as(userA, "insert into public.farms(name) values ('North') returning id");
  await as(
    userA,
    "insert into public.push_tokens(user_id,farm_id,device_id,token,platform,language,app_level) values ($1,$2,'phone','token-a','android','en',2)",
    [userA, farmId],
  );
  await as(
    userA,
    `insert into public.notification_preferences(farm_id,user_id,morning_at,quiet_from,quiet_until,time_zone,money,money_details)
     values ($1,$2,'07:00','21:00','08:00','UTC',true,true)`,
    [farmId, userA],
  );
  const [{ id: shelter }] = await as(
    userA,
    "insert into public.upkeep_items(farm_id,kind,name,every_days,first_due_on) values ($1,'cleaning','Shelter A',14,'2026-12-15') returning id",
    [farmId],
  );
  const [{ id: ram }] = await as(userA, "insert into public.sheep(farm_id,tag_number,sex) values ($1,'R1','male') returning id", [farmId]);
  await as(userA, "update public.sheep set status='sold', sale_date='2026-12-01' where id=$1", [ram]);
  const [{ sale_id: sale }] = await as(userA, "select sale_id from public.sheep where id=$1", [ram]);
  const terms = { id: crypto.randomUUID(), sale, received: 20000, buyer: "Ousmane", due: "2026-12-15" };
  await as(userA, "insert into public.sheep_prices(sheep_id,farm_id,sale_price,sale_id,sale_terms) values ($1,$2,65000,$3,$4)", [
    ram,
    farmId,
    sale,
    JSON.stringify(terms),
  ]);
  await old.query("update private.notification_people set looked_at='2026-12-14T08:00:00Z', next_at='2026-12-14T08:00:00Z', slot=null");
  for (const moment of ["2026-12-14T08:01:00Z", "2026-12-15T07:00:00Z"])
    await old.query("select private.notifications_tick($1::timestamptz, '1 hour')", [moment]);
  await as(userA, "insert into public.upkeep_records(farm_id,item_id,kind,done_on) values ($1,$2,'done','2026-12-15')", [farmId, shelter]);
  const everything = async () => {
    const rows = [];
    // What a later migration adds to a row is empty for all that was there.
    const added = "'{morning_owed,evening_owed,animals,asked_by}'::text[]";
    for (const table of ["public.notifications", "public.notification_preferences", "private.notification_deliveries", "private.notification_people"]) {
      rows.push((await old.query(`select (to_jsonb(t) - ${added})::text as row from ${table} t order by 1`)).rows);
    }
    rows.push((await old.query("select (to_jsonb(t) - 'urgent')::text as row from private.farm_changes t order by 1")).rows);
    return JSON.stringify(rows);
  };
  const before = await everything();
  check(
    "a summary of two things waits",
    JSON.parse((await old.query("select details from public.notifications where kind='summary'")).rows[0].details).count === 2,
  );

  check("the upgrade to 0035 is there", step >= 0);
  if (step >= 0) {
    for (const file of migrationFiles.slice(step)) await applyMigration(old, file);
    check("the upgrade from 0034 touches nothing that waits or was told", (await everything()) === before);
    const filled = "select 1 from public.notifications where num_nonnulls(animals, asked_by) > 0";
    check("and makes up nothing about what was told", (await old.query(filled)).rows.length === 0);
    check("before its hour nothing goes", (await claims("2026-12-15T07:30:00Z")).length === 0);
    const [job, ...others] = await claims("2026-12-15T08:00:00Z");
    const said = JSON.parse(job?.details ?? "{}");
    check(
      "one that was written down before says what is left of it",
      others.length === 0 && said.count === 1 && said.lines[0].kind === "payment",
      job?.details,
    );
    check("with what is owed, for the owner who asked for it", said.lines[0].owed === 45000);
    check("which is written down nowhere", !JSON.stringify((await old.query("select details from public.notifications")).rows).includes("45000"));
    check(
      "the function on the edge is handed the columns of before",
      JSON.stringify(Object.keys(job).sort()) ===
        JSON.stringify(
          [
            ...["app_level", "day", "delivery", "details", "expires_at", "farm", "farm_name", "item_key", "kind", "language", "money_details", "notification"],
            ...["owed", "person", "platform", "priority", "sound", "stage", "today", "token", "vibration"],
          ].sort(),
        ),
    );
  }
  await old.close();
}
// A project on 0035 on which summaries wait for people who have put them to another hour, or
// turned them off, before the upgrade. From 0036 on what goes is what they want by then.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0036_"));
  const old = await createDatabase(step < 0 ? migrationFiles : migrationFiles.slice(0, step), projectDefaults.current);
  const as = async (user, sql, values = []) => {
    const outcome = await asUser(old, user, async () => (await old.query(sql, values)).rows);
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result;
  };
  const tick = (moment) => old.query("select private.notifications_tick($1::timestamptz, '1 hour')", [moment]);
  // Whose phone is handed something at that moment. Expo takes it.
  const claims = async (moment) => {
    const asSender = async (sql, values) => (await asRole(old, "service_role", null, async () => (await old.query(sql, values)).rows)).result;
    const jobs = await asSender("select * from public.claim_notification_deliveries(500, $1)", [moment]);
    const answers = jobs.map((job) => ({ delivery: job.delivery, ticket: `ticket-${job.delivery}` }));
    await asSender("select public.settle_notification_deliveries($1::jsonb, $2)", [JSON.stringify(answers), moment]);
    return jobs.map((job) => `${job.farm_name} ${job.item_key.split(":").slice(3, 5).join(":")}`);
  };
  const farms = {};
  for (const name of ["As it was", "Later", "Off"]) {
    const [{ id }] = await as(userA, "insert into public.farms(name) values ($1) returning id", [name]);
    farms[name] = id;
    await as(userA, "insert into public.push_tokens(user_id,farm_id,device_id,token,platform,language,app_level) values ($1,$2,'phone',$3,'android','en',2)", [
      userA,
      id,
      `token-${name}`,
    ]);
    await as(
      userA,
      "insert into public.notification_preferences(farm_id,user_id,morning_at,quiet_from,quiet_until,time_zone) values ($1,$2,'07:00','21:00','08:00','UTC')",
      [id, userA],
    );
    await as(userA, "insert into public.farm_tasks(farm_id,title,kind,due_on) values ($1,'Shear','general','2026-12-15')", [id]);
  }
  await old.query("update private.notification_people set looked_at='2026-12-14T08:00:00Z', next_at='2026-12-14T08:00:00Z', slot=null");
  for (const moment of ["2026-12-14T08:01:00Z", "2026-12-15T07:00:00Z"]) await tick(moment);
  await as(userA, "update public.notification_preferences set morning_at='09:00' where farm_id=$1", [farms.Later]);
  await as(userA, "update public.notification_preferences set morning=false where farm_id=$1", [farms.Off]);
  // The choice was heard by the run of before, which left what waits as it was.
  await old.query("update private.notification_people set next_at='-infinity' where slot is null");
  await tick("2026-12-15T07:05:00Z");
  const waiting = async () => (await old.query("select 1 from private.notification_deliveries where status='queued'")).rows.length;
  check("three summaries wait before the upgrade, two of them for an hour that is no more", (await waiting()) === 3);
  const rowsOf = async () =>
    JSON.stringify(
      (
        await old.query(
          `select (to_jsonb(n) - '{animals,asked_by}'::text[])::text as row from public.notifications n union all select to_jsonb(d)::text from private.notification_deliveries d
           union all select (to_jsonb(p) - '{morning_owed,evening_owed}'::text[])::text from private.notification_people p order by 1`,
        )
      ).rows,
    );
  const before = await rowsOf();

  check("the upgrade to 0036 is there", step >= 0);
  if (step >= 0) {
    for (const file of migrationFiles.slice(step)) await applyMigration(old, file);
    check("the upgrade from 0035 touches nothing that waits or was told", (await rowsOf()) === before);
    const filled = "select 1 from public.notifications where num_nonnulls(animals, asked_by) > 0";
    check("nor makes up anything about it", (await old.query(filled)).rows.length === 0);
    await tick("2026-12-15T08:00:00Z");
    const eight = await claims("2026-12-15T08:00:00Z");
    check("only what is still wanted at that hour goes", JSON.stringify(eight) === '["As it was 07:00"]', JSON.stringify(eight));
    check("and the others are out of the queue", (await waiting()) === 0);
    await tick("2026-12-15T09:00:00Z");
    const nine = await claims("2026-12-15T09:00:00Z");
    check("the one that was put off comes at its hour", JSON.stringify(nine) === '["Later 09:00"]', JSON.stringify(nine));
    check("nothing failed on the way", (await old.query("select * from private.notification_failures")).rows.length === 0);

    // The moment of a summary, by the clock of its person.
    for (const [on, hour, zone, moment] of [
      ["2026-12-15", "07:00", "UTC", "2026-12-15T07:00:00.000Z"],
      ["2026-12-15", "07:00", "Europe/Paris", "2026-12-15T06:00:00.000Z"],
      ["2026-07-15", "07:00", "Europe/Paris", "2026-07-15T05:00:00.000Z"],
      ["2026-12-15", null, "Europe/Paris", "2026-12-15T07:00:00.000Z"],
      ["2026-12-15", null, "Pacific/Auckland", "2026-12-15T07:00:00.000Z"],
      // 07:00 by the universal clock is still the evening before in Honolulu, and midnight in Los Angeles in the summer.
      ["2026-12-15", null, "Pacific/Honolulu", "2026-12-16T07:00:00.000Z"],
      ["2026-07-15", null, "America/Los_Angeles", "2026-07-15T07:00:00.000Z"],
      ["2026-12-15", null, "America/Los_Angeles", "2026-12-16T07:00:00.000Z"],
    ]) {
      const { rows } = await old.query("select private.summary_moment($1::date, $2, $3) as moment", [on, hour, zone]);
      check(`the summary of ${on} at ${hour ?? "the usual hour"} in ${zone}`, rows[0].moment?.toISOString() === moment, String(rows[0].moment));
    }
    // It is the moment for which the scheduler plans it (private.next_summary).
    await as(userA, "update public.notification_preferences set morning_at=null, evening_at='20:30', time_zone='Pacific/Honolulu' where farm_id=$1", [
      farms["As it was"],
    ]);
    const { rows: planned } = await old.query(
      `select n.moment = private.summary_moment(n.on_day, case n.slot when 'evening' then '20:30' end, 'Pacific/Honolulu') as same
       from generate_series('2026-10-20T00:00:00Z'::timestamptz, '2026-11-10T00:00:00Z', '5 hours') a cross join lateral private.next_summary($1, $2, a) n`,
      [farms["As it was"], userA],
    );
    check("is the one that the scheduler plans", planned.length > 90 && planned.every(({ same }) => same));
  }
  await old.close();
}
// A project on 0036 with a list that two people made regular, each without knowing of the
// other, and with washings that only look alike. From 0037 on one entry takes the place of a
// task, and what is there stays for its people to settle.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0037_"));
  const old = await createDatabase(step < 0 ? migrationFiles : migrationFiles.slice(0, step), projectDefaults.current);
  const ask = (user, sql, values = []) => asUser(old, user, async () => (await old.query(sql, values)).rows);
  const as = async (user, sql, values = []) => {
    const outcome = await ask(user, sql, values);
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result;
  };
  const [{ id: farmId }] = await as(userA, "insert into public.farms(name) values ('North') returning id");
  const [{ code }] = await as(userA, "insert into public.farm_invites(farm_id,member_name) values ($1,'Moussa') returning code", [farmId]);
  await as(userB, "select public.accept_farm_invite($1)", [code]);
  await as(userC, "insert into public.farms(name) values ('Elsewhere')");
  const animals = [];
  for (const tag of ["E-1", "E-2", "E-3"]) {
    animals.push((await as(userA, "insert into public.sheep(farm_id,tag_number,sex) values ($1,$2,'female') returning id", [farmId, tag]))[0].id);
  }
  const newTask = async (user = userA) =>
    (await as(user, "insert into public.farm_tasks(farm_id,title,kind,due_on) values ($1,'Wash two','cleaning','2026-12-15') returning id", [farmId]))[0].id;
  const gone = (id) => as(userA, "update public.farm_tasks set deleted_at=now(), my_word='unbegun' where id=$1", [id]);
  const insertion = `insert into public.upkeep_items(id,farm_id,kind,name,species,flock_group,every_days,from_task_id)
    values ($1,$2,'washing',$3,'sheep','picked',$4,$5) on conflict (id) do nothing returning id`;
  const washing = async (user, { task = null, name = "Wash two", every = 30, sheep = animals.slice(0, 2), id = crypto.randomUUID() } = {}) => {
    await as(user, insertion, [id, farmId, name, every, task]);
    for (const animal of sheep) await as(user, "insert into public.upkeep_item_animals(farm_id,item_id,sheep_id) values ($1,$2,$3)", [farmId, id, animal]);
    return id;
  };
  const place = async (name, every, species = null) =>
    (
      await as(userA, "insert into public.upkeep_items(farm_id,kind,name,species,every_days) values ($1,'cleaning',$2,$3,$4) returning id", [
        farmId,
        name,
        species,
        every,
      ])
    )[0].id;

  // One list, two washings of it, and a sheep that was washed for the second.
  const list = await newTask();
  await gone(list);
  const twins = [await washing(userA, { task: list }), await washing(userB, { task: list, every: 14 })];
  await as(userB, "insert into public.sheep_washes(farm_id,sheep_id,item_id) values ($1,$2,$3)", [farmId, animals[0], twins[1]]);
  // An app of before says nothing of a list: the same sheep after the same days look alike.
  const alike = [
    await washing(userA, { sheep: [animals[2], animals[1]] }),
    await washing(userB, { sheep: [animals[1], animals[2]], name: "Before the feast" }),
  ];
  const barns = [await place("The barn", 7), await place(" the Barn", 7)];
  // The same name alone makes nothing the same, nor do the same days.
  await washing(userA, { sheep: [animals[2]] });
  await place("The barn", 14);
  await place("The barn", 7, "sheep");
  const past = await washing(userA, { sheep: [animals[1], animals[2]] });
  await as(userA, "update public.upkeep_items set stopped_on='2026-12-01' where id=$1", [past]);

  const review = readFileSync(path.join(migrationsFolder, "..", "tests", "contradictions-preflight.sql"), "utf8");
  const everything = async () => {
    const rows = [];
    for (const table of ["upkeep_items", "upkeep_item_animals", "sheep_washes", "farm_tasks"]) {
      rows.push((await old.query(`select (to_jsonb(t) - $1::text[])::text as row from public.${table} t order by 1`, [addedSince0041])).rows);
    }
    return JSON.stringify(rows);
  };
  const before = await everything();
  const found = async () =>
    (await old.query(review)).rows
      .filter(({ issue }) => issue.endsWith("regular_twice"))
      .map((row) => `${row.issue} ${row.record_id}`)
      .sort();
  const expected = [...twins.map((id) => `regular_twice ${id}`), ...[...alike, ...barns].map((id) => `possible_regular_twice ${id}`)].sort();
  check("the review lists what was made regular twice, apart from what only looks like it", JSON.stringify(await found()) === JSON.stringify(expected));

  check("the upgrade to 0037 is there", step >= 0);
  if (step >= 0) {
    for (const file of migrationFiles.slice(step)) await applyMigration(old, file);
    check("the upgrade from 0036 touches no washing, no sheep and no wash of what is there twice", (await everything()) === before);
    check("and the review still lists it", JSON.stringify(await found()) === JSON.stringify(expected));
    expectOk("each of the two can be corrected", await ask(userB, "update public.upkeep_items set every_days=21 where id=$1", [twins[1]]));
    const whole = "update public.upkeep_items set every_days=21, from_task_id=$2, deleted_at=null where id=$1";
    expectOk("also by somebody who writes all of it", await ask(userA, whole, [twins[0], list]));
    expectOk("and stopped", await ask(userB, "update public.upkeep_items set stopped_on='2026-12-20' where id=$1", [twins[1]]));
    expectError(
      "a third one is not taken",
      await ask(userB, insertion, [crypto.randomUUID(), farmId, "Wash two", 30, list]),
      "the task was made regular already",
    );
    expectOk("and one of them removed", await ask(userA, "update public.upkeep_items set deleted_at=now() where id=$1", [twins[0]]));
    check("its sheep were washed all the same", (await old.query("select 1 from public.sheep_washes where deleted_at is null")).rows.length === 1);
    const back = "update public.upkeep_items set deleted_at=null where id=$1 returning id";
    expectError("it does not come back beside the other one", await ask(userA, back, [twins[0]]), "the task was made regular already");
    await as(userA, "update public.upkeep_items set deleted_at=now() where id=$1", [twins[1]]);
    expectOk("alone it does", await ask(userA, back, [twins[0]]));

    // What is new ---------------------------------------------------------------------------
    const open = await newTask();
    const id = crypto.randomUUID();
    const makes = (user, values = {}) => {
      const { own = id, every = 30, task = open, farm = farmId } = values;
      return ask(user, insertion, [own, farm, "Wash two", every, task]);
    };
    expectError("nothing takes the place of a task that is still there", await makes(userA), "the task is still there");
    await as(userB, "update public.farm_tasks set completed_at=now() where id=$1", [open]);
    expectError("nor of one that is done", await makes(userA), "the task is still there");
    await as(userB, "update public.farm_tasks set completed_at=null where id=$1", [open]);
    await gone(open);
    check("once it is gone, one does", (await makes(userA)).result?.length === 1);
    const again = await makes(userB, { every: 60 });
    check("the same one from another phone finds it there, and writes nothing", again.ok && again.result.length === 0, again.error);
    check("it is as the first one said", (await old.query("select every_days from public.upkeep_items where id=$1", [id])).rows[0].every_days === 30);
    expectError("another one of the same task is refused", await makes(userB, { own: crypto.randomUUID() }), "the task was made regular already");
    const byItself = await old.query(insertion, [crypto.randomUUID(), farmId, "Wash two", 30, open]).then(
      () => ({ ok: true }),
      (error) => ({ ok: false, error: error.message }),
    );
    expectError("also where no person asks for it", byItself, "the task was made regular already");
    const removedBefore = `insert into public.upkeep_items(farm_id,kind,name,every_days,from_task_id,deleted_at)
      values ($1,'cleaning','The well',7,$2,now()) returning id`;
    expectOk("one that was removed before it was sent takes the place of nothing", await ask(userB, removedBefore, [farmId, open]));
    const [{ id: elsewhere }] = await as(userC, "select id from public.farms");
    const stranger = await makes(userC, { own: crypto.randomUUID() });
    expectError("a stranger is refused by the rules of the table", stranger, "row-level security");
    check("and is not told whether there is one", !stranger.error.includes("regular already"));
    expectOk("a task of another farm is none of this one", await makes(userC, { own: crypto.randomUUID(), farm: elsewhere }));
    await as(userA, "update public.upkeep_items set deleted_at=now() where id=$1", [id]);
    expectOk("when it was removed, the task can be made regular once more", await makes(userB, { own: crypto.randomUUID() }));
    // A place that is cleaned, and an entry that says nothing of a task, as an app of before writes it.
    const barn = await newTask();
    await gone(barn);
    const cleaning = "insert into public.upkeep_items(farm_id,kind,name,every_days,from_task_id) values ($1,'cleaning','The well',7,$2) returning id";
    expectOk("the cleaning of a place takes the place of its task", await ask(userA, cleaning, [farmId, barn]));
    expectError("once as well", await ask(userB, cleaning, [farmId, barn]), "the task was made regular already");
    for (const user of [userA, userB]) expectOk("one that names no task is always taken", await ask(user, cleaning, [farmId, null]));
  }
  await old.close();
}
// A project on 0037 with lists that are half done, done, and coming back. From 0038 on a list is
// summed up once for all that is written of it in one go, and what comes of it is the same.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0038_"));
  const before = await createDatabase(step < 0 ? migrationFiles : migrationFiles.slice(0, step), projectDefaults.current);
  const now = await createDatabase(migrationFiles, projectDefaults.current);
  check("the upgrade to 0038 is there", step >= 0);
  const both = [before, now];
  const uuid = (kind, number) => `${kind}0000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
  const [farmId, animals, lists] = [uuid("f", 1), 12, 4];
  const as = async (database, user, sql, values = []) => {
    const outcome = await asUser(database, user, async () => (await database.query(sql, values)).rows);
    return outcome.ok ? JSON.stringify(outcome.result) : outcome.error;
  };
  for (const database of both) {
    await as(database, userA, "insert into public.farms(id,name) values ($1,'North')", [farmId]);
    await database.query(
      "insert into public.sheep(id,farm_id,tag_number,sex) select ('a0000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid, $1, 'S-' || n, 'female' from generate_series(1,$2::int) n",
      [farmId, animals],
    );
    for (let list = 1; list <= lists; list += 1) {
      await as(database, userA, "insert into public.farm_tasks(id,farm_id,title,kind,due_on,repeat_days) values ($1,$2,$3,'general','2026-12-15',$4)", [
        uuid("b", list),
        farmId,
        `List ${list}`,
        list % 2 ? 7 : null,
      ]);
    }
  }
  // What is written of the lists: one line, a part of one, all of several, animals that leave and come back.
  let state = 20261230;
  const next = (below) => {
    state = Math.imul(state ^ (state >>> 15), 2246822519) + 0x6d2b79f5;
    state ^= state >>> 13;
    return (state >>> 0) % below;
  };
  const line = (list, animal) => uuid("c", list * 100 + animal);
  const some = (most) => Array.from({ length: 1 + next(most) }, () => 1 + next(animals));
  const steps = Array.from({ length: 260 }, () => {
    const list = 1 + next(lists);
    const ids = some(next(3) ? 1 : 6).map((animal) => line(list, animal));
    const everywhere = some(4).flatMap((animal) => [1, 2, 3, 4].map((each) => line(each, animal)));
    return [
      () => [
        "insert into public.farm_task_animals(id,task_id,sheep_id,farm_id) select l.id, l.task, l.sheep, $4 from unnest($1::uuid[],$2::uuid[],$3::uuid[]) l(id,task,sheep) on conflict do nothing",
        [...new Set(some(6))]
          .reduce(
            (columns, animal) => (columns[0].push(line(list, animal)), columns[1].push(uuid("b", list)), columns[2].push(uuid("a", animal)), columns),
            [[], [], []],
          )
          .concat(farmId),
      ],
      () => ["update public.farm_task_animals set done_at='2026-12-15T10:00:00Z' where id=any($1) and done_at is null", [next(3) ? ids : everywhere]],
      () => ["update public.farm_task_animals set done_at=null where id=any($1)", [ids]],
      () => [
        "update public.farm_task_animals set deleted_at=case when deleted_at is null then '2026-12-15T11:00:00Z'::timestamptz end where id=any($1)",
        [ids],
      ],
      () => [
        "update public.farm_task_animals set done_at='2026-12-15T10:00:00Z' where task_id=$1 and done_at is null and deleted_at is null",
        [uuid("b", list)],
      ],
      () => [
        "update public.sheep set status=$2, death_date=case $2 when 'dead' then '2026-12-15'::date end where id=$1",
        [uuid("a", 1 + next(animals)), next(2) ? "dead" : "alive"],
      ],
      () => ["update public.farm_task_animals set sheep_id=$2 where id=$1", [ids[0], uuid("a", 1 + next(animals))]],
    ][[0, 0, 1, 1, 1, 2, 3, 4, 5, 6][next(10)]]();
  });
  const stateOf = async (database) =>
    JSON.stringify(
      (
        await database.query(
          `select t.id, t.title, t.due_on, t.completed_at is not null as done, t.completed_by, t.deleted_at is not null as gone,
             (select string_agg(a.sheep_id || ' ' || (a.done_at is not null) || ' ' || (a.deleted_at is null), ',' order by a.sheep_id, a.id) from public.farm_task_animals a where a.task_id=t.id) as animals
           from public.farm_tasks t order by t.id`,
        )
      ).rows,
    );
  let apart = null;
  let refusals = 0;
  for (const [index, [sql, values]] of steps.entries()) {
    const said = [];
    for (const database of both) said.push(await as(database, userA, sql, values));
    if (!said[0].startsWith("[")) refusals += 1;
    const states = [await stateOf(before), await stateOf(now)];
    if (said[0] !== said[1] || states[0] !== states[1]) {
      apart = `step ${index}: ${sql} ${JSON.stringify(values)}: ${said.join(" / ")}`;
      break;
    }
  }
  check("whatever is written of a list, it is summed up as before, and refused where it was", apart === null, apart ?? "");
  const written = (await now.query("select count(*)::int as n from public.farm_tasks where due_on > '2026-12-15'")).rows[0].n;
  check("and that was tried: some was refused, and some lists have come back", refusals > 5 && written >= 2, `${refusals} refused, ${written} came back`);

  // The work for one statement does not grow with the list. The task of a list tells how often it was summed up: each time is a change.
  const counts = [];
  for (const many of [10, 200]) {
    const list = uuid("d", many);
    await as(now, userA, "insert into public.farm_tasks(id,farm_id,title,kind,due_on,repeat_days) values ($1,$2,'Hooves','general','2026-12-15',7)", [
      list,
      farmId,
    ]);
    await now.query("insert into public.sheep(farm_id,tag_number,sex) select $1, 'N' || $2::int || '-' || n, 'female' from generate_series(1,$2::int) n", [
      farmId,
      many,
    ]);
    const lines = "insert into public.farm_task_animals(task_id,sheep_id,farm_id) select $1, s.id, s.farm_id from public.sheep s where s.tag_number like $2";
    await now.query(lines, [list, `N${many}-%`]);
    await now.query("delete from private.farm_changes");
    await now.query("update public.farm_task_animals set done_at=now() where task_id=$1", [list]);
    const { rows } = await now.query(
      `select (select count(*)::int from private.farm_changes c where c.subject=$1) as list, (select count(*)::int from private.farm_changes c where c.subject=private.following_id($1)) as next,
         (select count(*)::int from public.farm_task_animals a where a.task_id=private.following_id($1)) as animals`,
      [list],
    );
    counts.push(rows[0]);
  }
  check(
    "a list of 200 is summed up as often as one of 10, and so is the one that comes after it",
    counts[0].animals === 10 && counts[1].animals === 200 && counts.every(({ list, next }) => list === 1 && next === 2),
    JSON.stringify(counts),
  );
  for (const database of both) await database.close();
}
// A project on 0038 with matings, stocks and sales. From 0039 on a day that was worked out, a
// stock that was counted and one that nobody knows are told apart, and from 0040 on only a day that
// was agreed on makes a payment due.
{
  const step = migrationFiles.findIndex((file) => path.basename(file).startsWith("0039_"));
  const old = await createDatabase(step < 0 ? migrationFiles : migrationFiles.slice(0, step), projectDefaults.current);
  const ask = (user, sql, values = []) => asUser(old, user, async () => (await old.query(sql, values)).rows);
  const as = async (user, sql, values = []) => {
    const outcome = await ask(user, sql, values);
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result;
  };
  // A row as an app writes it, and its id.
  const add = async (user, table, values) => {
    const columns = Object.keys(values);
    const sql = `insert into public.${table}(${columns.join(",")}) values (${columns.map((_, index) => `$${index + 1}`).join(",")}) returning id`;
    return (await as(user, sql, Object.values(values)))[0].id;
  };
  const [{ id: farmId }] = await as(userA, "insert into public.farms(name) values ('North') returning id");
  const [{ code }] = await as(userA, "insert into public.farm_invites(farm_id,member_name) values ($1,'Moussa') returning code", [farmId]);
  await as(userB, "select public.accept_farm_invite($1)", [code]);
  await as(userC, "insert into public.farms(name) values ('Elsewhere')");
  const today = "2026-12-15";
  let tags = 0;
  const animal = (values = {}) => add(userA, "sheep", { farm_id: farmId, tag_number: `T${(tags += 1)}`, sex: "female", ...values });
  const mating = (ewe, values = {}) =>
    add(userB, "sheep_matings", { farm_id: farmId, ewe_id: ewe, mated_on: "2026-07-20", expected_lambing_on: "2026-12-17", ...values });
  const mated = await mating(await animal());
  const lambed = await mating(await animal(), { status: "lambed", lambed_on: "2026-12-10" });
  const feed = (name) => add(userA, "feed_items", { farm_id: farmId, name, unit: "kg" });
  const gives = (id, kind, quantity, values = {}) =>
    add(userB, "feed_movements", { farm_id: farmId, feed_item_id: id, kind, quantity, recorded_on: today, ...values });
  const [hay, straw, bran] = [await feed("Hay"), await feed("Straw"), await feed("Bran")];
  await gives(hay, "purchase", 10);
  await gives(hay, "usage", 10);
  await gives(bran, "usage", 4);
  const supply = (name) => add(userA, "upkeep_items", { farm_id: farmId, kind: "supply", name, unit: "L", essential: true });
  const [diesel, oil] = [await supply("Diesel"), await supply("Oil")];
  await add(userB, "upkeep_records", { farm_id: farmId, item_id: diesel, kind: "purchase", quantity: 20, done_on: today });
  const sold = async (values) => {
    const sheep = await animal({ sex: "male" });
    const [{ sale_id: sale }] = await as(userA, "update public.sheep set status='sold', sale_date=$2 where id=$1 returning sale_id", [sheep, values.on]);
    const terms = { id: crypto.randomUUID(), sale, received: values.received, buyer: values.buyer, ...(values.due ? { due: values.due } : {}) };
    await as(userA, "insert into public.sheep_prices(sheep_id,farm_id,sale_price,sale_id,sale_terms) values ($1,$2,$3,$4,$5)", [
      ...[sheep, farmId, values.price, sale, JSON.stringify(terms)],
    ]);
    return sheep;
  };
  // One buyer: 20,000 agreed on for today, and 50,000 of a sale for which nobody said a day.
  await sold({ on: "2026-11-01", price: 30000, received: 10000, buyer: "Ousmane", due: today });
  await sold({ on: "2026-11-05", price: 60000, received: 10000, buyer: "ousmane " });
  const farmTables = ["farms", "farm_members", "sheep", "sheep_prices", "sheep_matings", "feed_items", "feed_movements", "upkeep_items", "upkeep_records"];
  const everything = async () => {
    const rows = [];
    for (const table of farmTables) {
      rows.push(
        (
          await old.query("select (to_jsonb(t) - $1::text[])::text as row from public." + table + " t order by 1", [
            ["counted_after", "mated_on_estimated", ...addedSince0041],
          ])
        ).rows,
      );
    }
    return JSON.stringify(rows);
  };
  const before = await everything();
  const told = async () =>
    (await old.query("select kind, details ->> 'name' as name, state, pressing, details from private.reminder_items($1,$2) order by 1, 2", [farmId, today]))
      .rows;
  const stocksIn = (rows) =>
    rows.filter(({ kind }) => kind === "feed" || kind === "supply").map(({ name, state, pressing }) => `${name} ${state}${pressing ? " !" : ""}`);

  check("the upgrade to 0039 is there", step >= 0);
  if (step >= 0) {
    const stocksBefore = stocksIn(await told());
    check(
      "before it, a stock of which nothing is known is an empty one",
      stocksBefore.join() === "Bran empty !,Hay empty !,Straw empty,Oil empty",
      stocksBefore.join(),
    );
    for (const file of migrationFiles.slice(step)) await applyMigration(old, file);
    check("the upgrade from 0038 rewrites no row of the farm", (await everything()) === before);
    const dayOf = async (id) => (await old.query("select mated_on_estimated as estimated from public.sheep_matings where id=$1", [id])).rows[0].estimated;
    check("of a mating of before nobody claims to know who said its day", (await dayOf(mated)) === null && (await dayOf(lambed)) === null);
    check(
      "and nothing that came in before is said to have been counted",
      (await old.query("select count(*)::int as n from public.feed_movements where counted_after is not null")).rows[0].n === 0,
    );

    // The day of a mating --------------------------------------------------------------
    await as(userB, "update public.sheep_matings set mated_on='2026-07-21' where id=$1", [mated]);
    check("a day that an app of before corrects was typed", (await dayOf(mated)) === false);
    const guessed = await mating(await animal(), { status: "lambed", lambed_on: "2026-12-12", mated_on: "2026-07-15", mated_on_estimated: true });
    await as(userB, "update public.sheep_matings set notes='Twins' where id=$1", [guessed]);
    check("one that was worked out stays so when something else changes", (await dayOf(guessed)) === true);
    await as(userA, "update public.sheep_matings set mated_on='2026-07-14' where id=$1", [guessed]);
    check("and is somebody's word once it is corrected", (await dayOf(guessed)) === false);
    const waiting = await mating(await animal());
    await as(userB, "update public.sheep_matings set status='lambed', lambed_on='2026-12-15' where id=$1", [waiting]);
    check("a mating that was there before the birth was noted by a person", (await dayOf(waiting)) === false);

    // What was counted -----------------------------------------------------------------
    const unknown = stocksIn(await told());
    check("nobody is told of a stock that was neither counted nor bought", unknown.join() === "Hay empty !", unknown.join());
    const count = (user, table, link, id, quantity, values = {}) =>
      ask(user, `insert into public.${table}(farm_id,${link},kind,quantity,counted_after) values ($1,$2,$3,$4,$5) returning id`, [
        ...[farmId, id, values.kind ?? "purchase", quantity, values.after === undefined ? 0 : values.after],
      ]);
    for (const [table, link, id] of [
      ["feed_movements", "feed_item_id", straw],
      ["upkeep_records", "item_id", oil],
    ]) {
      expectError(`${table}: a purchase of nothing is refused`, await count(userB, table, link, id, 0, { after: null }), "check constraint");
      expectError(`${table}: a count under nothing is refused`, await count(userB, table, link, id, -1), "check constraint");
      expectError(`${table}: less than nothing was not used before it`, await count(userB, table, link, id, 5, { after: -1 }), "check constraint");
      expectError(`${table}: what was used up is not a count`, await count(userB, table, link, id, 5, { kind: "usage" }), "check constraint");
      expectError(`${table}: a stranger counts nothing here`, await count(userC, table, link, id, 5), "row-level security");
      const [{ id: counted }] = expectOk(`${table}: nothing can be counted`, await count(userB, table, link, id, 0));
      const signedBy = async () => (await old.query(`select done_by from public.${table} where id=$1`, [counted])).rows[0].done_by;
      await as(userB, `update public.${table} set deleted_at=now() where id=$1`, [counted]);
      await as(userA, `update public.${table} set deleted_at=null where id=$1`, [counted]);
      check(`${table}: taken back and counted anew, it is of whoever did that`, (await signedBy()) === userA);
      await as(userB, `update public.${table} set notes='Again' where id=$1`, [counted]);
      check(`${table}: and stays theirs when somebody else corrects it`, (await signedBy()) === userA);
    }
    const emptied = stocksIn(await told());
    check("what was counted as nothing is empty, and nobody is called for it at once", emptied.join() === "Hay empty !,Straw empty,Oil empty", emptied.join());
    expectOk("a feed is counted after it was given", await count(userB, "feed_movements", "feed_item_id", bran, 40));
    const known = stocksIn(await told());
    check("and is no longer unknown", !known.some((line) => line.startsWith("Bran empty")), known.join());
    const [{ counted_after: asBefore }] = await as(
      userB,
      "insert into public.feed_movements(farm_id,feed_item_id,kind,quantity) values ($1,$2,'purchase',25) returning counted_after",
      [farmId, straw],
    );
    check("what an app of before writes is a purchase", asBefore === null);

    // The lambings ---------------------------------------------------------------------
    const lambings = (await told()).filter(({ kind }) => kind === "lambing");
    check("a ewe that was only mated is said to be one", lambings.length === 1 && lambings[0].details.unconfirmed === 1, JSON.stringify(lambings));
    await as(userB, "update public.sheep_matings set status='pregnant' where id=$1", [mated]);
    const sure = (await told()).find(({ kind }) => kind === "lambing");
    check("until somebody has said that she carries", sure.details.unconfirmed === undefined && sure.details.count === 1, JSON.stringify(sure));

    // What is owed ---------------------------------------------------------------------
    const owedOn = async (day) =>
      (await old.query("select item_key, day::text, state, owed::int, amounts from private.money_owed($1,$2) order by item_key", [farmId, day])).rows;
    const [follow, due] = await owedOn(today);
    check(
      "what is due today is apart from what is owed in all",
      due.item_key === "payment:ousmane" && due.day === today && due.state === "due" && due.amounts.today === 20000 && due.amounts.total === 70000,
      JSON.stringify(due),
    );
    check(
      "and a sale without a day is one to ask about, a month after it",
      follow.item_key === "follow:ousmane" && follow.day === "2026-12-05" && follow.state === "follow" && follow.amounts.undated === 50000,
      JSON.stringify(follow),
    );
    const [asked, later] = await owedOn("2026-12-20");
    check(
      "of the two only the first is ever late",
      later.amounts.late === 20000 && later.amounts.since === today && asked.state === "follow" && asked.amounts.undated === 50000 && !asked.amounts.late,
      JSON.stringify([asked, later]),
    );
    await as(userA, "insert into public.notification_preferences(farm_id,user_id,money) values ($1,$2,true)", [farmId, userA]);
    const stagesFor = async (user, day) =>
      (
        await old.query("select t ->> 'stage' as stage from jsonb_array_elements(private.things_to_tell($1,$2,$3)) t where t ->> 'kind'='payment' order by 1", [
          farmId,
          user,
          day,
        ])
      ).rows
        .map((row) => row.stage)
        .join();
    check("the owner is told of both, each in its own words", (await stagesFor(userA, today)) === "follow,today", await stagesFor(userA, today));
    check("never as two late ones", (await stagesFor(userA, "2026-12-20")) === "follow,late", await stagesFor(userA, "2026-12-20"));
    check("a worker is told of neither", (await stagesFor(userB, today)) === "");
  }
  await old.close();
}
// What 0041 to 0047 keep to, whatever a client says.
{
  const now = await createDatabase(migrationFiles, projectDefaults.current);
  const ask = (user, sql, values = []) => asUser(now, user, async () => (await now.query(sql, values)).rows);
  const as = async (user, sql, values = []) => {
    const outcome = await ask(user, sql, values);
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result;
  };
  const adds = (user, table, values) => {
    const columns = Object.keys(values);
    return ask(
      user,
      `insert into public.${table}(${columns.join(",")}) values (${columns.map((_, index) => `$${index + 1}`).join(",")}) returning *`,
      Object.values(values),
    );
  };
  const add = async (user, table, values) => {
    const outcome = await adds(user, table, values);
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result[0];
  };
  const [{ id: farmId }] = await as(userA, "insert into public.farms(name) values ('North') returning id");
  const [{ code }] = await as(userA, "insert into public.farm_invites(farm_id,member_name) values ($1,'Moussa') returning code", [farmId]);
  await as(userB, "select public.accept_farm_invite($1)", [code]);
  const [{ id: elsewhere }] = await as(userC, "insert into public.farms(name) values ('Elsewhere') returning id");
  const today = "2026-12-15";

  // 0041: a count stays what was seen ------------------------------------------------------------
  const leftOf = async (id) => {
    const [row] = (await now.query("select left_now::float8 as left, was_there, unplaced::int as unplaced from private.stock_left($1)", [id])).rows;
    return `${row.left} ${row.unplaced}`;
  };
  for (const [table, link, dayColumn, parent] of [
    ["feed_movements", "feed_item_id", "recorded_on", { name: "Hay", unit: "kg" }],
    ["upkeep_records", "item_id", "done_on", { name: "Diesel", unit: "L", kind: "supply" }],
  ]) {
    const { id: stock } = await add(userA, table === "feed_movements" ? "feed_items" : "upkeep_items", { farm_id: farmId, ...parent });
    const moves = (user, kind, quantity, day, values = {}) =>
      adds(user, table, { farm_id: farmId, [link]: stock, kind, quantity, [dayColumn]: day, ...values });
    const counts = (user, onHand, day, values = {}) => moves(user, "purchase", onHand, day, { counted_after: 0, on_hand: onHand, ...values });
    expectOk(`${table}: some is used before anybody has counted`, await moves(userB, "usage", 40, "2026-12-14"));
    check(`${table}: what is left then is not known`, (await leftOf(stock)) === "null 0", await leftOf(stock));
    const [count] = expectOk(`${table}: 40 are there on the 15th`, await counts(userA, 40, today, { happened_at: `${today}T09:00:00Z` }));
    check(`${table}: and 40 are left`, (await leftOf(stock)) === "40 0", await leftOf(stock));
    check(
      `${table}: an app of before reads a purchase that comes to the same`,
      Number(count.quantity) === 80 && Number(count.counted_after) === 0 && Number(count.on_hand) === 40,
      JSON.stringify(count),
    );
    expectOk(`${table}: more use of the days before is noted after the count`, await moves(userB, "usage", 13, "2026-12-13"));
    check(`${table}: which says still what was seen`, (await leftOf(stock)) === "40 0", await leftOf(stock));
    expectOk(`${table}: what is used later that day`, await moves(userB, "usage", 5, today, { happened_at: `${today}T12:00:00Z` }));
    check(`${table}: is taken off it`, (await leftOf(stock)) === "35 0", await leftOf(stock));
    const [some] = expectOk(
      `${table}: of the same day, and nobody says when`,
      await moves(userB, "usage", 3, today, { created_at: `${today}T18:00:00Z`, happened_at: null }),
    );
    // Of a supply the phone says when it was noted, and that is its moment. Of a feed the farm alone says when it heard of it.
    const isFeed = table === "feed_movements";
    check(
      `${table}: it ${isFeed ? "waits for somebody to say" : "is of the moment it was noted"}`,
      (await leftOf(stock)) === (isFeed ? "35 1" : "32 0"),
      await leftOf(stock),
    );
    await as(userB, `update public.${table} set happened_at='${today}T08:00:00Z' where id=$1`, [some.id]);
    check(`${table}: before the count it changes nothing`, (await leftOf(stock)) === "35 0", await leftOf(stock));

    await as(userB, `update public.${table} set quantity=quantity+2 where id=$1`, [count.id]);
    const seen = async () => Number((await now.query(`select on_hand from public.${table} where id=$1`, [count.id])).rows[0].on_hand);
    check(
      `${table}: an app of before corrects what was counted by as much`,
      (await seen()) === 42 && (await leftOf(stock)) === "37 0",
      `${await seen()} ${await leftOf(stock)}`,
    );
    expectError(`${table}: less than nothing was not seen`, await counts(userB, -1, "2026-12-16"), "check constraint");
    expectError(`${table}: nor with an app of before`, await moves(userB, "purchase", -1, "2026-12-16", { counted_after: 0 }), "check constraint");
    expectError(
      `${table}: what was seen is of a count alone`,
      await ask(userB, `update public.${table} set on_hand=3, counted_after=null, kind='usage' where id=$1 returning on_hand`, [count.id]).then((outcome) =>
        outcome.ok && outcome.result[0].on_hand === null ? { ok: false, error: "check constraint" } : outcome,
      ),
      "check constraint",
    );
    await now.query(`update public.${table} set counted_after=0, kind='purchase', on_hand=42 where id=$1`, [count.id]);
    expectError(`${table}: a stranger counts nothing here`, await counts(userC, 5, today), "row-level security");

    expectOk(`${table}: a later count`, await counts(userB, 10, "2026-12-17"));
    check(`${table}: takes the place of the one before`, (await leftOf(stock)) === "10 0", await leftOf(stock));
    const [zero] = expectOk(`${table}: and one of nothing`, await counts(userB, 0, "2026-12-18"));
    check(`${table}: says that it is out`, (await leftOf(stock)) === "0 0", await leftOf(stock));
    await as(userB, `update public.${table} set deleted_at=now() where id=$1`, [zero.id]);
    check(`${table}: taken back, the one before it stands`, (await leftOf(stock)) === "10 0", await leftOf(stock));
  }

  // 0042: for whom a person was told ---------------------------------------------------------------
  const { id: samba } = await add(userA, "sheep", { farm_id: farmId, tag_number: "014", sex: "female" });
  const { id: awa } = await add(userA, "sheep", { farm_id: farmId, tag_number: "020", sex: "female" });
  const isDue = (sheep) =>
    add(userA, "sheep_health_records", { farm_id: farmId, sheep_id: sheep, kind: "vaccination", title: "PPR", recorded_on: "2026-06-15", next_due_on: today });
  await isDue(samba);
  const care = await isDue(awa);
  await as(userA, "insert into public.push_tokens(user_id,farm_id,device_id,token,platform,language,app_level) values ($1,$2,'phone','t','android','en',2)", [
    userA,
    farmId,
  ]);
  await now.query("update private.notification_people set looked_at='2026-12-14T08:00:00Z', next_at='2026-12-14T08:00:00Z', slot=null");
  for (const moment of ["2026-12-14T08:01:00Z", `${today}T07:00:00Z`])
    await now.query("select private.notifications_tick($1::timestamptz, '1 hour')", [moment]);
  const both = [samba, awa].sort().join(" ");
  const toldFor = async () => (await now.query("select animals, details from public.notifications where kind='care' order by created_at")).rows;
  check(
    "a care that is told of keeps its animals",
    (await toldFor()).every((row) => row.animals === both) && (await toldFor()).length > 0,
    JSON.stringify(await toldFor()),
  );
  await as(userA, "update public.sheep_health_records set next_due_on='2026-12-20' where id=$1", [care.id]);
  await now.query("select private.notifications_tick($1::timestamptz, '1 hour')", [`${today}T08:00:00Z`]);
  const [afterwards] = await toldFor();
  check(
    "also the one whose day was moved, while the words are of the one that is left",
    afterwards.animals === both && JSON.parse(afterwards.details).count === 1,
    JSON.stringify(afterwards),
  );
  await now.query("update public.notifications set animals=null where kind='care'");
  await as(userA, "update public.sheep_health_records set next_due_on=$2 where id=$1", [care.id, today]);
  await now.query("select private.notifications_tick($1::timestamptz, '1 hour')", [`${today}T09:00:00Z`]);
  check("a row that never said for whom it was does not begin to", (await toldFor())[0].animals === null);
  expectError("nobody writes it but the farm", await ask(userA, "update public.notifications set animals=$1", [samba]), "permission denied");
  const odd = await now.query("update public.notifications set animals='the lame one' where kind='care'").then(
    () => "taken",
    (error) => error.message,
  );
  check("and it holds ids alone", odd.includes("notifications_animals_check"), odd);

  // 0043: of how many days what is late is -----------------------------------------------------------
  const sells = async (tag, due, price) => {
    const { id } = await add(userA, "sheep", { farm_id: farmId, tag_number: tag, sex: "male" });
    const [{ sale_id: sale }] = await as(userA, "update public.sheep set status='sold', sale_date='2026-11-15' where id=$1 returning sale_id", [id]);
    const terms = { id: crypto.randomUUID(), sale, received: 0, buyer: "Ousmane", due };
    await add(userA, "sheep_prices", { sheep_id: id, farm_id: farmId, sale_price: price, sale_id: sale, sale_terms: JSON.stringify(terms) });
  };
  const late = async () => (await now.query("select amounts from private.money_owed($1,$2)", [farmId, today])).rows[0].amounts;
  await sells("R-1", "2026-12-01", 20000);
  await sells("R-2", "2026-12-01", 5000);
  check("what is late of one day says that it is one", (await late()).lateDays === 1 && (await late()).late === 25000, JSON.stringify(await late()));
  await sells("R-3", "2026-12-14", 50000);
  check(
    "and of two that they are two, with the first of them",
    (await late()).lateDays === 2 && (await late()).late === 75000 && (await late()).since === "2026-12-01" && (await late()).total === 75000,
    JSON.stringify(await late()),
  );

  // 0044: what is planned from an entry is to do once on a day --------------------------------------------
  const { id: shelter } = await add(userA, "upkeep_items", { farm_id: farmId, kind: "cleaning", name: "Shelter A", every_days: 7 });
  const plan = { farm_id: farmId, kind: "cleaning", due_on: "2026-12-17", planned_item_id: shelter, planned_act: "done" };
  const plans = (user, title, values = {}) => adds(user, "farm_tasks", { ...plan, plan_id: randomUUID(), title, ...values });
  const open = async () =>
    (
      await now.query(
        "select id, title, due_on::text as day, notes from public.farm_tasks where planned_item_id=$1 and farm_id=$2 and completed_at is null and deleted_at is null order by due_on",
        [shelter, farmId],
      )
    ).rows;
  const [first] = expectOk("a cleaning is planned for the 17th", await plans(userA, "Clean: Shelter A"));
  const [second] = expectOk("and once more, by somebody else and in another language", await plans(userB, "Nettoyer : Shelter A", { notes: "Bring lime" }));
  check(
    "it is one, with what the second one noted",
    second.deleted_at !== null && (await open()).length === 1 && (await open())[0].id === first.id && (await open())[0].notes === "Bring lime",
    JSON.stringify(await open()),
  );
  const [third] = expectOk("another day is another one", await plans(userB, "Clean: Shelter A", { due_on: "2026-12-19" }));
  expectOk("so is another work on that day", await plans(userB, "Repair: Shelter A", { planned_act: "repair" }));
  expectOk(
    "and a task of that name that somebody types",
    await adds(userB, "farm_tasks", { farm_id: farmId, title: "Clean: Shelter A", kind: "cleaning", due_on: "2026-12-17" }),
  );
  const [other] = expectOk("in another farm nothing of it counts", await plans(userC, "Clean: Shelter A", { farm_id: elsewhere }));
  check("however alike they are", other.deleted_at === null && (await open()).length === 3, JSON.stringify(await open()));
  expectError("nor does somebody else plan anything here", await plans(userC, "Clean: Shelter A", { due_on: "2026-12-29" }), "row-level security");

  const [moved] = await as(userB, "update public.farm_tasks set due_on='2026-12-17' where id=$1 returning deleted_at", [third.id]);
  check("put off to a day that is taken, it goes with the one that is there", moved.deleted_at !== null);
  await as(userB, "update public.farm_tasks set completed_at='2026-12-17T08:00:00Z' where id=$1", [first.id]);
  const [again] = expectOk("done, it can be planned for that day once more", await plans(userA, "Clean: Shelter A"));
  check("and is there", again.deleted_at === null);
  const [reopened] = await as(userB, "update public.farm_tasks set completed_at=null where id=$1 returning deleted_at", [first.id]);
  check("the first one is not opened again beside it", reopened.deleted_at !== null && (await open()).filter((task) => task.day === "2026-12-17").length === 2);
  expectError(
    "one that says more is refused, and lost nowhere",
    await plans(userB, "Clean: Shelter A", { due_at: "15:00" }),
    "the work is planned for that day",
  );
  expectError(
    "and so are notes for which there is no more room",
    await plans(userB, "Clean: Shelter A", { notes: "x".repeat(1001) }),
    "the work is planned for that day",
  );
  expectError("an entry goes with its work", await plans(userB, "Clean", { planned_act: null }), "check constraint");
  expectError("and with the plan that it is of", await plans(userB, "Clean", { plan_id: null }), "check constraint");
  expectError("which is one that the farm knows", await plans(userB, "Clean", { planned_act: "paint" }), "check constraint");
  await now.query("alter table public.farm_tasks disable trigger to_do_once");
  const twice = await now
    .query(
      "insert into public.farm_tasks(farm_id,title,kind,due_on,planned_item_id,planned_act,plan_id) values ($1,'Clean','cleaning','2026-12-17',$2,'done',gen_random_uuid())",
      [farmId, shelter],
    )
    .then(
      () => "taken",
      (error) => error.message,
    );
  check("and behind all of it stands an index", twice.includes("farm_tasks_planned_once"), twice);
  await now.query("alter table public.farm_tasks enable trigger to_do_once");

  // 0045: what asked for a notification ----------------------------------------------------------------------
  const asks = async (kind, day) =>
    (await now.query("select asked_by from private.reminder_items($1,$2) where kind=$3 and day=$4", [farmId, today, kind, day])).rows
      .map((row) => row.asked_by)
      .join("; ");
  const gives = async (sheep, recordedOn, values = {}) => {
    const row = {
      farm_id: farmId,
      sheep_id: sheep,
      kind: "vaccination",
      title: "Pasteurellosis",
      recorded_on: recordedOn,
      next_due_on: "2026-12-20",
      ...values,
    };
    return (await add(userA, "sheep_health_records", row)).id;
  };
  const entries = (...pairs) =>
    pairs
      .map((pair) => pair.join("/"))
      .sort()
      .join(" ");
  const inJune = await gives(samba, "2026-06-15");
  check("a care names the event that asks for it", (await asks("care", "2026-12-20")) === entries([samba, inJune]), await asks("care", "2026-12-20"));
  const inSeptember = await gives(samba, "2026-09-15");
  await gives(samba, "2026-03-15");
  check("the last one alone, also when an old one with that day is entered since", (await asks("care", "2026-12-20")) === entries([samba, inSeptember]));
  const inQuestion = await gives(samba, "2026-10-01");
  await now.query("update public.sheep_health_records set plan_review=$2 where id=$1", [
    inQuestion,
    JSON.stringify({
      id: inQuestion,
      wasDue: null,
      nowDue: null,
      wasUntil: null,
      nowUntil: null,
      wasKind: "vaccination",
      wasTitle: "PPR",
      nowKind: null,
      nowTitle: null,
    }),
  ]);
  check("and not one that somebody still has to check", (await asks("care", "2026-12-20")) === entries([samba, inSeptember]), await asks("care", "2026-12-20"));
  const ofAwa = await gives(awa, "2026-09-16", { title: " pasteurellosis " });
  check("of two animals, one for each", (await asks("care", "2026-12-20")) === entries([samba, inSeptember], [awa, ofAwa]), await asks("care", "2026-12-20"));
  const mates = async (day, status = "mated") =>
    (await add(userA, "sheep_matings", { farm_id: farmId, ewe_id: awa, mated_on: day, expected_lambing_on: "2026-12-22", status })).id;
  const matings = [await mates("2026-07-25"), await mates("2026-07-27")];
  await mates("2026-07-29", "failed");
  check("a lambing names every mating that it is expected of", (await asks("lambing", "2026-12-22")) === entries(...matings.map((mating) => [awa, mating])));
  const withEntries = async (kept, asking) => (await now.query("select private.with_entries($1,$2) as entries", [kept, asking])).rows[0].entries;
  check(
    "another event asks in the place of the one before",
    (await withEntries(entries([samba, inJune]), entries([samba, inSeptember]))) === entries([samba, inSeptember]),
  );
  check(
    "and who is asked for no more keeps what had asked",
    (await withEntries(entries([samba, inJune], [awa, ofAwa]), entries([samba, inSeptember]))) === entries([samba, inSeptember], [awa, ofAwa]),
  );
  check("a row that never knew it does not begin to", (await withEntries(null, entries([samba, inJune]))) === null);
  const askedOf = async () =>
    (await now.query("select asked_by from public.notifications where kind='care' and day=$1 order by created_at limit 1", [today])).rows[0].asked_by;
  check("what was told of the 15th has its two events", (await askedOf()).split(" ").length === 2, await askedOf());
  expectError(
    "nobody writes that but the farm",
    await ask(userA, "update public.notifications set asked_by=$1", [entries([samba, inJune])]),
    "permission denied",
  );
  const oddEntry = await now.query("update public.notifications set asked_by='the lame one' where kind='care'").then(
    () => "taken",
    (error) => error.message,
  );
  check("and it holds ids alone as well", oddEntry.includes("notifications_asked_by_check"), oddEntry);

  // 0046: one work on one day ------------------------------------------------------------------------------------
  const { id: barn } = await add(userA, "upkeep_items", { farm_id: farmId, kind: "cleaning", name: "Barn", every_days: 2, first_due_on: "2026-12-14" });
  const stands = async () => {
    const { rows } = await now.query(
      `select concat_ws(' ', t.last_done, t.due_on) as turn from public.upkeep_items i cross join lateral private.turn_of(i.farm_id, i.id,
         (select max(r.done_on) from public.upkeep_records r where r.item_id=i.id and r.kind='done' and r.deleted_at is null), i.every_days, i.first_due_on) t where i.id=$1`,
      [barn],
    );
    return rows[0].turn;
  };
  const toldOn = async (day) =>
    (
      await now.query(
        `select concat_ws(' ', kind, day, details ->> 'also') as line from private.reminder_items($1,$2)
         where details ->> 'id'=$3 or details ->> 'entry'=$3 or item_key in (select 'task:' || id || ':' || due_on from public.farm_tasks where planned_item_id=$3::uuid) order by 1`,
        [farmId, day, barn],
      )
    ).rows
      .map((row) => row.line)
      .join("; ");
  const plansBarn = (user, day, values = {}) =>
    adds(user, "farm_tasks", { ...plan, plan_id: randomUUID(), title: "Clean: Barn", planned_item_id: barn, due_on: day, ...values });
  const ends = (id, moment, note = null) => as(userB, "update public.farm_tasks set completed_at=$2, note_id=$3 where id=$1", [id, moment, note]);
  check("a barn that was never cleaned is due on its first day", (await stands()) === "2026-12-14", await stands());
  await add(userA, "upkeep_records", { farm_id: farmId, item_id: barn, kind: "done", done_on: "2026-12-14" });
  check("and then two days after the last time", (await stands()) === "2026-12-14 2026-12-16", await stands());
  const [more] = expectOk("it is planned for the 19th as well", await plansBarn(userB, "2026-12-19"));
  check("which is another day", (await toldOn(today)) === "cleaning 2026-12-16; task 2026-12-19", await toldOn(today));
  await as(userB, "update public.farm_tasks set due_on='2026-12-16' where id=$1", [more.id]);
  check("put to the day on which it comes by itself, it is one", (await toldOn(today)) === "task 2026-12-16 cleaning", await toldOn(today));
  check("on that very day too", (await toldOn("2026-12-16")) === "task 2026-12-16 cleaning", await toldOn("2026-12-16"));
  await ends(more.id, "2026-12-15T09:00:00Z");
  check("done by an app of before, the next time is counted from the day it was done", (await stands()) === "2026-12-15 2026-12-17", await stands());
  check("and nothing of the day that is over is asked for", (await toldOn("2026-12-17")) === "cleaning 2026-12-17", await toldOn("2026-12-17"));
  await ends(more.id, "2026-12-14T19:00:00Z");
  check("done on the day of the time before, it is the one after it all the same", (await stands()) === "2026-12-14 2026-12-18", await stands());
  await ends(more.id, null);
  check("taken back, it is as it was", (await stands()) === "2026-12-14 2026-12-16" && (await toldOn(today)) === "task 2026-12-16 cleaning", await stands());
  const press = randomUUID();
  await ends(more.id, "2026-12-16T09:00:00Z", press);
  await add(userB, "upkeep_records", { id: press, farm_id: farmId, item_id: barn, kind: "done", done_on: "2026-12-16" });
  check("done by the app of today, the entry goes by its record", (await stands()) === "2026-12-16 2026-12-18", await stands());
  await as(userB, "update public.upkeep_records set done_on='2026-12-17' where id=$1", [press]);
  check("also once somebody has corrected that", (await stands()) === "2026-12-17 2026-12-19", await stands());
  const [foreignPlan] = expectOk("somebody of another farm plans something that names this barn", await plansBarn(userC, "2026-12-19", { farm_id: elsewhere }));
  check("and puts nothing off here", (await toldOn("2026-12-19")) === "cleaning 2026-12-19", await toldOn("2026-12-19"));
  await as(userC, "update public.farm_tasks set completed_at='2026-12-19T08:00:00Z' where id=$1", [foreignPlan.id]);
  check("nor ends it", (await stands()) === "2026-12-17 2026-12-19", await stands());

  // Whoever notes the work need not have heard that it was planned, and whoever plans it need not have heard that it is done.
  {
    const { id: yard } = await add(userA, "upkeep_items", { farm_id: farmId, kind: "cleaning", name: "Yard", every_days: 2, first_due_on: "2026-12-14" });
    const plansYard = (user, day, values = {}) =>
      adds(user, "farm_tasks", { ...plan, plan_id: randomUUID(), title: "Clean: Yard", planned_item_id: yard, due_on: day, ...values });
    const cleans = (user, day, values = {}) =>
      add(user, "upkeep_records", { farm_id: farmId, item_id: yard, kind: "done", done_on: day, created_at: `${day}T10:00:00Z`, ...values });
    const takesBack = (user, { id }) => as(user, "update public.upkeep_records set deleted_at=now() where id=$1", [id]);
    const nameOf = { [userA]: "A", [userB]: "B" };
    // Who says that a task is done, by which records, or that it is to do.
    const became = async ([{ id }]) => {
      const [row] = (await now.query("select completed_at, completed_by, note_id, also_noted from public.farm_tasks where id=$1", [id])).rows;
      if (row.completed_at === null) return `to do${row.completed_by ?? row.note_id ?? row.also_noted ?? ""}`;
      const others = row.also_noted?.split(" ").map((one) => nameOf[one.split("/")[0]]) ?? [];
      return `done on ${row.completed_at.toISOString().slice(0, 10)} by ${[nameOf[row.completed_by], ...others].join(" and ")}`;
    };
    await cleans(userA, "2026-12-14");
    const first = expectOk("the yard is planned for its day", await plansYard(userA, "2026-12-16", { planned_after: "2026-12-14", notes: "Bring lime" }));
    const byB = await cleans(userB, "2026-12-16");
    check("somebody cleans it who says nothing of the plan: it is done, by them", (await became(first)) === "done on 2026-12-16 by B", await became(first));
    const byA = await cleans(userA, "2026-12-16");
    check("somebody else does the same: it is done by both", (await became(first)) === "done on 2026-12-16 by B and A", await became(first));
    await takesBack(userB, byB);
    check("the first one was wrong: it is done by the other one", (await became(first)) === "done on 2026-12-16 by A", await became(first));
    await takesBack(userB, byA);
    check("and nobody did it, says another person: it is to do again", (await became(first)) === "to do", await became(first));
    // One removes what the other one noted, and takes their own word back after that: a record, or a press on the task alone.
    const removed = [await cleans(userB, "2026-12-16"), await cleans(userA, "2026-12-16")];
    for (const record of removed) await takesBack(userA, record);
    check("nor does a record that is gone say so", (await became(first)) === "to do", await became(first));
    const itsPress = randomUUID();
    await as(userA, "update public.farm_tasks set completed_at='2026-12-16T09:00:00Z', note_id=$2 where id=$1", [first[0].id, itsPress]);
    const beside = await cleans(userB, "2026-12-16");
    check("done on the task and noted of the yard, it is done by both", (await became(first)) === "done on 2026-12-16 by A and B", await became(first));
    await takesBack(userA, beside);
    check("it stays, where somebody removes the record of the other one", (await became(first)).startsWith("done on 2026-12-16 by A"), await became(first));
    await as(userA, "update public.farm_tasks set completed_at=null, my_word=$2 where id=$1", [first[0].id, `back ${itsPress}`]);
    check("until they take their own word back too", (await became(first)) === "to do", await became(first));
    await cleans(userB, "2026-12-17");
    check("a day late it is that one all the same", (await became(first)) === "done on 2026-12-17 by B", await became(first));
    await cleans(userB, "2026-12-19");
    await cleans(userA, "2026-12-19", { created_at: "2026-12-19T11:00:00Z" });
    const late = expectOk(
      "it was planned for the 19th too, which the farm hears of later",
      await plansYard(userA, "2026-12-19", { planned_after: "2026-12-14" }),
    );
    check("it is done by whoever cleaned it, and not by whoever planned it", (await became(late)) === "done on 2026-12-19 by B and A", await became(late));
    const again = expectOk("who knew that plans it once more", await plansYard(userA, "2026-12-19", { planned_after: "2026-12-19" }));
    await cleans(userB, "2026-12-19");
    check("and that is to do, whoever had cleaned it before", (await became(again)) === "to do", await became(again));
    const onTheWay = expectOk("what was done on the phone that planned it", await plansYard(userA, "2026-12-21", { completed_at: "2026-12-21T09:00:00Z" }));
    await cleans(userB, "2026-12-21");
    check("is done by both as well", (await became(onTheWay)) === "done on 2026-12-21 by A and B", await became(onTheWay));
    const far = expectOk("one is planned for a week later", await plansYard(userA, "2026-12-29", { planned_after: "2026-12-21" }));
    await cleans(userB, "2026-12-23");
    check("which no other turn ends", (await became(far)) === "to do", await became(far));
    const { id: pump } = await add(userA, "upkeep_items", { farm_id: farmId, kind: "equipment", name: "Pump" });
    const service = expectOk("a service of a tool that never comes back by itself", await plansYard(userA, "2026-12-16", { planned_item_id: pump }));
    await cleans(userB, "2026-12-16", { item_id: pump });
    check("is done when somebody says so of it", (await became(service)) === "to do", await became(service));
    const alone = { farm_id: farmId, title: "Fence", kind: "general", due_on: "2026-12-25" };
    expectError("no other task says what was known", await adds(userB, "farm_tasks", { ...alone, planned_after: "2026-12-14" }), "check constraint");
    const foreign = expectOk("in another farm", await plansYard(userC, "2026-12-16", { farm_id: elsewhere }));
    check("nothing of it is done by this one", (await became(foreign)) === "to do", await became(foreign));
  }

  // 0047: each note stays --------------------------------------------------------------------------------------------
  const noted = async () =>
    (
      await now.query("select notes, notes_by from public.farm_tasks where planned_item_id=$1 and farm_id=$2 and due_on='2026-12-25' and deleted_at is null", [
        barn,
        farmId,
      ])
    ).rows[0];
  const byEach = async () => JSON.parse((await noted()).notes_by).map(({ by, text }) => `${by === userA ? "A" : by === userB ? "B" : by}: ${text}`);
  const [one] = expectOk("one writes that the mats stay", await plansBarn(userA, "2026-12-25", { notes: "do not move the mats" }));
  expectOk("the other one the opposite, which is a part of that", await plansBarn(userB, "2026-12-25", { notes: "move the mats" }));
  check("both are there, whole, for an app of before as well", (await noted()).notes === "do not move the mats\nmove the mats", JSON.stringify(await noted()));
  check("and it is known who wrote which", (await byEach()).join("; ") === "A: do not move the mats; B: move the mats", (await byEach()).join("; "));
  expectOk("what one of them has written already", await plansBarn(userB, "2026-12-25", { notes: "do not move the mats" }));
  check("is there once", (await byEach()).length === 2);
  await as(userB, "update public.farm_tasks set due_at='15:00' where id=$1", [one.id]);
  check("an hour changes none of them", (await byEach()).length === 2);
  await as(userB, "update public.farm_tasks set notes='The mats stay' where id=$1", [one.id]);
  check("written anew by an app of before, they are one, of whoever did that", (await byEach()).join("; ") === "B: The mats stay", (await byEach()).join("; "));
  await as(userB, "update public.farm_tasks set notes=null where id=$1", [one.id]);
  check("or none", (await noted()).notes === null);
  expectError(
    "no other task says who wrote what",
    await adds(userB, "farm_tasks", {
      farm_id: farmId,
      title: "Fence",
      kind: "general",
      due_on: "2026-12-25",
      notes: "Hello",
      notes_by: '[{"plans":[],"by":null,"text":"Hello"}]',
    }),
    "check constraint",
  );
  const [next] = expectOk(
    "and the next one of a task that comes back",
    await plansBarn(userA, "2026-12-27", { kind: "maintenance", repeat_days: 7, notes: "Oil it" }),
  );
  await ends(next.id, "2026-12-27T08:00:00Z");
  const followed = (await now.query("select notes, notes_by, planned_item_id from public.farm_tasks where id=private.following_id($1)", [next.id])).rows[0];
  check("is a task of its own", followed.notes === "Oil it" && followed.notes_by === null && followed.planned_item_id === null, JSON.stringify(followed));
  await now.close();
}
// The way back: a farm that has used 0032 to 0047 is as 0031 left the database, and can go forward again.
{
  const firstNew = migrationFiles.findIndex((file) => path.basename(file).startsWith("0032_"));
  const lastNew = migrationFiles.findIndex((file) => path.basename(file).startsWith("0047_"));
  const never = await createDatabase(migrationFiles.slice(0, firstNew), projectDefaults.current);
  const used = await createDatabase(migrationFiles.slice(0, lastNew + 1), projectDefaults.current);
  // All that a database is made of, and who may do what with it.
  const structureOf = async (database) => {
    const of = async (sql) => (await database.query(sql)).rows.map((row) => Object.values(row).join(" | "));
    const ours = "n.nspname in ('public', 'private')";
    return {
      columns: await of(
        `select table_schema, table_name, column_name, data_type, numeric_precision, numeric_scale, is_nullable, column_default from information_schema.columns
         where table_schema in ('public', 'private') order by 1, 2, ordinal_position`,
      ),
      constraints: await of(
        `select c.conrelid::regclass, c.conname, pg_get_constraintdef(c.oid) from pg_constraint c join pg_namespace n on n.oid = c.connamespace where ${ours} order by 1, 2`,
      ),
      indexes: await of("select indexdef from pg_indexes where schemaname in ('public', 'private') order by 1"),
      triggers: await of("select tgrelid::regclass, pg_get_triggerdef(oid) from pg_trigger where not tgisinternal order by 1, 2"),
      functions: await of(
        `select pg_get_functiondef(p.oid), p.proacl from pg_proc p join pg_namespace n on n.oid = p.pronamespace where ${ours} and p.prokind = 'f' order by 1`,
      ),
      tables: await of(
        `select c.oid::regclass, c.relacl, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where ${ours} and c.relkind in ('r', 'v') order by 1`,
      ),
      policies: await of("select tablename, policyname, cmd, roles, qual, with_check from pg_policies where schemaname in ('public', 'private') order by 1, 2"),
    };
  };
  const as = async (user, sql, values = []) => {
    const outcome = await asUser(used, user, async () => (await used.query(sql, values)).rows);
    if (!outcome.ok) throw new Error(outcome.error);
    return outcome.result;
  };

  // A farm in which each of the sixteen had something to do.
  const [{ id: farmId }] = await as(userA, "insert into public.farms(name) values ('North') returning id");
  const [{ code }] = await as(userA, "insert into public.farm_invites(farm_id,member_name) values ($1,'Moussa') returning code", [farmId]);
  await as(userB, "select public.accept_farm_invite($1)", [code]);
  const [{ id: hay }] = await as(userA, "insert into public.feed_items(farm_id,name,unit) values ($1,'Hay','kg') returning id", [farmId]);
  const feeding = "aaaaaaaa-0000-8000-8000-000000010001";
  const gives = (user) =>
    as(
      user,
      `insert into public.feed_movements(id,farm_id,feed_item_id,kind,quantity,note_id,noted_with) values ($1,$2,$3,'usage',23,$4,$5) on conflict (id) do nothing`,
      [feeding, farmId, hay, crypto.randomUUID(), feeding],
    );
  await gives(userA);
  await gives(userB);
  const [{ id: task }] = await as(
    userA,
    "insert into public.farm_tasks(farm_id,title,kind,due_on,repeat_days) values ($1,'Fence','general','2026-12-15',7) returning id",
    [farmId],
  );
  await as(userB, "update public.farm_tasks set completed_at='2026-12-15T08:00:00Z', note_id=$2 where id=$1", [task, crypto.randomUUID()]);
  await as(userA, "update public.farm_tasks set my_word=$2 where id=$1", [task, `also ${crypto.randomUUID()}`]);
  const [{ id: ewe }] = await as(userA, "insert into public.sheep(farm_id,tag_number,sex,birth_date) values ($1,'E1','female','2024-01-01') returning id", [
    farmId,
  ]);
  const [{ id: payment }] = await as(
    userA,
    `insert into public.finance_entries(farm_id,kind,category,amount,entered_on,species,sheep_id,sale_terms_id,replaces_id)
     values ($1,'income','animals',20000,'2026-12-10','sheep',$2,$3,null) returning id`,
    [farmId, ewe, crypto.randomUUID()],
  );
  await as(
    userA,
    `insert into public.finance_entries(farm_id,kind,category,amount,entered_on,species,sheep_id,replaces_id) values ($1,'income','other',20000,'2026-12-10','sheep',$2,$3)`,
    [farmId, ewe, payment],
  );
  const [{ id: list }] = await as(
    userA,
    "insert into public.farm_tasks(farm_id,title,kind,species,due_on) values ($1,'Wash','cleaning','sheep','2026-12-15') returning id",
    [farmId],
  );
  const [{ id: line }] = await as(userA, "insert into public.farm_task_animals(task_id,sheep_id,farm_id) values ($1,$2,$3) returning id", [list, ewe, farmId]);
  await as(userA, "update public.farm_tasks set deleted_at=now(), my_word='unbegun' where id=$1", [list]);
  await as(
    userA,
    `insert into public.upkeep_items(farm_id,kind,name,species,flock_group,every_days,from_task_id) values ($1,'washing','Wash','sheep','picked',14,$2)`,
    [farmId, list],
  );
  await as(userB, "update public.farm_task_animals set done_at='2026-12-15T08:00:00Z' where id=$1", [line]);
  // A mating whose day was worked out, a stock that was counted, and one in which nothing was found.
  await as(
    userA,
    `insert into public.sheep_matings(farm_id,ewe_id,mated_on,expected_lambing_on,status,lambed_on,mated_on_estimated) values ($1,$2,'2026-07-10','2026-12-07','lambed','2026-12-07',true)`,
    [farmId, ewe],
  );
  const [{ id: oil }] = await as(userA, "insert into public.upkeep_items(farm_id,kind,name,unit) values ($1,'supply','Oil','L') returning id", [farmId]);
  for (const quantity of [40, 0]) {
    await as(userA, "insert into public.feed_movements(farm_id,feed_item_id,kind,quantity,counted_after) values ($1,$2,'purchase',$3,0)", [
      farmId,
      hay,
      quantity,
    ]);
    await as(userA, "insert into public.upkeep_records(farm_id,item_id,kind,quantity,counted_after) values ($1,$2,'purchase',$3,0)", [farmId, oil, quantity]);
  }
  // A cleaning that was planned from its entry, on two phones, and a care that is told of with its animals.
  const [{ id: shelter }] = await as(userA, "insert into public.upkeep_items(farm_id,kind,name,every_days) values ($1,'cleaning','Shelter A',7) returning id", [
    farmId,
  ]);
  for (const user of [userA, userB]) {
    await as(
      user,
      "insert into public.farm_tasks(farm_id,title,kind,due_on,notes,planned_item_id,planned_act,plan_id) values ($1,'Clean: Shelter A','cleaning','2026-12-17',$3,$2,'done',gen_random_uuid())",
      [farmId, shelter, user === userA ? "Bring lime" : "Use the new brush"],
    );
  }
  await as(
    userA,
    "insert into public.sheep_health_records(farm_id,sheep_id,kind,title,recorded_on,next_due_on) values ($1,$2,'vaccination','PPR','2026-06-15','2026-12-15')",
    [farmId, ewe],
  );
  // A summary that waited for the end of the quiet hours, and was put to a later hour.
  await as(userA, "insert into public.push_tokens(user_id,farm_id,device_id,token,platform,language,app_level) values ($1,$2,'phone','t','android','en',2)", [
    userA,
    farmId,
  ]);
  await as(
    userA,
    "insert into public.notification_preferences(farm_id,user_id,morning_at,quiet_from,quiet_until,time_zone) values ($1,$2,'09:00','08:00','12:00','UTC')",
    [farmId, userA],
  );
  await as(userA, "insert into public.farm_tasks(farm_id,title,kind,due_on) values ($1,'Shear','general','2026-12-15')", [farmId]);
  await used.query("update private.notification_people set looked_at='2026-12-14T09:00:00Z', next_at='2026-12-14T09:00:00Z', slot=null");
  for (const moment of ["2026-12-14T09:01:00Z", "2026-12-15T09:00:00Z"])
    await used.query("select private.notifications_tick($1::timestamptz, '1 hour')", [moment]);
  await as(userA, "update public.notification_preferences set morning_at='20:00' where farm_id=$1", [farmId]);
  await used.query("update private.notification_people set next_at='-infinity' where slot is null");
  await used.query("select private.notifications_tick('2026-12-15T09:05:00Z'::timestamptz, '1 hour')");
  const owed = (await used.query("select 1 from private.notification_people where morning_owed='2026-12-15'")).rows.length;

  const tables = (
    await used.query(
      "select table_schema || '.' || table_name as name from information_schema.tables where table_schema in ('public','private') and table_type='BASE TABLE' order by 1",
    )
  ).rows.map((row) => row.name);
  const goes = [
    ...["note_id", "also_noted", "noted_with", "my_word", "from_task_id", "replaces_id", "urgent", "morning_owed", "evening_owed"],
    ...["mated_on_estimated", "counted_after"],
    ...addedSince0041,
  ];
  const rowsOf = async () => {
    const rows = {};
    for (const table of tables) {
      // What a problem or a choice says of urgency is a column of its own in other tables.
      const without = table === "private.farm_changes" ? goes : goes.filter((column) => column !== "urgent");
      rows[table] = (await used.query(`select (to_jsonb(t) - $1::text[])::text as row from ${table} t order by 1`, [without])).rows.map(({ row }) => row);
    }
    return rows;
  };
  const before = await rowsOf();
  const planned = (await used.query("select notes, deleted_at is null as is_there from public.farm_tasks where planned_item_id is not null order by 2")).rows;
  const toldOf = (await used.query("select count(*)::int as n from public.notifications where animals = $1 and asked_by like $1 || '/%'", [ewe])).rows[0].n;
  const noted = (
    await used.query("select jsonb_array_length(notes_by::jsonb) as n from public.farm_tasks where planned_item_id is not null and deleted_at is null")
  ).rows[0].n;
  check(
    "a farm has used all of them",
    owed === 1 &&
      before["public.sheep_washes"].length === 1 &&
      before["public.finance_entries"].length === 2 &&
      JSON.stringify(planned) === '[{"notes":"Use the new brush","is_there":false},{"notes":"Bring lime\\nUse the new brush","is_there":true}]' &&
      noted === 2 &&
      toldOf > 0,
    JSON.stringify([planned, noted, toldOf]),
  );
  // Only a count of nothing goes: the database of before has no place for it (see the script).
  const ofNothing = (row) => JSON.parse(row).quantity === 0;
  for (const table of ["public.feed_movements", "public.upkeep_records"]) {
    check(`one count of nothing is in ${table}`, before[table].filter(ofNothing).length === 1);
    before[table] = before[table].filter((row) => !ofNothing(row));
  }
  await applyMigration(used, path.join(path.dirname(migrationFiles[0]), "..", "tests", "way-back-to-0031.sql"));
  const after = await rowsOf();
  for (const table of tables) {
    if (JSON.stringify(after[table]) !== JSON.stringify(before[table])) check(`the way back touches no row of ${table}`, false);
  }
  check("the way back touches no row", JSON.stringify(after) === JSON.stringify(before));
  const [there, wanted] = [await structureOf(used), await structureOf(never)];
  for (const [part, lines] of Object.entries(wanted)) {
    const other = there[part].find((one) => !lines.includes(one)) ?? lines.find((one) => !there[part].includes(one));
    check(`the ${part} are those of 0031`, JSON.stringify(there[part]) === JSON.stringify(lines), other?.slice(0, 400));
  }
  await as(userB, "update public.feed_movements set deleted_at=now() where id=$1", [feeding]);
  await as(userA, "insert into public.finance_entries(farm_id,kind,category,amount,entered_on) values ($1,'income','milk',500,'2026-12-16')", [farmId]);
  await used.query("select private.notifications_tick('2026-12-16T07:00:00Z'::timestamptz, '1 hour')");
  check("an app of before goes on, and so does the run of each minute", (await used.query("select * from private.notification_failures")).rows.length === 0);
  for (const file of migrationFiles.slice(firstNew, lastNew + 1)) await applyMigration(used, file);
  const whole = await createDatabase(migrationFiles.slice(0, lastNew + 1), projectDefaults.current);
  check("and the sixteen go over it once more", JSON.stringify(await structureOf(used)) === JSON.stringify(await structureOf(whole)));
  for (const one of [never, used, whole]) await one.close();
}
await db.close();
console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
