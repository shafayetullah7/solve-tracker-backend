import assert from 'node:assert/strict';
import request from 'supertest';

const emails = new Map();

export function withVerificationEmailService(extra = {}) {
  return {
    sendReset: async () => {},
    ...extra,
    sendVerification: async (_email, registrationId, token) => {
      emails.set(registrationId, token);
    },
  };
}

/** Exercise the real registration activation endpoint; never bypass auth in test mode. */
export async function activateTestRegistration(server, response, headers) {
  const registrationId = response.body?.registrationId;
  const token = emails.get(registrationId);
  assert.ok(token, 'verification email must have been delivered to mock outbox');
  const cookie = response.headers['set-cookie']?.find(value =>
    value.startsWith('practice_pending_registration='));
  assert.ok(cookie, 'pending initiator cookie must exist');
  await request(server).post('/auth/verify-email')
    .set(headers)
    .set('Cookie', cookie.split(';')[0])
    .send({ registrationId, token })
    .expect(204);
  emails.delete(registrationId);
}
