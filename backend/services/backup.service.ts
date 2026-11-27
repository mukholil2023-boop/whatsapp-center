import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { decryptBuffer, encryptBuffer } from '../lib/crypto.js';
import { logger } from '../lib/logger.js';

export interface BackupFileInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  type: 'database' | 'encrypted_bundle';
}

function resolveSafeBackupPath(filename: string): string {
  const cleanName = path.basename(filename);
  const resolved = path.resolve(env.backupDir, cleanName);
  if (!resolved.startsWith(env.backupDir + path.sep)) {
    throw new Error('Path backup tidak valid');
  }
  return resolved;
}

export async function createFullBackup(): Promise<{
  dbBackup: BackupFileInfo;
  bundleBackup: BackupFileInfo;
}> {
  fs.mkdirSync(env.backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');

  // 1. SQLite database copy
  const dbFilename = `sakhanet-db-${stamp}.db`;
  const dbDest = resolveSafeBackupPath(dbFilename);
  if (fs.existsSync(env.databaseFilePath)) {
    fs.copyFileSync(env.databaseFilePath, dbDest);
  } else {
    fs.writeFileSync(dbDest, '');
  }
  const dbStat = fs.statSync(dbDest);

  // 2. Encrypted configuration + credential bundle (.enc)
  const [templates, rules, settings, webhooks] = await Promise.all([
    prisma.messageTemplate.findMany({ where: { deletedAt: null } }),
    prisma.automationRule.findMany(),
    prisma.systemSetting.findMany(),
    prisma.webhookEndpoint.findMany({ where: { deletedAt: null } }),
  ]);

  const waCredFiles: Record<string, string> = {};
  const primarySessionDir = path.join(env.waSessionDir, 'sakhanet-primary');
  if (fs.existsSync(primarySessionDir)) {
    for (const file of fs.readdirSync(primarySessionDir)) {
      if (file.endsWith('.json')) {
        const full = path.join(primarySessionDir, file);
        waCredFiles[file] = fs.readFileSync(full, 'utf8');
      }
    }
  }

  const bundlePayload = JSON.stringify({
    exportedAt: new Date().toISOString(),
    version: '1.0',
    templates,
    automationRules: rules,
    systemSettings: settings,
    webhookEndpoints: webhooks,
    waSessionFiles: waCredFiles,
  });

  const encrypted = encryptBuffer(Buffer.from(bundlePayload, 'utf8'));
  const bundleFilename = `sakhanet-bundle-${stamp}.enc`;
  const bundleDest = resolveSafeBackupPath(bundleFilename);
  fs.writeFileSync(bundleDest, encrypted);
  const bundleStat = fs.statSync(bundleDest);

  logger.info('backup', 'Created database and encrypted bundle backup', {
    dbFilename,
    bundleFilename,
  });

  return {
    dbBackup: {
      filename: dbFilename,
      sizeBytes: dbStat.size,
      createdAt: dbStat.mtime.toISOString(),
      type: 'database',
    },
    bundleBackup: {
      filename: bundleFilename,
      sizeBytes: bundleStat.size,
      createdAt: bundleStat.mtime.toISOString(),
      type: 'encrypted_bundle',
    },
  };
}

export function listBackups(): BackupFileInfo[] {
  fs.mkdirSync(env.backupDir, { recursive: true });
  return fs
    .readdirSync(env.backupDir)
    .filter((f) => f.endsWith('.db') || f.endsWith('.enc'))
    .map((filename) => {
      const full = resolveSafeBackupPath(filename);
      const stat = fs.statSync(full);
      return {
        filename,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
        type: filename.endsWith('.enc') ? ('encrypted_bundle' as const) : ('database' as const),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getBackupFilePath(filename: string): string {
  const full = resolveSafeBackupPath(filename);
  if (!fs.existsSync(full)) {
    throw new Error('File backup tidak ditemukan');
  }
  return full;
}

export async function restoreEncryptedBundle(filename: string): Promise<{
  restoredTemplates: number;
  restoredSettings: number;
  restoredSessionFiles: number;
}> {
  const full = getBackupFilePath(filename);
  if (!filename.endsWith('.enc')) {
    throw new Error('Hanya file bundle terenkripsi (.enc) yang dapat dipulihkan secara langsung');
  }
  const encrypted = fs.readFileSync(full);
  const plainBuf = decryptBuffer(encrypted);
  const parsed = JSON.parse(plainBuf.toString('utf8')) as {
    templates?: Array<{ slug: string; name: string; category: string; content: string; variables: string; isActive: boolean }>;
    systemSettings?: Array<{ key: string; value: string; category: string; description?: string }>;
    waSessionFiles?: Record<string, string>;
  };

  let restoredTemplates = 0;
  for (const tpl of parsed.templates || []) {
    await prisma.messageTemplate.upsert({
      where: { slug: tpl.slug },
      update: {
        name: tpl.name,
        category: tpl.category,
        content: tpl.content,
        variables: tpl.variables,
        isActive: tpl.isActive,
        deletedAt: null,
      },
      create: {
        slug: tpl.slug,
        name: tpl.name,
        category: tpl.category,
        content: tpl.content,
        variables: tpl.variables,
        isActive: tpl.isActive,
      },
    });
    restoredTemplates++;
  }

  let restoredSettings = 0;
  for (const s of parsed.systemSettings || []) {
    await prisma.systemSetting.upsert({
      where: { key: s.key },
      update: { value: s.value },
      create: {
        key: s.key,
        value: s.value,
        category: s.category || 'general',
        description: s.description || null,
      },
    });
    restoredSettings++;
  }

  let restoredSessionFiles = 0;
  const primarySessionDir = path.join(env.waSessionDir, 'sakhanet-primary');
  fs.mkdirSync(primarySessionDir, { recursive: true });
  for (const [name, content] of Object.entries(parsed.waSessionFiles || {})) {
    const clean = path.basename(name);
    if (clean.endsWith('.json')) {
      fs.writeFileSync(path.join(primarySessionDir, clean), content, 'utf8');
      restoredSessionFiles++;
    }
  }

  logger.info('backup', 'Restored encrypted bundle', {
    filename,
    restoredTemplates,
    restoredSettings,
    restoredSessionFiles,
  });

  return { restoredTemplates, restoredSettings, restoredSessionFiles };
}
