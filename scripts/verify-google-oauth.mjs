#!/usr/bin/env node
/**
 * GOOGLE-AUTH G7 — fast regression (no TEST_DATABASE_URL).
 * Uses test credentials and never calls Google.
 */
import 'reflect-metadata';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { authTestEnvironment } from '../test/auth-env.ts';

const backendRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const frontendRoot = path.resolve(backendRoot, '..', 'solve-tracker-frontend');
let checks = 0;

function check(condition, message) {
  assert.ok(condition, message);
  checks += 1;
}

const developmentEnv = {
  ...authTestEnvironment,
  NODE_ENV: 'development',
  HOST: '0.0.0.0',
  PORT: '3000',
  DATABASE_URL: 'postgresql://user:secret@localhost:5432/practice',
  SWAGGER_ENABLED: 'false',
};

const googleOAuth = {
  GOOGLE_OAUTH_CLIENT_ID: 'test.apps.googleusercontent.com',
  GOOGLE_OAUTH_CLIENT_SECRET: 'test-client-secret-value',
  GOOGLE_OAUTH_REDIRECT_URI: 'http://localhost:3001/api/auth/google/callback',
};

async function checkEnvironmentSchema() {
  const { environmentSchema } = await import('../dist/config/environment.js');
  check(
    environmentSchema.safeParse(developmentEnv).success,
    'local development accepts no Google credentials',
  );
  check(
    environmentSchema.safeParse({ ...developmentEnv, ...googleOAuth }).success,
    'local development accepts a configured HTTP callback',
  );
}

function checkStaticWiring() {
  const moduleText = fs.readFileSync(
    path.join(backendRoot, 'src/modules/auth/auth.module.ts'),
    'utf8',
  );
  check(
    moduleText.includes('GoogleOAuthService'),
    'AuthModule registers GoogleOAuthService',
  );
  const controllerText = fs.readFileSync(
    path.join(backendRoot, 'src/modules/auth/auth.controller.ts'),
    'utf8',
  );
  check(controllerText.includes("@Get('google')"), 'auth google start route');
  check(
    controllerText.includes("@Get('google/callback')"),
    'auth google callback route',
  );
  const loginText = fs.readFileSync(
    path.join(frontendRoot, 'src/routes/login.tsx'),
    'utf8',
  );
  const registerText = fs.readFileSync(
    path.join(frontendRoot, 'src/routes/register.tsx'),
    'utf8',
  );
  check(
    loginText.includes('<ContinueWithGoogle ') &&
      registerText.includes('<ContinueWithGoogle '),
    'login and register render Google sign-in',
  );
}

function checkClientBundlePatterns() {
  const forbidden = [
    { pattern: /\bid_token\b/i, label: 'id_token' },
    {
      pattern: /accounts\.google\.com\/o\/oauth2/i,
      label: 'Google OAuth URL in client',
    },
  ];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(name)) {
        const rel = path.relative(frontendRoot, full);
        const text = fs.readFileSync(full, 'utf8');
        for (const rule of forbidden) {
          if (rule.pattern.test(text)) {
            throw new Error(
              `Forbidden ${rule.label} in solve-tracker-frontend/${rel}`,
            );
          }
        }
      }
    }
  };
  walk(path.join(frontendRoot, 'src'));
  check(true, 'no Google token endpoints in frontend sources');
}

async function checkHttpSmoke() {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, developmentEnv, googleOAuth);
    const { AppModule } = await import('../dist/app.module.js');
    const { DatabaseService } = await import(
      '../dist/database/database.service.js'
    );
    const { configureApp } = await import('../dist/configure-app.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({})
      .compile();
    const app = moduleRef.createNestApplication({ logger: false });
    try {
      configureApp(app, true);
      await app.init();
      const agent = request(app.getHttpServer());
      const start = await agent.get('/auth/google').expect(302);
      const authorize = new URL(start.headers.location);
      check(authorize.origin === 'https://accounts.google.com', 'sign-in redirects to Google');
      check(authorize.searchParams.get('redirect_uri') === googleOAuth.GOOGLE_OAUTH_REDIRECT_URI,
        'sign-in passes the configured callback');
      check(authorize.searchParams.get('code_challenge_method') === 'S256',
        'sign-in uses PKCE');
      const callback = await agent.get('/auth/google/callback').expect(302);
      check(callback.headers.location?.includes('oauth_error=OAUTH_STATE_INVALID'),
        'callback rejects missing state');
    } finally {
      await app.close();
    }
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in saved)) delete process.env[key];
    }
    Object.assign(process.env, saved);
  }
}

async function main() {
  if (!fs.existsSync(path.join(backendRoot, 'dist/app.module.js'))) {
    throw new Error('Missing dist/ — run pnpm build in solve-tracker-backend first.');
  }
  await checkEnvironmentSchema();
  checkStaticWiring();
  checkClientBundlePatterns();
  await checkHttpSmoke();
  console.log(`OK: verify:google-oauth (${checks} checks)`);
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});