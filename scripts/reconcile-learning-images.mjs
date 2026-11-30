import 'reflect-metadata';
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../dist/app.module.js';
import { LearningImageReconciliationService } from '../dist/modules/learning/learning-image-reconciliation.service.js';

const retry = process.argv.includes('--retry-pending');
const unexpected = process.argv.slice(2).filter(arg => arg !== '--retry-pending');
if (unexpected.length) throw new Error('Usage: node scripts/reconcile-learning-images.mjs [--retry-pending]');
if (retry && process.env.LEARNING_IMAGE_RECONCILE_WRITE !== 'true')
  throw new Error('Pending deletion retry requires LEARNING_IMAGE_RECONCILE_WRITE=true.');

const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
try {
  const reconciler = app.get(LearningImageReconciliationService);
  // Audit never deletes files. Do not include private storage keys in default
  // logs or transmit raw inventory reports to external logging services.
  const audit = await reconciler.audit();
  console.log(JSON.stringify({
    mode: retry ? 'retry-pending' : 'audit',
    registered: audit.registered,
    storageFiles: audit.storageFiles,
    untracked: audit.untrackedKeys.length,
    missing: audit.missingKeys.length,
    oldUntracked: audit.staleUntrackedKeys.length,
    pending: audit.pendingDeletions,
  }, null, 2));
  if (retry) console.log(JSON.stringify(await reconciler.retryPending(), null, 2));
} finally {
  await app.close();
}
