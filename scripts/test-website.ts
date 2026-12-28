// Sets up the free test website's database with made-up data. See docs/TEST-WEBSITE.md.
// "prepare" builds the files on this computer. "load" sends them to a new Supabase project and asks for its password.
// Secrets stay in .local, which Git ignores, and are never printed.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { pgTool } from "./pg-tools.ts";

const root = resolve(import.meta.dirname, "..");
const folder = join(root, ".local", "test-website");
const files = {
  secrets: join(folder, "secrets.json"),
  data: join(folder, "data.sql"),
  link: join(folder, "link-staff.sql"),
  load: join(folder, "load.sql"),
  render: join(folder, "render-values.txt"),
};
type Secrets = { encryptionKeys: string; runtimePassword: string };

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function prepare() {
  mkdirSync(folder, { recursive: true });
  // Keep the first key and password. Data already online cannot be read with a new key.
  const secrets: Secrets = existsSync(files.secrets) ? JSON.parse(readFileSync(files.secrets, "utf8")) : {
    encryptionKeys: "1:" + randomBytes(32).toString("base64"),
    runtimePassword: randomBytes(24).toString("hex"),
  };
  writeFileSync(files.secrets, JSON.stringify(secrets), { mode: 0o600 });

  process.env.DATA_ENCRYPTION_KEYS = secrets.encryptionKeys;
  const { removeOwnDatabase } = await import("./use-own-database.ts");
  try {
    await import("../src/api/db/seed-demo.ts");
    const url = new URL(process.env.DATABASE_URL!);
    const password = decodeURIComponent(url.password);
    url.password = "";
    const dump = spawnSync(pgTool("pg_dump"), ["--data-only", "--no-owner", "--no-privileges",
      "--table=ops.*", "--table=phase0.walkthroughs", "--exclude-table=ops.demo_sessions", url.href], {
      env: { ...process.env, PGPASSWORD: password }, encoding: "utf8", maxBuffer: 512 * 1024 * 1024,
    });
    if (dump.status !== 0) throw new Error("The made-up data could not be copied. " + (dump.stderr ?? ""));
    writeFileSync(files.data, `\\set ON_ERROR_STOP on
BEGIN;
-- Load rows as they are. Triggers would post them a second time.
SET LOCAL session_replication_role = replica;
DO $clear$
DECLARE names text;
BEGIN
  SELECT string_agg(format('%I.%I', schemaname, tablename), ', ') INTO names FROM pg_tables
    WHERE schemaname = 'ops' OR (schemaname = 'phase0' AND tablename = 'walkthroughs');
  EXECUTE 'TRUNCATE ' || names;
END;
$clear$;
${dump.stdout}
COMMIT;
RESET search_path;
ALTER ROLE optical_runtime LOGIN PASSWORD '${secrets.runtimePassword}';
SET client_min_messages = error;
ANALYZE;
RESET client_min_messages;
`, { mode: 0o600 });
  } finally {
    await removeOwnDatabase();
  }
  writeFileSync(files.link, `\\set ON_ERROR_STOP on
BEGIN;
UPDATE ops.staff s SET provider = 'supabase', subject = u.id::text
FROM (VALUES ('Demo Owner', :'owner'), ('Demo Counter Staff', :'counter'), ('Demo Optometrist', :'optometrist')) AS chosen(name, email)
JOIN auth.users u ON lower(u.email) = lower(chosen.email)
WHERE s.name = chosen.name;
COMMIT;
`);
  writeFileSync(files.load, `\\set ON_ERROR_STOP on
SELECT count(*) = 3 AS found FROM auth.users WHERE lower(email) IN (lower(:'owner'), lower(:'counter'), lower(:'optometrist')) \\gset
\\if :found
\\else
  DO $stop$ BEGIN RAISE EXCEPTION 'Create the three accounts under Authentication, Users first. Nothing was changed.'; END $stop$;
\\endif
SELECT to_regnamespace('ops') IS NOT NULL AS installed \\gset
\\if :installed
  \\echo 'The tables are already there.'
\\else
  \\i '${join(root, "db", "supabase-bootstrap.sql").replaceAll("\\", "/")}'
\\endif
SELECT count(*) = 0 AS empty FROM ops.staff \\gset
\\if :empty
  \\i '${files.data.replaceAll("\\", "/")}'
\\endif
\\i '${files.link.replaceAll("\\", "/")}'
SELECT count(*) = 3 AS linked FROM ops.staff WHERE provider = 'supabase' \\gset
\\if :linked
\\else
  DO $stop$ BEGIN RAISE EXCEPTION 'The accounts were not linked.'; END $stop$;
\\endif
`);
  console.log("The made-up data is ready in .local/test-website. Next: npm run test-website:load");
}

async function load() {
  if (!existsSync(files.data) || !existsSync(files.secrets)) fail("Run npm run test-website:prepare first.");
  const secrets: Secrets = JSON.parse(readFileSync(files.secrets, "utf8"));
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const lines = prompt[Symbol.asyncIterator]();
  async function ask(question: string) {
    process.stdout.write(question + "\n> ");
    return String((await lines.next()).value ?? "").trim();
  }
  let url: URL;
  try {
    url = new URL((await ask("Session pooler connection string from Supabase (leave [YOUR-PASSWORD] as it is)")).replace("[YOUR-PASSWORD]", ""));
  } catch {
    fail("That is not a connection string. Copy it from Connect, Session pooler.");
  }
  const reference = /^postgres\.([a-z0-9]+)$/.exec(decodeURIComponent(url.username))?.[1];
  if (!reference || url.port !== "5432" || !/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname)) {
    fail("Use the Session pooler string. It ends with pooler.supabase.com:5432/postgres.");
  }
  if (url.password) fail("Leave the password out. You will be asked for it separately.");
  const certificate = resolve((await ask("Path of the Supabase certificate you downloaded")).replace(/^"|"$/g, ""));
  if (!existsSync(certificate)) fail("That certificate file was not found.");
  const emails = {
    owner: await ask("Email of the test owner account"),
    counter: await ask("Email of the test counter staff account"),
    optometrist: await ask("Email of the test optometrist account"),
  };
  prompt.close();
  if (new Set(Object.values(emails).map((email) => email.toLowerCase())).size !== 3 || Object.values(emails).some((email) => !email.includes("@"))) {
    fail("Use three different email addresses.");
  }

  console.log("Type the Supabase database password when asked. Nothing appears as you type.");
  const result = spawnSync(pgTool("psql"), ["-X", "-q", "-o", process.platform === "win32" ? "NUL" : "/dev/null", "-W",
    "-v", "owner=" + emails.owner, "-v", "counter=" + emails.counter, "-v", "optometrist=" + emails.optometrist,
    "-f", files.load, `host=${url.hostname} port=5432 user=postgres.${reference} dbname=postgres sslmode=verify-full connect_timeout=15`], {
    env: { ...process.env, PGPASSWORD: "", PGSSLROOTCERT: certificate, PGCLIENTENCODING: "UTF8" }, stdio: "inherit",
  });
  if (result.status !== 0) fail("The database was not fully set up. Read the message above.");
  writeFileSync(files.render, [
    `DATABASE_URL=postgresql://optical_runtime.${reference}:${secrets.runtimePassword}@${url.hostname}:5432/postgres`,
    `DATA_ENCRYPTION_KEYS=${secrets.encryptionKeys}`,
    `SUPABASE_URL=https://${reference}.supabase.co`,
    "",
  ].join("\n"), { mode: 0o600 });
  console.log("Done. The values to paste into Render are in .local/test-website/render-values.txt. Keep that file private.");
}

if (process.argv[2] === "prepare") await prepare();
else if (process.argv[2] === "load") await load();
else fail("Use prepare or load.");
