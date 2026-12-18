import { ConfigService } from '@nestjs/config';
import type { Environment } from './config/environment.js';
import { json, text } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { httpResourcePath } from './common/http-resource-path.js';
import { AuthErrorFilter } from './modules/auth/http/auth-error.filter.js';
import {
  GOOGLE_RISC_MAX_BODY_BYTES,
  GOOGLE_RISC_RECEIVER_PATH,
} from './modules/auth/constants/google-risc.constants.js';
import {
  StandardSchemaValidationPipe,
  BadRequestException,
} from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

export function createApiDocument(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('Coding Practice Tracker API')
    .setDescription('Problem organization and practice progress tracking')
    .setVersion('1.0')
    .build();
  return SwaggerModule.createDocument(app, config);
}

export function configureApp(
  app: INestApplication,
  swaggerEnabled: boolean,
): void {
  // Safe defaults for API responses, including unauthenticated routes.
  // TLS termination and HSTS are the reverse proxy's responsibility.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  const config = app.get<ConfigService<Environment, true>>(ConfigService);
  app.enableCors({
    origin: [config.getOrThrow('FRONTEND_ORIGIN', { infer: true })],
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    // Learning DELETEs carry their concurrency token and idempotency key in
    // headers (no body); without these the browser preflight blocks them.
    allowedHeaders: ['Content-Type', 'X-Requested-With', 'X-Expected-Revision', 'X-Operation-Id'],
    exposedHeaders: ['Retry-After'],
  });

  const parseAuthJson = json({ limit: '16kb' });
  // Keep large portable-JSON previews scoped to their single endpoint.
  // All other API JSON requests retain Nest's default body-size limit.
  const parsePortableImportJson = json({ limit: '9mb' });
  const parseRiscSet = text({ type: '*/*', limit: GOOGLE_RISC_MAX_BODY_BYTES });
  // Keep a distinct middleware name so Nest still installs its default parser
  // for non-auth routes (it detects existing parsers by middleware name).
  app.use(
    '/auth',
    function authBodyParser(
      req: Request,
      res: Response,
      next: NextFunction,
    ) {
      if (httpResourcePath(req) === GOOGLE_RISC_RECEIVER_PATH)
        return parseRiscSet(req, res, next);
      return parseAuthJson(req, res, next);
    },
  );
  // Step content imports carry up to a full step (200 blocks) of JSON.
  const STEP_IMPORT_PATH = /^\/learning\/guides\/[^/]+\/nodes\/[^/]+\/content\/import$/;
  app.use(
    '/learning/guides',
    function stepImportBodyParser(
      req: Request,
      res: Response,
      next: NextFunction,
    ) {
      if (req.method !== 'PUT' || !STEP_IMPORT_PATH.test(httpResourcePath(req))) return next();
      return parsePortableImportJson(req, res, next);
    },
  );
  app.use(
    '/learning/imports/preview',
    function portableImportBodyParser(
      req: Request,
      res: Response,
      next: NextFunction,
    ) {
      if (req.method !== 'POST' ||
          httpResourcePath(req) !== '/learning/imports/preview') return next();
      return parsePortableImportJson(req, res, next);
    },
  );
  app.useGlobalFilters(new AuthErrorFilter());
  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      transform: true,
      exceptionFactory: (issues) =>
        new BadRequestException({
          statusCode: 400,
          code: 'VALIDATION_ERROR',
          message: 'Invalid input.',
          details: issues.map((issue) => ({
            path: (issue.path ?? []).map((segment) =>
              String(typeof segment === 'object' ? segment.key : segment),
            ),
            message: issue.message,
          })),
        }),
    }),
  );
  if (swaggerEnabled) {
    SwaggerModule.setup('docs', app, () => createApiDocument(app));
  }
}
