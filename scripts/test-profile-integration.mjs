import 'reflect-metadata';
import 'dotenv/config';
import assert from 'node:assert/strict';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { authTestEnvironment } from '../test/auth-env.ts';
import { EmailService } from '../dist/modules/email/email.service.js';
import { withVerificationEmailService, activateTestRegistration } from './lib/verification-test-outbox.mjs';
import { CloudinaryService } from '../dist/modules/media/services/cloudinary.service.js';

const target = process.env.TEST_DATABASE_URL;
if (!target || !new URL(target).pathname.endsWith('_test'))
  throw new Error(
    'Provide a dedicated TEST_DATABASE_URL ending in _test; no application DATABASE_URL fallback is allowed.',
  );

Object.assign(process.env, authTestEnvironment, {
  NODE_ENV: 'test',
  DATABASE_URL: target,
  PORT: '3000',
  HOST: '127.0.0.1',
  SWAGGER_ENABLED: 'false',
});

const pool = new pg.Pool({ connectionString: target });
const { AppModule } = await import('../dist/app.module.js');
const { configureApp } = await import('../dist/configure-app.js');

const headers = {
  Origin: 'http://localhost:3001',
  'X-Requested-With': 'practice',
};

let count = 0;
const check = (condition, message) => {
  assert.ok(condition, message);
  count++;
};

async function registerAndLogin(server, label) {
  const email = `profile-${label}-${randomUUID()}@example.test`;
  const password = 'a long testing passphrase 🌱';
  const registration = await request(server)
    .post('/auth/register')
    .set(headers)
    .send({ name: `User ${label}`, email, password })
    .expect(202);
  await activateTestRegistration(server, registration, headers);
  const login = await request(server)
    .post('/auth/login')
    .set(headers)
    .send({ email, password })
    .expect(200);
  const cookie = login.headers['set-cookie'].map((c) => c.split(';')[0]).join('; ');
  return { email, password, cookie };
}

const testPng = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
  0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

const mockCloudinary = {
  uploadImage: async (buffer, folder) => {
    assert.ok(buffer.length > 0);
    assert.ok(folder.startsWith('users/'));
    return {
      publicId: `${folder}/integration-${randomUUID()}`,
      bytes: buffer.length,
      width: 1,
      height: 1,
      format: 'png',
    };
  },
  destroyImage: async () => {},
};

const module = await Test.createTestingModule({ imports: [AppModule] })
  .overrideProvider(EmailService)
  .useValue(withVerificationEmailService())
  .overrideProvider(CloudinaryService)
  .useValue(mockCloudinary)
  .compile();
const app = module.createNestApplication({ logger: false });
configureApp(app, false);

try {
  await migrate(drizzle({ client: pool }), { migrationsFolder: './drizzle' });
  await migrate(drizzle({ client: pool }), { migrationsFolder: './drizzle' });
  await app.init();
  const server = app.getHttpServer();

  const user = await registerAndLogin(server, 'main');

  const initial = await request(server)
    .get('/users/me/profile')
    .set(headers)
    .set('Cookie', user.cookie)
    .expect(200);
  check(initial.body.name === 'User main', 'GET profile returns registered name');
  check(
    typeof initial.body.handle === 'string' && initial.body.handle.length > 0,
    'GET profile includes handle',
  );
  check(Array.isArray(initial.body.work) && initial.body.work.length === 0, 'Empty work');
  check(initial.body.practiceVisibility === 'private', 'Default practice visibility');
  check(initial.body.practiceGoal === null, 'Default practice goal null');

  const visibilityPatch = await request(server)
    .patch('/users/me/profile')
    .set(headers)
    .set('Cookie', user.cookie)
    .send({ practiceVisibility: 'topics', practiceGoal: 'interview' })
    .expect(200);
  check(visibilityPatch.body.practiceVisibility === 'topics', 'PATCH practice visibility');
  check(visibilityPatch.body.practiceGoal === 'interview', 'PATCH practice goal');

  const badVisibility = await request(server)
    .patch('/users/me/profile')
    .set(headers)
    .set('Cookie', user.cookie)
    .send({ practiceVisibility: 'public' })
    .expect(400);
  check(badVisibility.body.code === 'VALIDATION_ERROR', 'Invalid visibility → 400');

  const customHandle = `profile_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const renamed = await request(server)
    .patch('/users/me/profile')
    .set(headers)
    .set('Cookie', user.cookie)
    .send({ handle: customHandle })
    .expect(200);
  check(renamed.body.handle === customHandle, 'PATCH profile handle');

  const other = await registerAndLogin(server, 'conflict');
  const taken = await request(server)
    .patch('/users/me/profile')
    .set(headers)
    .set('Cookie', other.cookie)
    .send({ handle: customHandle })
    .expect(409);
  check(taken.body.code === 'HANDLE_IN_USE', 'PATCH duplicate handle');

  const patched = await request(server)
    .patch('/users/me/profile')
    .set(headers)
    .set('Cookie', user.cookie)
    .send({ bio: 'Hello profile' })
    .expect(200);
  check(patched.body.bio === 'Hello profile', 'PATCH bio');

  const work = await request(server)
    .post('/users/me/work-entries')
    .set(headers)
    .set('Cookie', user.cookie)
    .send({ organization: 'Acme', role: 'Intern' })
    .expect(201);
  const workId = work.body.id;

  await request(server)
    .patch(`/users/me/work-entries/${workId}`)
    .set(headers)
    .set('Cookie', user.cookie)
    .send({ organization: 'Acme', role: 'Engineer', period: '2025' })
    .expect(200);

  const crossWorkUpdate = await request(server)
    .patch(`/users/me/work-entries/${workId}`)
    .set(headers).set('Cookie', other.cookie)
    .send({ organization: 'Intruder', role: 'Owner' });
  check(crossWorkUpdate.status === 404,
    'A second user cannot update someone else’s work entry');
  const crossWorkDelete = await request(server)
    .delete(`/users/me/work-entries/${workId}`)
    .set(headers).set('Cookie', other.cookie);
  check(crossWorkDelete.status === 404,
    'A second user cannot delete someone else’s work entry');

  await request(server)
    .delete(`/users/me/work-entries/${workId}`)
    .set(headers)
    .set('Cookie', user.cookie)
    .expect(204);

  const education = await request(server)
    .post('/users/me/education-entries')
    .set(headers)
    .set('Cookie', user.cookie)
    .send({ institution: 'State U', program: 'CS' })
    .expect(201);
  const foreignEducationUpdate = await request(server)
    .patch(`/users/me/education-entries/${education.body.id}`)
    .set(headers).set('Cookie', other.cookie)
    .send({ institution: 'Intruder U', program: 'Wrong' });
  check(foreignEducationUpdate.status === 404,
    'Second user cannot update owner education entry');
  const foreignEducationDelete = await request(server)
    .delete(`/users/me/education-entries/${education.body.id}`)
    .set(headers).set('Cookie', other.cookie);
  check(foreignEducationDelete.status === 404,
    'Second user cannot delete owner education entry');

  await request(server)
    .post('/users/me/education-entries')
    .set(headers)
    .set('Cookie', user.cookie)
    .send({ institution: 'Tech Inst', program: 'Math' })
    .expect(201);

  const thirdEdu = await request(server)
    .post('/users/me/education-entries')
    .set(headers)
    .set('Cookie', user.cookie)
    .send({ institution: 'Extra', program: 'X' })
    .expect(409);
  check(thirdEdu.body.code === 'EDUCATION_LIMIT', 'Education cap');

  const upload = await request(server)
    .post('/media')
    .set(headers)
    .set('Cookie', user.cookie)
    .attach('file', testPng, { filename: 'avatar.png', contentType: 'image/png' })
    .expect(201);
  check(typeof upload.body.id === 'string', 'Media upload returns id');

  const crossMediaRead = await request(server)
    .get(`/media/${upload.body.id}`)
    .set(headers).set('Cookie', other.cookie);
  check(crossMediaRead.status === 404, 'Second user cannot fetch owner media');
  const crossAvatar = await request(server)
    .patch('/users/me/profile')
    .set(headers).set('Cookie', other.cookie)
    .send({ avatarMediaId: upload.body.id });
  check(crossAvatar.status === 404,
    'Second user cannot adopt owner-uploaded media as an avatar');

  const withAvatar = await request(server)
    .patch('/users/me/profile')
    .set(headers)
    .set('Cookie', user.cookie)
    .send({ avatarMediaId: upload.body.id })
    .expect(200);
  check(typeof withAvatar.body.avatarUrl === 'string', 'Avatar URL after link');

  const newPassword = 'another long passphrase 🌱';
  await request(server)
    .post('/auth/change-password')
    .set(headers)
    .set('Cookie', user.cookie)
    .send({ currentPassword: user.password, newPassword })
    .expect(204);

  await request(server)
    .post('/auth/login')
    .set(headers)
    .send({ email: user.email, password: user.password })
    .expect(401);

  const relogin = await request(server)
    .post('/auth/login')
    .set(headers)
    .send({ email: user.email, password: newPassword })
    .expect(200);

  check(relogin.body.user.name === 'User main', 'Login after password change');

  console.log(`Profile integration checks passed (${count}).`);
} finally {
  await app.close();
  await pool.end();
}