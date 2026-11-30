import 'reflect-metadata';
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../dist/app.module.js';
import { LearningImageReconciliationService } from '../dist/modules/learning/learning-image-reconciliation.service.js';
import { LearningImageCleanupOutboxService } from '../dist/modules/learning/learning-image-cleanup-outbox.service.js';

const retry = process.argv.includes('--retry-pending');
const drainOutbox = process.argv.includes('--drain-outbox');
if (retry && drainOutbox) throw new Error('Choose one cleanup operation at a time.');
const unexpected = process.argv.slice(2).filter(arg => arg !== '--retry-pending' && arg !== '--drain-outbox');
if (unexpected.length) throw new Error('Usage: node scripts/reconcile-learning-images.mjs [--retry-pending | --drain-outbox]');
if ((retry || drainOutbox) && process.env.LEARNING_IMAGE_RECONCILE_WRITE !== 'true')
  throw new Error('Pending deletion retry requires LEARNING_IMAGE_RECONCILE_WRITE=true.');

const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
try {
  const reconciler = app.get(LearningImageReconciliationService);
  const outbox = app.get(LearningImageCleanupOutboxService);
  // Audit never deletes files. Do not include private storage keys in default
  // logs or transmit raw inventory reports to external logging services.
  const audit = await reconciler.audit();
  console.log(JSON.stringify({
    mode: retry ? 'retry-pending' : drainOutbox ? 'drain-outbox' : 'audit',
    registered: audit.registered,
    storageFiles: audit.storageFiles,
    untracked: audit.untrackedKeys.length,
    missing: audit.missingKeys.length,
    oldUntracked: audit.staleUntrackedKeys.length,
    pending: audit.pendingDeletions,
    durableOutbox: await outbox.count(),
  }, null, 2));
  if (retry) console.log(JSON.stringify(await reconciler.retryPending(), null, 2));
  if (drainOutbox) console.log(JSON.stringify(await outbox.drain(), null, 2));
} finally {
  await app.close();
}
