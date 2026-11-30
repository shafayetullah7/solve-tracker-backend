import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const mode = process.argv[2];
const confirmation = process.argv.slice(3).find(arg => arg.startsWith('--confirm='))?.slice(10);
const expectedConfirmation = mode === 'generate'
  ? 'REPLACE_MIGRATION_HISTORY'
  : mode === 'reset' ? 'RESET_DEV_DATABASE' : mode === 'all'
    ? 'REBUILD_DEV_DATABASE_AND_MIGRATIONS' : undefined;

if (!expectedConfirmation) {
  console.error('Usage: pnpm db:generate:fresh --confirm=REPLACE_MIGRATION_HISTORY');
  console.error('   or: pnpm db:reset:docker --confirm=RESET_DEV_DATABASE');
  console.error('   or: pnpm db:redo:docker --confirm=REBUILD_DEV_DATABASE_AND_MIGRATIONS');
  process.exit(2);
}
if (confirmation !== expectedConfirmation) {
  console.error('DESTRUCTIVE operation refused. Re-run with --confirm=' + expectedConfirmation);
  process.exit(2);
}
if (process.env.NODE_ENV === 'production' || process.env.CI === 'true') {
  throw new Error('Refusing to rebuild migrations or reset a database in production/CI.');
}

function run(command, args, options = {}) {
  execFileSync(command, args, { cwd: root, stdio: 'inherit', ...options });
}
function docker(args) { run('docker', ['compose', ...args]); }

function validateDockerDatabase() {
  const databaseName = process.env.POSTGRES_DB;
  const url = process.env.DOCKER_DATABASE_URL;
  if (!databaseName || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(databaseName)) {
    throw new Error('POSTGRES_DB must be set to a simple PostgreSQL database name.');
  }
  if (!url) throw new Error('DOCKER_DATABASE_URL must be set.');
  const parsed = new URL(url);
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) ||
      parsed.hostname !== 'postgres' ||
      decodeURIComponent(parsed.pathname.slice(1)) !== databaseName) {
    throw new Error('DOCKER_DATABASE_URL must target the Compose postgres service and POSTGRES_DB.');
  }
  if (['postgres', 'template0', 'template1'].includes(databaseName)) {
    throw new Error('Refusing to reset a PostgreSQL system/maintenance database.');
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Cannot reset a production database.');
  }
  return databaseName;
}

async function regenerate() {
  const backupBase = resolve(root, '.temp', 'drizzle-rebuild-backups');
  await mkdir(backupBase, { recursive: true });
  const temp = await mkdtemp(resolve(root, '.temp', 'drizzle-rebuild-'));
  const stage = join(temp, 'new');
  const configFile = join(temp, 'drizzle.config.ts');
  await mkdir(stage);
  // Only the official Drizzle Kit generates migration.sql and snapshot.json.
  // A separate output folder makes it generate a full initial schema diff.
  await writeFile(configFile, [
    "import { defineConfig } from 'drizzle-kit';",
    "export default defineConfig({",
    "  dialect: 'postgresql',",
    "  schema: './src/database/schema/index.ts',",
    "  out: " + JSON.stringify(stage) + ",",
    "});",
    "",
  ].join('\n'));
  try {
    run('pnpm', ['exec', 'drizzle-kit', 'generate', '--config=' + configFile,
      '--name=initial']);
    const entries = (await readdir(stage, { withFileTypes: true }))
      .filter(entry => entry.isDirectory());
    if (entries.length !== 1) {
      throw new Error('Expected exactly one initial migration, got ' + entries.length);
    }
    const migrationFolder = join(stage, entries[0].name);
    const sql = await readFile(join(migrationFolder, 'migration.sql'), 'utf8');
    const snapshot = JSON.parse(await readFile(join(migrationFolder, 'snapshot.json'), 'utf8'));
    if (!sql.trim() || !snapshot || snapshot.version !== '9') {
      throw new Error('Generated initial migration or rc.5 snapshot is invalid.');
    }
    if (!/CREATE TABLE/i.test(sql)) {
      throw new Error('Fresh baseline did not contain table creation SQL.');
    }
    const previous = resolve(root, 'drizzle');
    const backup = join(backupBase, Date.now().toString() + '-' + process.pid);
    await rename(previous, backup);
    try {
      await rename(stage, previous);
      run('pnpm', ['db:check']);
    } catch (error) {
      await rm(previous, { recursive: true, force: true });
      await rename(backup, previous);
      throw error;
    }
    console.log('\nFresh Drizzle-generated baseline installed at drizzle/.');
    console.log('Previous migration history backed up at ' + backup);
    console.log('Review the Git diff before committing. This history must not replace');
    console.log('migrations already used by other databases/environments.');
    return backup;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

function resetDockerDatabase() {
  const name = validateDockerDatabase();
  console.log('Resetting PostgreSQL schemas public and drizzle in Docker database: ' + name);
  docker(['up', '-d', '--wait', 'postgres']);
  // Run SQL inside the postgres container, never against a host .env URL.
  // Both app schema and Drizzle migration journal are intentionally reset.
  const sql = 'DROP SCHEMA IF EXISTS public CASCADE; ' +
    'DROP SCHEMA IF EXISTS drizzle CASCADE; ' +
    'CREATE SCHEMA public;';
  docker(['exec', '-T', 'postgres', 'sh', '-ec',
    'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"',
    'sh', sql]);
  console.log('Database schemas reset; applying the committed migration chain.');
  // A one-off backend container also works when the dev backend is stopped.
  docker(['run', '--rm', '-T', 'backend', 'pnpm', 'db:migrate']);
}

if (mode === 'generate') {
  await regenerate();
} else if (mode === 'reset') {
  resetDockerDatabase();
} else {
  validateDockerDatabase(); // Fail before changing Git files if Docker env is invalid.
  await regenerate();
  resetDockerDatabase();
}
