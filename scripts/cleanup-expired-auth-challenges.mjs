#!/usr/bin/env node
/** Run from an authenticated deployment scheduler, never as a public HTTP endpoint. */
import 'dotenv/config';
import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url || !['postgres:', 'postgresql:'].includes(new URL(url).protocol))
  throw new Error('DATABASE_URL must be a PostgreSQL URL');
const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  const deleted = await pool.connect();
  try {
    await deleted.query('BEGIN');
    const pending = await deleted.query(
      'DELETE FROM pending_registrations WHERE expires_at < now() RETURNING id');
    const proofs = await deleted.query(
      'DELETE FROM email_verification_challenges WHERE expires_at < now() OR consumed_at IS NOT NULL RETURNING id');
    const receipts = await deleted.query(
      'DELETE FROM registration_verification_receipts WHERE expires_at <= now()');
    await deleted.query('COMMIT');
    // Report counts only; never dump email addresses, token digests or metadata.
    console.log(`Cleaned ${pending.rowCount} expired registrations and ${proofs.rowCount} email proofs and ${receipts.rowCount} verification receipts.`);
  } catch (error) {
    await deleted.query('ROLLBACK');
    throw error;
  } finally {
    deleted.release();
  }
} finally {
  await pool.end();
}
