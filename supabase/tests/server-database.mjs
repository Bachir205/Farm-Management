// The server's database for the tests: a throwaway in-memory Postgres (PGlite)
// with what a Supabase project provides, then the migrations of this folder.
import { PGlite } from "@electric-sql/pglite";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
export const migrationsFolder = path.resolve(here, "..", "migrations");

// Every migration file, in the order a project applies them.
export function listMigrationFiles() {
  return readdirSync(migrationsFolder)
    .filter((fileName) => fileName.endsWith(".sql"))
    .sort()
    .map((fileName) => path.join(migrationsFolder, fileName));
}

// Minimal stand-in for what a Supabase project provides before migrations run.
const supabaseBootstrapSql = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;

  -- Only the parts of Supabase Storage used by the photo policies.
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (bucket_id text, name text, primary key (bucket_id, name));
  create function storage.foldername(path text) returns text[] language sql immutable as $$
    select (string_to_array(path, '/'))[1:array_length(string_to_array(path, '/'),1)-1]
  $$;
  alter table storage.objects enable row level security;
  grant usage on schema storage to authenticated;
  grant select, insert, update, delete on storage.objects to authenticated;
  grant execute on function storage.foldername(text) to authenticated;

  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;

  grant usage on schema public to anon, authenticated, service_role;
`;

// What the API roles receive on every new object of the public schema depends
// on the project. The migrations must end with the same access in every case.
const olderDefaultsSql = `
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;
export const projectDefaults = {
  // Supabase since 2026: a new table is closed to the API until a migration
  // grants access. These are the statements the dashboard runs on a project.
  current: `${olderDefaultsSql}
    alter default privileges in schema public
      revoke select, insert, update, delete on tables from anon, authenticated, service_role;
    alter default privileges in schema public
      revoke usage, select on sequences from anon, authenticated, service_role;
  `,
  // Older projects, or "Automatically expose new tables" ticked at creation:
  // every role gets everything on a new table.
  older: olderDefaultsSql,
  // Nothing at all, not even Postgres' own rule that anyone may call a new function.
  bare: "alter default privileges revoke execute on functions from public;",
};

export const userA = "aaaaaaaa-0000-4000-8000-000000000001";
export const userB = "bbbbbbbb-0000-4000-8000-000000000002";
export const userC = "cccccccc-0000-4000-8000-000000000003";
export const userD = "dddddddd-0000-4000-8000-000000000004";

// The statements of a migration, one by one. A semicolon inside a comment, a
// string, a quoted name or the body of a function does not end a statement.
export function splitStatements(sql) {
  const statements = [];
  let start = 0;
  let at = 0;
  let hasCode = false;
  const skipTo = (end, from) => {
    const found = sql.indexOf(end, from);
    if (found < 0) throw new Error(`Unfinished ${end} in a migration`);
    return found + end.length;
  };
  while (at < sql.length) {
    const rest = sql.slice(at, at + 80);
    const dollarTag = /^\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$/.exec(rest)?.[0];
    if (rest.startsWith("--")) {
      const lineEnd = sql.indexOf("\n", at);
      at = lineEnd < 0 ? sql.length : lineEnd + 1;
    } else if (rest.startsWith("/*")) {
      at = skipTo("*/", at + 2);
    } else if (dollarTag) {
      hasCode = true;
      at = skipTo(dollarTag, at + dollarTag.length);
    } else if (rest[0] === "'" || rest[0] === '"') {
      hasCode = true;
      at = skipTo(rest[0], at + 1);
    } else if (rest[0] === ";") {
      if (hasCode) statements.push(sql.slice(start, at + 1).trim());
      at += 1;
      start = at;
      hasCode = false;
    } else {
      if (/\S/.test(rest[0])) hasCode = true;
      at += 1;
    }
  }
  if (hasCode) statements.push(sql.slice(start).trim());
  return statements;
}

// Applies a migration the way `supabase db push` does on the hosted project:
// each statement on its own, with no transaction around the file. One that has
// to go through whole says so itself with begin and commit. When a statement is
// refused, the tool hangs up, and that takes back what was not committed.
export async function applyMigration(db, migrationFile) {
  try {
    for (const statement of splitStatements(readFileSync(migrationFile, "utf8"))) await db.exec(statement);
  } catch (error) {
    await db.exec("rollback");
    throw error;
  }
}

export async function createDatabase(migrationFiles, defaultsSql) {
  const db = new PGlite();
  await db.exec(supabaseBootstrapSql);
  await db.exec(defaultsSql);
  for (const migrationFile of migrationFiles) {
    await applyMigration(db, migrationFile);
  }
  await db.query("insert into auth.users (id, email) values ($1, 'a@test'), ($2, 'b@test'), ($3, 'c@test'), ($4, 'd@test')", [userA, userB, userC, userD]);
  return db;
}

// Runs the work inside one transaction as a signed-in user (or as anon), like one API request.
// When the database refuses, `code` is the code of the rule that said no.
export async function asRole(db, role, userId, work) {
  await db.exec("begin");
  try {
    await db.exec(`set local role ${role}`);
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
    const result = await work(db);
    await db.exec("commit");
    return { ok: true, result };
  } catch (error) {
    try {
      await db.exec("rollback");
    } catch {
      // The transaction already ended when the commit failed.
    }
    return { ok: false, error: error.message, code: error.code };
  }
}
export const asUser = (db, userId, work) => asRole(db, "authenticated", userId, work);
