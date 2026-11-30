import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';

/**
 * Read-only readiness gate. Does not install packages, build code, migrate a
 * database, or enable uploads. Intentionally fails until release prerequisites
 * have been completed and checked by an operator.
 */
const root = resolve(import.meta.dirname, '..');
const file = (relative) => readFile(resolve(root, relative), 'utf8');
const problems = [];
const note = (ok, message) => {
  if (!ok) problems.push(message);
};
const manifest = JSON.parse(await file('package.json'));
const lock = await file('pnpm-lock.yaml');
const sharpVersion = manifest.dependencies?.sharp;
note(typeof sharpVersion === 'string' && /^\d+\.\d+\.\d+$/.test(sharpVersion),
  'Pin sharp to an exact semver in package.json (not a range).');
if (sharpVersion) {
  note(lock.includes(`sharp@${sharpVersion}`) &&
    lock.includes(`sharp:\n        specifier: ${sharpVersion}`),
  'pnpm-lock.yaml must contain the exact matching Sharp dependency and resolution.');
}
const migrations = [
  'drizzle/20261130230000_learning_image_assets/migration.sql',
  'drizzle/20261130240000_learning_image_blocks/migration.sql',
  'drizzle/20261130250000_learning_image_deletion/migration.sql',
  'drizzle/20261130260000_learning_image_cleanup_outbox/migration.sql',
  'drizzle/20261130270000_learning_image_upload_idempotency/migration.sql',
];
for (const path of migrations) {
  try {
    const entry = await stat(resolve(root, path));
    note(entry.isFile() && entry.size > 0, `Missing or empty image migration: ${path}`);
  } catch {
    note(false, `Missing image migration: ${path}`);
  }
}
const env = process.env;
note(env.LEARNING_IMAGE_UPLOAD_ENABLED !== 'true',
  'Do not run readiness checks with image uploading enabled.');
note(env.LEARNING_IMAGE_DECODER !== 'sharp',
  'Do not activate Sharp until pinned binaries and native fixtures are verified.');
// These are manual release certifications; never infer them from a file name.
  for (const [flag, label] of [
    ['LEARNING_IMAGE_MIGRATIONS_VERIFIED', 'Test database migrations, triggers and rollback'],
    ['LEARNING_IMAGE_NATIVE_FIXTURES_VERIFIED', 'Real-file Sharp decode and metadata stripping'],
    ['LEARNING_IMAGE_HTTP_VERIFIED', 'Authenticated multipart, CSRF, quotas, and ownership'],
    ['LEARNING_IMAGE_STORAGE_VERIFIED', 'Persistent private volume, backup and cleanup'],
    ['LEARNING_IMAGE_TYPES_VERIFIED', 'Generated OpenAPI and frontend type compatibility'],
  ]) note(env[flag] === 'true', `Pending operator verification: ${label} (${flag})`);
console.log(JSON.stringify({
  ready: problems.length === 0,
  sharpPinned: Boolean(sharpVersion && /^\d+\.\d+\.\d+$/.test(sharpVersion)),
  migrationFiles: migrations.length,
  findings: problems,
}, null, 2));
if (problems.length) process.exitCode = 1;
