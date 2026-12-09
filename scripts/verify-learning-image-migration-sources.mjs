import { readdir, readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';

/** Read-only source preflight for shared Cloudinary learning media. */
const root = resolve(import.meta.dirname, '..');
const dir = resolve(root, 'drizzle');
const failures = [];
const read = (path) => readFile(resolve(root, path), 'utf8');
const dirs = (await readdir(dir, { withFileTypes: true }))
  .filter(entry => entry.isDirectory() && /^\d{14}_/.test(entry.name))
  .map(entry => entry.name).sort();
const authored = [];
for (const name of dirs) {
  const base = resolve(dir, name);
  let sql;
  try { sql = await readFile(resolve(base, 'migration.sql'), 'utf8'); }
  catch { failures.push('Missing SQL: ' + name); continue; }
  let snapshot = false;
  try {
    const file = await stat(resolve(base, 'snapshot.json'));
    snapshot = file.isFile() && file.size > 0;
  } catch {}
  if (!snapshot) failures.push('Unregistered SQL-only folder (no snapshot.json): ' + name);
  authored.push({ name, sql });
}
const allSql = authored.map(entry => entry.sql).join('\n');
function requireSql(pattern, message) {
  if (!pattern.test(allSql)) failures.push(message);
}
requireSql(/CREATE TABLE\s+"learning_media_links"/i,
  'No migration creates the shared learning_media_links reference table.');
requireSql(/"media_id"\s+uuid\s+NOT NULL/i,
  'Shared media links need a non-null media_id.');
requireSql(/FOREIGN KEY\s*\("media_id"\)[\s\S]*?REFERENCES\s+(?:"public"\.)?"media"\s*\("id"\)\s+ON DELETE RESTRICT/i,
  'Media must be protected from deletion while linked to a lesson.');
requireSql(/CREATE TABLE\s+"learning_activity_responses"/i,
  'Missing learning activity-response table migration.');
requireSql(/CREATE TABLE\s+"learning_activity_response_versions"/i,
  'Missing learning response-history table migration.');
requireSql(/ADD VALUE(?: IF NOT EXISTS)? 'image'/i,
  'Missing learning image block enum migration.');

const [schema, learningModule, payload, repository] = await Promise.all([
  read('src/database/schema/learning/index.ts'),
  read('src/modules/learning/learning.module.ts'),
  read('src/modules/learning/blocks/learning-image-block-payload.ts'),
  read('src/modules/learning/guides/learning-guide-mutations.repository.ts'),
]);
if (!schema.includes("learning-media-links.table.js"))
  failures.push('Shared media link schema must be exported.');
if (!payload.includes('mediaId: z.uuid()'))
  failures.push('Authoring payload must use mediaId.');
if (!repository.includes('tx.insert(learningMediaLinks)'))
  failures.push('Content mutations must persist shared media references.');
if (learningModule.includes('LearningPrivateImageStore') ||
    learningModule.includes('LearningImageUploadsController'))
  failures.push('Retired local image upload/storage was registered in Nest.');

console.log(JSON.stringify({
  consistent: failures.length === 0,
  checkedMigrations: authored.length,
  sourceArchitecture: 'shared Cloudinary media, no dedicated local-image uploader',
  findings: failures,
  note: 'Source-only checks; Drizzle Kit and PostgreSQL verification are separate.',
}, null, 2));
if (failures.length > 0) process.exitCode = 1;
