import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';

function runPrismaCli(args: string[], cwd: string) {
  const prismaEntry = path.resolve(cwd, 'node_modules', 'prisma', 'build', 'index.js');
  if (fs.existsSync(prismaEntry)) {
    execFileSync(process.execPath, [prismaEntry, ...args], {
      cwd,
      stdio: 'inherit',
      env: process.env,
    });
    return;
  }
  const prismaBin = path.resolve(
    cwd,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'prisma.cmd' : 'prisma'
  );
  execFileSync(prismaBin, args, {
    cwd,
    stdio: 'inherit',
    env: process.env,
    shell: process.platform === 'win32',
  });
}

function ensurePrismaReady() {
  const cwd = process.cwd();
  const schemaPath = path.resolve(cwd, 'database', 'schema.prisma');
  const generatedMarker = path.resolve(cwd, 'node_modules', '.prisma', 'client', 'schema.prisma');
  const defaultDbFile = path.resolve(cwd, 'database', 'sakhanet.db');

  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = `file:${defaultDbFile}`;
  }

  if (!fs.existsSync(generatedMarker)) {
    console.log('[boot] Generating Prisma client...');
    runPrismaCli(['generate', `--schema=${schemaPath}`], cwd);
  }

  if (
    process.env.DATABASE_URL.startsWith('file:') &&
    (!fs.existsSync(defaultDbFile) || fs.statSync(defaultDbFile).size === 0)
  ) {
    console.log('[boot] Initializing SQLite database schema...');
    runPrismaCli(['db', 'push', `--schema=${schemaPath}`, '--skip-generate'], cwd);
  }
}

async function bootstrap() {
  ensurePrismaReady();

  const [
    { createApp },
    { env },
    { logger },
    { wsHub },
    { queueWorker },
    { scheduledCampaignWorker },
    { initializeWhatsAppOnBoot },
    { createFullBackup },
    { ensureDatabaseSeeded },
  ] = await Promise.all([
    import('./backend/app.js'),
    import('./backend/config/env.js'),
    import('./backend/lib/logger.js'),
    import('./backend/ws/hub.js'),
    import('./backend/services/queue.service.js'),
    import('./backend/services/scheduler.service.js'),
    import('./backend/services/whatsapp.service.js'),
    import('./backend/services/backup.service.js'),
    import('./database/seed.js'),
  ]);

  // 1. Seed initial templates, automation rules, and system settings
  await ensureDatabaseSeeded();

  // 2. Recover any queue jobs interrupted during a previous restart
  await queueWorker.recoverOnStartup();

  // 3. Create Express & HTTP server
  const app = createApp();
  const server = http.createServer(app);

  // 4. Attach authenticated WebSocket Hub
  wsHub.attach(server);

  // 5. Mount Vite in development or serve compiled dist/ in production
  if (env.nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  // 6. Start Message Queue Worker, Scheduled Group Campaign Worker & WhatsApp Gateway
  queueWorker.start(1000);
  scheduledCampaignWorker.start(10000);
  await initializeWhatsAppOnBoot();

  // 7. Schedule daily automatic backup (24h interval)
  const backupTimer = setInterval(() => {
    createFullBackup().catch((err) => {
      logger.error('backup', 'Scheduled automatic backup failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    });
  }, 24 * 60 * 60 * 1000);
  backupTimer.unref();

  server.listen(env.port, '0.0.0.0', () => {
    logger.info('server', `SAKHANET WHATSAPP CENTER running on port ${env.port}`);
  });
}

bootstrap().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
