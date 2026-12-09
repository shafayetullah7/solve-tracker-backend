#!/usr/bin/env node
/**
 * Read-only deployment preflight. Validates auth/email configuration without
 * logging secret values or sending email. --db-report optionally reads counts
 * from PostgreSQL; never prints account identifiers.
 */
import 'dotenv/config';
import { pathToFileURL } from 'node:url';

const required = [
  'NODE_ENV', 'DATABASE_URL', 'FRONTEND_ORIGIN', 'EMAIL_DELIVERY_MODE',
  'RESEND_API_KEY', 'RESEND_FROM', 'AUTH_COOKIE_SECURE',
  'AUTH_ACCESS_COOKIE_NAME', 'AUTH_REFRESH_COOKIE_NAME',
  'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'JWT_ISSUER', 'JWT_AUDIENCE',
  'SWAGGER_ENABLED', 'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET',
  'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'GOOGLE_OAUTH_REDIRECT_URI',
];

const placeholder = /(?:replace|placeholder|example\.com|example\.test|your[-_]|changeme|dummy|fake|test[-_](?:only|key)|not[-_](?:for|production))/i;

export function validateAuthProductionEnvironment(env) {
  const problems = [];
  const fail = (key, message) => problems.push(`${key}: ${message}`);
  for (const key of required) {
    if (!env[key]?.trim()) fail(key, 'is required');
  }
  if (env.NODE_ENV !== 'production') fail('NODE_ENV', 'must be production');
  if (env.EMAIL_DELIVERY_MODE !== 'resend')
    fail('EMAIL_DELIVERY_MODE', 'must be resend');
  if (env.AUTH_COOKIE_SECURE !== 'true')
    fail('AUTH_COOKIE_SECURE', 'must be true');
  if (env.AUTH_ACCESS_COOKIE_NAME !== '__Host-access' ||
      env.AUTH_REFRESH_COOKIE_NAME !== '__Host-refresh')
    fail('AUTH_COOKIE_NAME', 'secure host-only cookie names are required');
  if (env.SWAGGER_ENABLED !== 'false')
    fail('SWAGGER_ENABLED', 'must be false');
  let origin;
  try {
    origin = new URL(env.FRONTEND_ORIGIN);
    if (origin.protocol !== 'https:' || origin.origin !== env.FRONTEND_ORIGIN ||
        origin.username || origin.password || origin.hostname === 'localhost')
      fail('FRONTEND_ORIGIN', 'must be an exact public HTTPS origin');
  } catch {
    fail('FRONTEND_ORIGIN', 'must be a valid HTTPS origin');
  }
  try {
    const db = new URL(env.DATABASE_URL);
    if (!['postgres:', 'postgresql:'].includes(db.protocol) ||
        !db.hostname || db.pathname.length < 2)
      fail('DATABASE_URL', 'must be a PostgreSQL database URL');
  } catch {
    fail('DATABASE_URL', 'must be a valid PostgreSQL database URL');
  }
  const secrets = ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];
  for (const key of secrets) {
    const value = env[key] || '';
    if (value.length < 32 || placeholder.test(value))
      fail(key, 'must contain a strong, non-placeholder secret');
  }
  if (env.JWT_ACCESS_SECRET && env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET)
    fail('JWT_REFRESH_SECRET', 'must differ from access secret');
  if (!env.RESEND_API_KEY?.startsWith('re_') || placeholder.test(env.RESEND_API_KEY || ''))
    fail('RESEND_API_KEY', 'must be a configured Resend API key');
  const sender = (env.RESEND_FROM || '').match(/(?:^|<)([^<>\s]+@[^<>\s]+)(?:>|$)/)?.[1];
  if (!sender || /[\r\n]/.test(env.RESEND_FROM || '') || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(sender) ||
      placeholder.test(sender))
    fail('RESEND_FROM', 'must be an address at your verified sender domain');
  if (origin && sender && sender.split('@')[1].toLowerCase() === origin.hostname.toLowerCase()) {
    // Matching is fine; verification of SPF/DKIM requires the provider console.
  }
  for (const key of ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']) {
    const value = env[key] || '';
    if (!value.trim() || placeholder.test(value) ||
        (key !== 'CLOUDINARY_CLOUD_NAME' && value.length < 8)) {
      fail(key, 'must be a non-placeholder production credential');
    }
  }
  if (env.GOOGLE_OAUTH_REDIRECT_URI?.trim()) {
    const callback = URL.parse(env.GOOGLE_OAUTH_REDIRECT_URI);
    if (callback?.protocol !== 'https:' ||
        !callback.pathname.endsWith('/auth/google/callback')) {
      fail('GOOGLE_OAUTH_REDIRECT_URI', 'must be an HTTPS URL ending in /auth/google/callback');
    }
  }
  if (env.TEST_EMAIL_OUTBOX_FILE)
    fail('TEST_EMAIL_OUTBOX_FILE', 'must be unset outside disposable tests');
  return problems;
}

export async function inspectLegacyAccountCounts(databaseUrl) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 5000 });
  try {
    const result = await pool.query(`
      SELECT
        count(*)::int AS total,
        count(*) FILTER (WHERE email_verified_at IS NULL)::int AS unverified,
        count(*) FILTER (WHERE email_verified_at IS NOT NULL)::int AS verified,
        count(*) FILTER (WHERE password_hash IS NOT NULL
                        AND email_verified_at IS NULL)::int AS legacy_password_unverified
      FROM users
    `);
    return result.rows[0];
  } finally {
    await pool.end();
  }
}

async function main() {
  if (process.argv.slice(2).some(arg => arg !== '--db-report'))
    throw new Error('Only --db-report is supported');
  const issues = validateAuthProductionEnvironment(process.env);
  if (issues.length) {
    for (const issue of issues) console.error(`FAIL ${issue}`);
    process.exitCode = 1;
    return;
  }
  console.log('PASS Production auth, Google OAuth and Resend configuration shape');
  console.log('MANUAL Verify Resend sender domain SPF/DKIM, real inbox delivery, HTTPS reverse proxy and backups');
  if (process.argv.includes('--db-report')) {
    const counts = await inspectLegacyAccountCounts(process.env.DATABASE_URL);
    console.log('Read-only existing-account readiness counts:');
    console.log(JSON.stringify(counts, null, 2));
    console.log('MANUAL Review recovery plan for unverified legacy users; do not auto-backfill verification timestamps');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error('FAIL Preflight could not complete. Review environment and database connectivity.');
    process.exitCode = 1;
  });
}
