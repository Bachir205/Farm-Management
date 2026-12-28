// A whole Supabase on this computer, for the tests that need a real one:
// PostgreSQL answering several people at the same moment, behind the API the
// app talks to. (The other tests use a Postgres in memory, which finishes one
// transaction before it begins the next.)
//
// It has its own folder, .preview/local-server, which git ignores and which is
// not linked to any project. Nothing here reads the .env of the app, and an
// address that is not on this computer is refused. It needs Docker, and stays
// on when the tests are over. To turn it off:
//   npx supabase stop --workdir .preview/local-server
import { AsyncLocalStorage } from "node:async_hooks";
import { Buffer } from "node:buffer";
import { spawn, spawnSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createClient } from "@supabase/supabase-js";

import { listMigrationFiles } from "./server-database.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const folder = path.join(root, ".preview", "local-server");
const project = "farm-management-local";
const container = `supabase_db_${project}`;

const settings = `# A server on this computer for tests with made-up animals.
# It is not linked to any hosted project, and nothing here can send a notification.
project_id = "${project}"

[api]
enabled = true
port = 54321

[db]
port = 54322
shadow_port = 54320
major_version = 17

[db.seed]
enabled = false

[realtime]
enabled = false

[studio]
enabled = false

[local_smtp]
enabled = false

[analytics]
enabled = false

[edge_runtime]
enabled = false

[storage]
enabled = true

[auth]
enabled = true
site_url = "http://127.0.0.1:8083"

[auth.email]
enable_confirmations = false

[auth.rate_limit]
sign_in_sign_ups = 1000
token_refresh = 1000
`;
const notNeeded = "realtime,imgproxy,mailpit,postgres-meta,studio,logflare,vector,supavisor,edge-runtime";

// --- The programs ----------------------------------------------------------------------
// They get this process's surroundings without anything about a hosted
// project, and with the places where Docker Desktop leaves its own commands.
function surroundings() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith("SUPABASE_")));
  const pathName = Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  const dockerDesktop = [
    path.join(process.env.LOCALAPPDATA ?? "", "Programs", "DockerDesktop", "resources", "bin"),
    path.join(process.env.ProgramFiles ?? "", "Docker", "Docker", "resources", "bin"),
  ];
  env[pathName] = [env[pathName], ...dockerDesktop.filter((place) => existsSync(place))].filter(Boolean).join(path.delimiter);
  return env;
}
const env = surroundings();

function run(program, words) {
  const answer = spawnSync(program, words, { cwd: folder, env, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  return { ok: answer.status === 0, said: answer.stdout ?? "", trouble: answer.error?.message ?? answer.stderr ?? "" };
}
// What it says is never shown when it goes well: it includes the keys.
const supabaseTool = (...words) => run(process.execPath, [path.join(root, "node_modules", "supabase", "dist", "supabase.js"), ...words, "--workdir", folder]);
const lastLines = (text) => text.trim().split("\n").slice(-6).join("\n");

// --- The server ------------------------------------------------------------------------
const versionOf = (file) => path.basename(file).split("_")[0];

// Copies what the project needs into its folder.
function fillFolder() {
  const migrations = path.join(folder, "supabase", "migrations");
  mkdirSync(migrations, { recursive: true });
  const settingsFile = path.join(folder, "supabase", "config.toml");
  if (!existsSync(settingsFile)) writeFileSync(settingsFile, settings);
  for (const file of listMigrationFiles()) writeFileSync(path.join(migrations, path.basename(file)), readFileSync(file));
}

// Where it is and its keys, or nothing when it is off.
function whereItIs() {
  const { ok, said } = supabaseTool("status", "-o", "env");
  if (!ok) return null;
  const found = Object.fromEntries([...said.matchAll(/^([A-Z_0-9]+)="?(.*?)"?\r?$/gm)].map(([, name, value]) => [name, value]));
  for (const address of [found.API_URL, found.DB_URL]) {
    if (!address || !["127.0.0.1", "localhost"].includes(new URL(address).hostname)) {
      throw new Error("The tests only use a server on this computer.");
    }
  }
  return found;
}

function turnOn() {
  if (!run("docker", ["info", "--format", "{{.ServerVersion}}"]).ok) {
    throw new Error("Docker is not running. Start Docker Desktop, wait until it says it is running, then try again.");
  }
  const found = whereItIs();
  if (found) return found;
  const started = supabaseTool("start", "--exclude", notNeeded);
  if (!started.ok) throw new Error(`The server did not start.\n${lastLines(started.trouble)}`);
  return whereItIs();
}

// The server keeps the text of each migration it was given, cut into its
// statements: a file that was edited since is told by its words.
const wordsOf = (text) => text.replace(/[\s;]+/g, "");
async function applyWhatIsMissing(session) {
  const readApplied = async () => {
    const { rows } = await session.query("select version, array_to_string(statements, '') as text from supabase_migrations.schema_migrations");
    return new Map(rows.map((row) => [row.version, wordsOf(row.text)]));
  };
  const missingFrom = (applied) => listMigrationFiles().filter((file) => !applied.has(versionOf(file)));
  const applied = await readApplied();
  const changed = listMigrationFiles().filter((file) => applied.has(versionOf(file)) && applied.get(versionOf(file)) !== wordsOf(readFileSync(file, "utf8")));
  if (changed.length > 0) {
    throw new Error(
      `Applied here with another text: ${changed.map((file) => path.basename(file)).join(", ")}. ` +
        "This removes the made-up data of this server and applies every migration again:\n" +
        "npx supabase db reset --local --workdir .preview/local-server",
    );
  }
  if (missingFrom(applied).length === 0) return;
  const went = supabaseTool("migration", "up", "--local");
  if (!went.ok || missingFrom(await readApplied()).length > 0) throw new Error(`A migration was not applied.\n${lastLines(went.trouble)}`);
}

// --- A connection of the administrator ---------------------------------------------------
// It is kept open, so what it begins holds its rows until it ends it, as the
// request of a phone does while the server works on it.
export function openSession() {
  const psql = ["psql", "-X", "-q", "-A", "-t", "-w", "-h", "127.0.0.1", "-U", "postgres", "-d", "postgres"];
  const child = spawn("docker", ["exec", "-i", "-e", "PGCLIENTENCODING=UTF8", container, ...psql], { env, windowsHide: true });
  let said = "";
  let trouble = "";
  let look = () => {};
  child.stdout.setEncoding("utf8").on("data", (text) => {
    said += text;
    look();
  });
  child.stderr.setEncoding("utf8").on("data", (text) => {
    trouble += text;
    look();
  });
  const over = new Promise((resolve) => {
    child.on("error", (error) => {
      trouble += error.message;
      resolve();
    });
    child.on("close", resolve);
  });
  child.stdin.on("error", () => {});

  // One statement at a time. psql repeats a mark on both its outputs when it is
  // done with the statement, and that is how its answer is known to be whole.
  async function ask(sql) {
    const mark = `done-${randomUUID()}`;
    said = "";
    trouble = "";
    let timer;
    const answered = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`No answer to: ${sql}`)), 20000);
      look = () => {
        if (said.includes(mark) && trouble.includes(mark)) resolve();
      };
      over.then(() => reject(new Error(`The connection is closed. ${lastLines(trouble)}`)));
    });
    child.stdin.write(`${sql.trim().replace(/;$/, "")};\n\\echo ${mark}\n\\warn ${mark}\n`);
    try {
      await answered;
    } finally {
      clearTimeout(timer);
      look = () => {};
    }
    const refused = trouble.slice(0, trouble.indexOf(mark)).trim();
    if (refused) {
      const [, code, message] = /ERROR:\s+(?:([0-9A-Z]{5}): )?(.*)/.exec(refused) ?? [];
      throw Object.assign(new Error(message ?? refused), { code });
    }
    return said.slice(0, said.indexOf(mark)).trim();
  }
  let last = ask("\\set VERBOSITY verbose\nset client_min_messages = warning");
  const inTurn = (sql) => {
    const next = last.then(() => ask(sql));
    last = next.catch(() => {});
    return next;
  };

  return {
    exec: inTurn,
    // The rows a statement gives, with the values the API writes.
    async query(sql) {
      const answer = await inTurn(`with answer as (${sql.trim().replace(/;$/, "")}) select coalesce(json_agg(answer), '[]'::json) from answer`);
      return { rows: JSON.parse(answer) };
    },
    async close() {
      child.stdin.end("\\q\n");
      await over;
    },
  };
}

// --- The people ----------------------------------------------------------------------------
const signedIn = new AsyncLocalStorage();

// One client serves everybody, as on the phone where it belongs to who is
// signed in: a request goes out with the session of the person it is made for.
// The app's own modules find it here, see `resolve` below.
export let supabase;

const asText = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
function sessionOf(user, secret) {
  // Without anybody the request goes out signed out, and the server says no.
  if (!user) return null;
  const now = Math.floor(Date.now() / 1000);
  const said = `${asText({ alg: "HS256", typ: "JWT" })}.${asText({ sub: user, role: "authenticated", aud: "authenticated", iat: now, exp: now + 3600 })}`;
  return `${said}.${createHmac("sha256", secret).update(said).digest("base64url")}`;
}

// The connection between this computer and Docker breaks now and then. What
// only reads is asked again. A change that gets no answer is for the app to
// find out about, and so is an answer that it no longer waits for.
async function fetchFromDocker(address, request = {}) {
  try {
    return await fetch(address, request);
  } catch (error) {
    if (request.signal?.aborted || (request.method ?? "GET") !== "GET") throw error;
    console.warn(`A reading is asked again: ${error.cause?.code ?? error.message}`);
    return fetch(address, request);
  }
}

// The way that a test gives a phone to the server (see `requestsOver`): it is
// handed each request, and answers it in place of the server or lets it go.
const ways = new AsyncLocalStorage();
function fetchOnItsWay(address, request = {}) {
  const way = ways.getStore();
  return way ? way((signal = request.signal) => fetch(address, { ...request, signal })) : fetchFromDocker(address, request);
}

// The app's files name each other the way its bundler reads them. Only its
// client is replaced, by the one above.
const sourceFile = (...parts) => pathToFileURL(path.join(root, "src", ...parts)).href;
const readAsTheBundler = {
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/lib/supabase/client") return nextResolve(import.meta.url, context);
    if (specifier.startsWith("@/")) return nextResolve(sourceFile(`${specifier.slice(2)}.ts`), context);
    if (/^\.\.?\//.test(specifier) && context.parentURL?.startsWith("file:") && !path.extname(specifier)) {
      const file = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(file)) return nextResolve(file.href, context);
    }
    return nextResolve(specifier, context);
  },
};

// One of the programs, without holding up the phones of this process.
const runBeside = (program, words) =>
  new Promise((resolve, reject) => {
    const child = spawn(program, words, { env, windowsHide: true, stdio: "ignore" });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`"${program} ${words.join(" ")}" did not work.`))));
  });

// Turns the server on if it is off, with every migration, and gives the ways to use it.
export async function openServer() {
  fillFolder();
  const place = turnOn();
  let administrator = openSession();
  try {
    await applyWhatIsMissing(administrator);
    // Here the tests say when a minute has passed. The scheduler would write to the people of a farm in the middle of one.
    await administrator.exec("select cron.alter_job(jobid, active := false) from cron.job where jobname in ('notifications', 'notifications-clean')");
  } catch (error) {
    await administrator.close();
    throw error;
  }
  supabase = createClient(place.API_URL, place.ANON_KEY, {
    accessToken: async () => sessionOf(signedIn.getStore(), place.JWT_SECRET),
    global: { fetch: fetchOnItsWay },
  });
  registerHooks(readAsTheBundler);
  const requestsFile = sourceFile("lib", "sync", "server-requests.ts");
  const { fetchPageFromServer, sendChangeToServer } = await import(requestsFile);

  const accounts = [];
  const listed = (ids) => ids.map((id) => `'${id}'`).join(", ");
  return {
    query: (sql) => administrator.query(sql),
    exec: (sql) => administrator.exec(sql),

    // Ends the database in the middle of its work, as a crash does.
    killDatabase: () => runBeside("docker", ["kill", container]),
    // It then puts itself in order from its own journal. The connections of before are gone.
    async startDatabase() {
      await runBeside("docker", ["start", container]);
      const until = Date.now() + 60000;
      for (;;) {
        await administrator.close();
        administrator = openSession();
        try {
          await administrator.exec("select 1");
          return;
        } catch (error) {
          if (Date.now() > until) throw error;
          await sleep(300);
        }
      }
    },

    async newAccount() {
      const id = randomUUID();
      await administrator.exec(`insert into auth.users (id, email) values ('${id}', '${id}@farm.test')`);
      accounts.push(id);
      return id;
    },

    // What a person asks of the API beside the sync. An answer that says no is given back too.
    as: (user, request) => signedIn.run(user, async () => await request(supabase)),

    // The two ways the sync of this person's phone reaches the server.
    requestsOf: (user) => ({
      fetchPage: (request) => signedIn.run(user, () => fetchPageFromServer(request)),
      sendChange: (request) => signedIn.run(user, () => sendChangeToServer(request)),
    }),

    // The same for a phone with a connection of its own, played by `way`. The
    // app remembers when it last heard from the server, so each such phone has
    // that part of the app to itself.
    async requestsOver(user, way) {
      const own = await import(`${requestsFile}?phone=${randomUUID()}`);
      const travels = (send) => signedIn.run(user, () => ways.run(way, send));
      return {
        fetchPage: (request) => travels(() => own.fetchPageFromServer(request)),
        sendChange: (request) => travels(() => own.sendChangeToServer(request)),
      };
    },

    // Takes away the farms and the accounts made here, and nothing else.
    async close() {
      if (accounts.length > 0) {
        await administrator.exec(`delete from public.farms where owner_id in (${listed(accounts)})`);
        await administrator.exec(`delete from auth.users where id in (${listed(accounts)})`);
      }
      await administrator.close();
    },
  };
}
