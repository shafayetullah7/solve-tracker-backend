import 'reflect-metadata';
import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { authTestEnvironment } from '../test/auth-env.ts';
import { EmailService } from '../dist/modules/email/email.service.js';

const database = process.env.TEST_DATABASE_URL ?? '';
if (!database || !new URL(database).pathname.endsWith('_test'))
  throw new Error('Email security test requires disposable _test PostgreSQL.');
Object.assign(process.env, authTestEnvironment, {
  NODE_ENV: 'test', DATABASE_URL: database, SWAGGER_ENABLED: 'false',
  PORT: '3000', HOST: '127.0.0.1',
});
const { AppModule } = await import('../dist/app.module.js');
const { configureApp } = await import('../dist/configure-app.js');
const { PendingRegistrationService } = await import('../dist/modules/auth/credentials/pending-registration.service.js');
const mail = new Map();
let failMail = false;
const mockEmail = {
  sendReset: async () => {},
  sendVerification: async (to, id, token, purpose) => {
    if (failMail) throw new Error('Controlled email delivery failure');
    mail.set(id, { to, token, purpose });
  },
};
const pool = new pg.Pool({ connectionString: database });
await migrate(drizzle({ client: pool }), { migrationsFolder: './drizzle' });
const module = await Test.createTestingModule({ imports: [AppModule] })
  .overrideProvider(EmailService).useValue(mockEmail).compile();
const app = module.createNestApplication({ logger: false });
configureApp(app, false);
await app.init();
const server = app.getHttpServer();
const headers = { Origin: 'http://localhost:3001', 'X-Requested-With': 'practice' };
const password = 'Ownership security testing password 2026!';
let passed = 0;
const track = () => { passed++; };
async function start(email) {
  const response = await request(server).post('/auth/register').set(headers)
    .send({ name: 'Ownership test', email, password }).expect(202);
  const id = response.body.registrationId;
  const token = mail.get(id)?.token;
  const pendingCookie = response.headers['set-cookie']?.find(c =>
    c.startsWith('practice_pending_registration='))?.split(';')[0];
  assert.ok(token && pendingCookie, 'mock email and initiation cookie required');
  return { id, token, cookie: pendingCookie, email };
}
function verify(p, token = p.token, cookie = p.cookie) {
  return request(server).post('/auth/verify-email').set(headers)
    .set('Cookie', cookie).send({ registrationId: p.id, token });
}
function login(email) {
  return request(server).post('/auth/login').set(headers).send({ email, password });
}
try {
  const email = `ownership-${randomUUID()}@example.test`;
  const pending = await start(email);
  await login(email).expect(401); track();
  await verify(pending, pending.token, 'unrelated=token').expect(400); track();
  await verify(pending, 'A'.repeat(43)).expect(400); track();
  const duplicates = await Promise.all([verify(pending), verify(pending)]);
  assert.deepEqual(duplicates.map(response => response.status), [204, 204]);
  assert.ok(duplicates.every(response => !response.headers['set-cookie']),
    'verification neither starts a session nor replaces a concurrent registration cookie');
  const activated = await pool.query('SELECT count(*)::int AS n FROM users WHERE email = $1', [email]);
  assert.equal(activated.rows[0].n, 1); track();
  await verify(pending).expect(204); track();
  await verify(pending, pending.token, 'unrelated=token').expect(400); track();
  await verify(pending, 'A'.repeat(43)).expect(400); track();
  await request(server).post('/auth/resend-verification').set(headers)
    .set('Cookie', pending.cookie).send({ registrationId: pending.id }).expect(400); track();
  await pool.query(
    "UPDATE registration_verification_receipts SET expires_at = now() - interval '1 second' WHERE registration_id = $1",
    [pending.id],
  );
  await verify(pending).expect(400); track();
  const logged = await login(email).expect(200);
  const sessionCookie = logged.headers['set-cookie'].map(c => c.split(';')[0]).join('; ');
  const session = await request(server).get('/auth/session').set('Cookie', sessionCookie).expect(200);
  assert.equal(session.body.account.emailVerified, true); track();

  const pendingAgain = await start(`resend-${randomUUID()}@example.test`);
  await request(server).post('/auth/resend-verification').set(headers)
    .set('Cookie', pendingAgain.cookie).send({ registrationId: pendingAgain.id }).expect(429);
  await pool.query("UPDATE pending_registrations SET sent_at = now() - interval '2 minutes' WHERE id = $1",
    [pendingAgain.id]);
  await request(server).post('/auth/resend-verification').set(headers)
    .set('Cookie', pendingAgain.cookie).send({ registrationId: pendingAgain.id }).expect(204);
  await verify(pendingAgain).expect(400);
  await verify(pendingAgain, mail.get(pendingAgain.id).token).expect(204); track();

  const preserveEmail = `preserve-${randomUUID()}@example.test`;
  const service = app.get(PendingRegistrationService);
  const preserve = await service.start({
    name: 'Resend failure', email: preserveEmail, password,
  });
  const originalToken = mail.get(preserve.registrationId)?.token;
  assert.ok(originalToken);
  await pool.query(
    "UPDATE pending_registrations SET sent_at = now() - interval '2 minutes' WHERE id = $1",
    [preserve.registrationId],
  );
  failMail = true;
  await assert.rejects(
    service.resend(preserve.registrationId, preserve.initiator),
    error => typeof error.getStatus === 'function' && error.getStatus() === 503,
  );
  failMail = false;
  await service.activate(preserve.registrationId, originalToken, preserve.initiator);
  track();

  const expired = await start(`expired-${randomUUID()}@example.test`);
  await pool.query("UPDATE pending_registrations SET challenge_expires_at = now() - interval '1 second' WHERE id = $1",
    [expired.id]);
  await verify(expired).expect(400); track();

  const duplicateEmail = `duplicate-${randomUUID()}@example.test`;
  const first = await start(duplicateEmail), second = await start(duplicateEmail);
  const raced = await Promise.all([verify(first), verify(second)]);
  assert.deepEqual(raced.map(response => response.status).sort(), [204, 400],
    'exactly one of two simultaneous activations may claim an email');
  track();

  await pool.query('UPDATE users SET email_verified_at = NULL WHERE email = $1', [email]);
  await request(server).post('/auth/request-email-verification').set(headers)
    .set('Cookie', sessionCookie).send({}).expect(204)
    .then(response => {
      const proofCookie = response.headers['set-cookie']?.find(c =>
        c.startsWith('practice_existing_email_proof='))?.split(';')[0];
      assert.ok(proofCookie, 'legacy initiator-bound cookie required');
      const id = proofCookie.split('=')[1].split('.')[0];
      const token = mail.get(id)?.token;
      assert.ok(token);
      const data = { registrationId: id, token };
      return request(server).post('/auth/verify-existing-email').set(headers)
        .set('Cookie', sessionCookie).send(data).expect(400).then(() =>
        request(server).post('/auth/verify-existing-email').set(headers)
          .set('Cookie', sessionCookie + '; ' + proofCookie)
          .send(data).expect(204)).then(() =>
        request(server).post('/auth/verify-existing-email').set(headers)
          .set('Cookie', sessionCookie + '; ' + proofCookie)
          .send(data).expect(400));
    }); track();

  const failEmail = `failed-delivery-${randomUUID()}@example.test`;
  failMail = true;
  // The prior HTTP signups intentionally exhaust the route's IP quota.
  // Inspect the service failure path without weakening production rate limits.
  await assert.rejects(
    app.get(PendingRegistrationService).start({
      name: 'Failed mail', email: failEmail, password,
    }),
    error => typeof error.getStatus === 'function' && error.getStatus() === 503,
  );
  failMail = false;
  const count = await pool.query('SELECT count(*)::int AS n FROM pending_registrations WHERE email = $1',
    [failEmail]);
  assert.equal(count.rows[0].n, 0); track();

  console.log(`PASS ${passed} ownership security checks on disposable PostgreSQL`);
} finally {
  await app.close();
  await pool.end();
}
