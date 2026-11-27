import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

const ephemeralSessionSecret = crypto.randomBytes(32).toString('hex');
const ephemeralEncSecret = crypto.randomBytes(32).toString('hex');

export function getEnv() {
  const port = Number(process.env.PORT || 3000);
  const databaseUrl = process.env.DATABASE_URL || 'file:./sakhanet.db';
  const appUrl = process.env.APP_URL || `http://localhost:${port}`;
  const adminPasscode = (process.env.ADMIN_PASSCODE || '').trim();
  const sessionSecret = (process.env.SESSION_SECRET || '').trim() || ephemeralSessionSecret;
  const credentialEncryptionKey =
    (process.env.CREDENTIAL_ENCRYPTION_KEY || '').trim() || ephemeralEncSecret;

  const corsOriginsRaw = process.env.CORS_ORIGINS || appUrl;
  const corsOrigins = corsOriginsRaw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const rootDir = process.cwd();
  const storageDir = path.resolve(rootDir, 'storage');
  const waSessionDir = path.resolve(
    rootDir,
    process.env.WA_SESSION_DIR || './storage/sessions'
  );
  const backupDir = path.resolve(storageDir, 'backups');
  const logDir = path.resolve(storageDir, 'logs');
  const databaseFilePath = path.resolve(rootDir, 'database', 'sakhanet.db');

  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    port,
    databaseUrl,
    appUrl,
    adminPasscode,
    sessionSecret,
    credentialEncryptionKey,
    hasConfiguredEncryptionKey: Boolean((process.env.CREDENTIAL_ENCRYPTION_KEY || '').trim()),
    corsOrigins,
    rootDir,
    storageDir,
    waSessionDir,
    backupDir,
    logDir,
    databaseFilePath,
    waRateLimitMs: Math.max(500, Number(process.env.WA_RATE_LIMIT_MS || 2500)),
    allowPrivateWebhooks: process.env.ALLOW_PRIVATE_WEBHOOKS === 'true',
    billingBaseUrl: (process.env.BILLING_BASE_URL || '').trim(),
    billingWebhookUrl: (process.env.BILLING_WEBHOOK_URL || '').trim(),
    billingWebhookSecret: (process.env.BILLING_WEBHOOK_SECRET || '').trim(),
  };
}

export const env = getEnv();
