import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateAuthProductionEnvironment } from './production-auth-preflight.mjs';

const valid = () => ({
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://produser:secure@db.internal/practice',
  FRONTEND_ORIGIN: 'https://practice.production.invalid',
  EMAIL_DELIVERY_MODE: 'resend',
  RESEND_API_KEY: 're_' + 'a'.repeat(28),
  RESEND_FROM: 'Practice <verify@mailer.production.invalid>',
  AUTH_COOKIE_SECURE: 'true',
  AUTH_ACCESS_COOKIE_NAME: '__Host-access',
  AUTH_REFRESH_COOKIE_NAME: '__Host-refresh',
  JWT_ACCESS_SECRET: 'A'.repeat(48),
  JWT_REFRESH_SECRET: 'B'.repeat(48),
  JWT_ISSUER: 'practice-backend',
  JWT_AUDIENCE: 'practice-api',
  SWAGGER_ENABLED: 'false',
  GOOGLE_OAUTH_CLIENT_ID: 'configured-client.apps.googleusercontent.com',
  GOOGLE_OAUTH_CLIENT_SECRET: 'configured-google-secret',
  GOOGLE_OAUTH_REDIRECT_URI: 'https://practice.production.invalid/api/auth/google/callback',
  CLOUDINARY_CLOUD_NAME: 'production-media',
  CLOUDINARY_API_KEY: '123456789abcdef',
  CLOUDINARY_API_SECRET: 'abcdef1234567890abcdef',
});

test('valid production-shaped configuration passes without secrets or network', () => {
  assert.deepEqual(validateAuthProductionEnvironment(valid()), []);
});

test('rejects insecure mail and session configurations', () => {
  const cases = [
    ['NODE_ENV', 'test'],
    ['EMAIL_DELIVERY_MODE', 'mock'],
    ['FRONTEND_ORIGIN', 'http://localhost:3001'],
    ['AUTH_COOKIE_SECURE', 'false'],
    ['AUTH_ACCESS_COOKIE_NAME', 'practice_access'],
    ['SWAGGER_ENABLED', 'true'],
    ['GOOGLE_OAUTH_CLIENT_ID', ''],
    ['GOOGLE_OAUTH_CLIENT_SECRET', ''],
    ['GOOGLE_OAUTH_REDIRECT_URI', ''],
    ['GOOGLE_OAUTH_REDIRECT_URI', 'http://practice.production.invalid/api/auth/google/callback'],
    ['GOOGLE_OAUTH_REDIRECT_URI', 'https://practice.production.invalid/wrong-callback'],
    ['RESEND_FROM', 'mail@example.com'],
    ['RESEND_API_KEY', 'dummy'],
    ['CLOUDINARY_CLOUD_NAME', 'your_cloud_name'],
    ['CLOUDINARY_API_KEY', 'your_api_key'],
    ['CLOUDINARY_API_SECRET', 'your_api_secret'],
    ['CLOUDINARY_API_SECRET', 'short'],
    ['TEST_EMAIL_OUTBOX_FILE', '/tmp/outbox.txt'],
  ];
  for (const [key, value] of cases) {
    assert.ok(validateAuthProductionEnvironment({ ...valid(), [key]: value }).length,
      `${key} must be rejected`);
  }
});

test('does not emit credential values in validation errors', () => {
  const env = { ...valid(), JWT_ACCESS_SECRET: 'weak', RESEND_API_KEY: 're_not-for-production' };
  const errors = validateAuthProductionEnvironment(env).join('\n');
  assert.ok(errors.includes('JWT_ACCESS_SECRET'));
  assert.ok(errors.includes('RESEND_API_KEY'));
  assert.ok(!errors.includes(env.JWT_ACCESS_SECRET));
  assert.ok(!errors.includes(env.RESEND_API_KEY));
});

test('rejects omitted Cloudinary credentials and never reveals their values', () => {
  const env = valid();
  delete env.CLOUDINARY_API_SECRET;
  const issues = validateAuthProductionEnvironment(env);
  assert.ok(issues.some((issue) => issue.startsWith('CLOUDINARY_API_SECRET:')));
  const wrong = { ...valid(), CLOUDINARY_API_SECRET: 'your_private_example_key' };
  const text = validateAuthProductionEnvironment(wrong).join('\n');
  assert.ok(!text.includes(wrong.CLOUDINARY_API_SECRET));
});

test('distinguishes access and refresh secrets', () => {
  const env = valid();
  env.JWT_REFRESH_SECRET = env.JWT_ACCESS_SECRET;
  assert.ok(validateAuthProductionEnvironment(env).some(x => x.startsWith('JWT_REFRESH_SECRET')));
});

test('documentation-only Resend credentials cannot pass preflight', () => {
  const env = {
    ...valid(),
    RESEND_API_KEY: 're_REPLACE_WITH_REAL_RESEND_KEY',
    RESEND_FROM: 'Practice <verify@notifications.example.com>',
  };
  const errors = validateAuthProductionEnvironment(env);
  assert.ok(errors.some(x => x.startsWith('RESEND_API_KEY:')));
  assert.ok(errors.some(x => x.startsWith('RESEND_FROM:')));
});
