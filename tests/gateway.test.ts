import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.ALLOW_PRIVATE_WEBHOOKS = 'true';

import { createApp } from '../backend/app.js';
import { prisma, checkDatabaseHealth } from '../backend/lib/prisma.js';
import { ensureDatabaseSeeded } from '../database/seed.js';
import {
  setWhatsAppTransportForTesting,
  type SendMediaInput,
  type SendMessageResult,
  type WaConnectionState,
  type WaSessionSnapshot,
  type WhatsAppTransport,
} from '../backend/services/whatsapp.service.js';
import { queueWorker } from '../backend/services/queue.service.js';
import { scheduledCampaignWorker } from '../backend/services/scheduler.service.js';
import { signHmacSha256, verifyHmacSha256 } from '../backend/lib/crypto.js';
import { isValidWhatsAppPhone, normalizeIndonesianPhone } from '../backend/lib/phone.js';
import {
  buildCustomerTemplateVariables,
  extractTemplateVariables,
  renderTemplate,
} from '../backend/services/template.service.js';
import { createFullBackup, restoreEncryptedBundle } from '../backend/services/backup.service.js';

class MockWhatsAppTransport implements WhatsAppTransport {
  public status: WaConnectionState = 'DISCONNECTED';
  public phoneNumber: string | null = null;
  public qrRaw: string | null = null;
  public qrDataUrl: string | null = null;
  public sentMessages: Array<{ phone: string; text: string }> = [];
  public sentMediaMessages: Array<{
    phone: string;
    caption: string;
    mediaType: 'image' | 'document';
    fileName: string;
    bytes: number;
  }> = [];
  public failNextSend = false;
  public connectCalls = 0;

  async connect(): Promise<void> {
    this.connectCalls++;
    this.status = 'WAITING FOR QR';
    this.qrRaw = '2@MOCK_BAILEYS_QR_PAYLOAD_SAKHANET';
    this.qrDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  }

  simulateQrScanned(phone = '6281100009999'): void {
    this.status = 'CONNECTED';
    this.phoneNumber = phone;
    this.qrRaw = null;
    this.qrDataUrl = null;
  }

  simulateDisconnect(): void {
    this.status = 'RECONNECTING';
  }

  async disconnect(): Promise<void> {
    this.status = 'DISCONNECTED';
    this.qrRaw = null;
    this.qrDataUrl = null;
  }

  async logout(): Promise<void> {
    this.status = 'LOGGED OUT';
    this.phoneNumber = null;
  }

  async wipeSession(): Promise<void> {
    this.status = 'DISCONNECTED';
    this.phoneNumber = null;
  }

  async sendText(phone: string, text: string): Promise<SendMessageResult> {
    if (this.status !== 'CONNECTED') {
      throw new Error('Mock WA not connected');
    }
    if (this.failNextSend) {
      this.failNextSend = false;
      throw new Error('Simulated temporary network error');
    }
    this.sentMessages.push({ phone, text });
    return { providerMsgId: `MOCK-${Date.now()}-${this.sentMessages.length}` };
  }

  async sendMedia(phone: string, media: SendMediaInput): Promise<SendMessageResult> {
    if (this.status !== 'CONNECTED') {
      throw new Error('Mock WA not connected');
    }
    if (this.failNextSend) {
      this.failNextSend = false;
      throw new Error('Simulated temporary media network error');
    }
    this.sentMediaMessages.push({
      phone,
      caption: media.caption || '',
      mediaType: media.mediaType,
      fileName: media.fileName || 'attachment',
      bytes: media.mediaBuffer.length,
    });
    return { providerMsgId: `MOCK-MEDIA-${Date.now()}-${this.sentMediaMessages.length}` };
  }

  getSnapshot(): WaSessionSnapshot {
    return {
      sessionKey: 'sakhanet-primary',
      label: 'SakhaNet Primary Gateway',
      status: this.status,
      phoneNumber: this.phoneNumber,
      pushName: 'SakhaNet Test',
      qrRaw: this.qrRaw,
      qrDataUrl: this.qrDataUrl,
      lastConnectedAt: null,
      lastDisconnectedAt: null,
      lastDisconnectReason: null,
      reconnectAttempts: 0,
      uptimeSeconds: this.status === 'CONNECTED' ? 120 : 0,
      hasSavedCredentials: true,
    };
  }
}

describe('SAKHANET WHATSAPP CENTER — Full Automated Suite', () => {
  const mockTransport = new MockWhatsAppTransport();
  let server: http.Server;
  let baseUrl = '';
  let adminToken = '';
  let apiKey = '';
  let webhookServer: http.Server;
  let webhookUrl = '';
  const receivedWebhooks: Array<{ headers: http.IncomingHttpHeaders; rawBody: string }> = [];

  before(async () => {
    setWhatsAppTransportForTesting(mockTransport);
    await ensureDatabaseSeeded();

    // Ensure fast sending delay during automated tests
    await prisma.systemSetting.upsert({
      where: { key: 'send_delay_ms' },
      update: { value: '500' },
      create: { key: 'send_delay_ms', value: '500', category: 'queue' },
    });

    const app = createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Local mock SakhaNet Billing webhook receiver
    webhookServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        receivedWebhooks.push({ headers: req.headers, rawBody: body });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise<void>((resolve) => {
      webhookServer.listen(0, '127.0.0.1', () => {
        const addr = webhookServer.address() as { port: number };
        webhookUrl = `http://127.0.0.1:${addr.port}/webhook`;
        resolve();
      });
    });
  });

  const createdUploadPaths: string[] = [];
  const createdBackupFiles: string[] = [];

  after(async () => {
    queueWorker.stop();
    scheduledCampaignWorker.stop();
    for (const p of createdUploadPaths) {
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    for (const b of createdBackupFiles) {
      const full = path.resolve(process.cwd(), 'storage', 'backups', b);
      if (fs.existsSync(full)) fs.unlinkSync(full);
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => webhookServer.close(() => resolve()));
    await prisma.$disconnect();
  });

  it('1. Database health & seed verification', async () => {
    const db = await checkDatabaseHealth();
    assert.equal(db.ok, true);
    const tplCount = await prisma.messageTemplate.count();
    assert.ok(tplCount >= 6, 'Default SakhaNet templates must be seeded');
    const ruleCount = await prisma.automationRule.count();
    assert.equal(ruleCount, 7, 'All 7 billing automation rules must be seeded');
  });

  it('2. Admin setup / login & API authentication enforcement', async () => {
    // Protected route must reject unauthenticated requests
    const unauth = await fetch(`${baseUrl}/api/v1/messages`);
    assert.equal(unauth.status, 401);

    const statusRes = await fetch(`${baseUrl}/api/auth/status`);
    const statusJson = (await statusRes.json()) as { data: { needsInitialSetup: boolean } };

    if (statusJson.data.needsInitialSetup) {
      const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'admin',
          fullName: 'Test Admin',
          password: 'TestPassword123!',
        }),
      });
      assert.equal(setupRes.status, 201);
      const setupJson = (await setupRes.json()) as { data: { token: string } };
      adminToken = setupJson.data.token;
    } else {
      // Create or login test user directly via Prisma if DB already has users
      const testUser = await prisma.user.findFirst({ where: { role: 'ADMIN', deletedAt: null } });
      assert.ok(testUser);
      const { createSessionToken } = await import('../backend/lib/crypto.js');
      adminToken = createSessionToken({
        id: testUser.id,
        username: testUser.username,
        role: testUser.role,
      });
    }

    assert.ok(adminToken.length > 20);

    // Create an API Key for REST API tests
    const keyRes = await fetch(`${baseUrl}/api/v1/api-keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ name: 'Test Billing Key' }),
    });
    assert.equal(keyRes.status, 201);
    const keyJson = (await keyRes.json()) as { data: { rawKeyOnce: string } };
    apiKey = keyJson.data.rawKeyOnce;
    assert.ok(apiKey.startsWith('skn_live_'));
  });

  it('3. QR generation, session state transitions, and reconnection', async () => {
    const connRes = await fetch(`${baseUrl}/api/v1/session/connect`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(connRes.status, 200);

    const qrRes = await fetch(`${baseUrl}/api/v1/session/qr`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const qrJson = (await qrRes.json()) as { data: { status: string; qrDataUrl: string } };
    assert.equal(qrJson.data.status, 'WAITING FOR QR');
    assert.ok(qrJson.data.qrDataUrl.startsWith('data:image/png;base64,'));

    mockTransport.simulateDisconnect();
    assert.equal(mockTransport.getSnapshot().status, 'RECONNECTING');

    mockTransport.simulateQrScanned('6281274057800');
    assert.equal(mockTransport.getSnapshot().status, 'CONNECTED');
  });

  it('4. Indonesian phone normalization & validation', () => {
    assert.equal(normalizeIndonesianPhone('0812-7405-7800'), '6281274057800');
    assert.equal(normalizeIndonesianPhone('+62 812 7405 7800'), '6281274057800');
    assert.equal(isValidWhatsAppPhone('081274057800'), true);
    assert.equal(isValidWhatsAppPhone('123'), false);
  });

  it('5. Template variable extraction & rendering', () => {
    const vars = extractTemplateVariables('Halo {nama_pelanggan}, tagihan Rp{nominal}.');
    assert.deepEqual(vars, ['nama_pelanggan', 'nominal']);
    const rendered = renderTemplate('Halo {nama_pelanggan}, tagihan Rp{nominal}.', {
      nama_pelanggan: 'Budi',
      nominal: '175.000',
    });
    assert.equal(rendered, 'Halo Budi, tagihan Rp175.000.');
  });

  it('6. REST API message queuing, idempotency, queue worker processing & retry', async () => {
    const idempKey = `test-idemp-${Date.now()}`;
    const msgRes1 = await fetch(`${baseUrl}/api/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiKey,
      },
      body: JSON.stringify({
        to: '081274057800',
        message: 'Tagihan SakhaNet *Rp200.000* sudah tersedia.',
        type: 'billing',
        customer_id: 'SKN-TEST-01',
        idempotency_key: idempKey,
      }),
    });
    assert.equal(msgRes1.status, 202);
    const json1 = (await msgRes1.json()) as { data: { message_id: string; status: string } };
    assert.equal(json1.data.status, 'queued');

    // Duplicate request with same idempotency key must deduplicate
    const msgRes2 = await fetch(`${baseUrl}/api/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiKey,
      },
      body: JSON.stringify({
        to: '081274057800',
        message: 'Duplicate attempt',
        idempotency_key: idempKey,
      }),
    });
    assert.equal(msgRes2.status, 200);
    const json2 = (await msgRes2.json()) as { data: { message_id: string; deduplicated: boolean } };
    assert.equal(json2.data.deduplicated, true);
    assert.equal(json2.data.message_id, json1.data.message_id);

    // Process queue
    const processed = await queueWorker.processNext();
    assert.equal(processed, true);

    const checkMsg = await prisma.message.findUnique({
      where: { messageCode: json1.data.message_id },
    });
    assert.equal(checkMsg?.status, 'SENT');
    assert.equal(mockTransport.sentMessages.length >= 1, true);
  });

  it('7. Queue failure retry & cancellation of pending messages', async () => {
    const cancelTarget = await fetch(`${baseUrl}/api/v1/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
      body: JSON.stringify({ to: '081299988877', message: 'Pesan untuk dibatalkan' }),
    });
    const cancelJson = (await cancelTarget.json()) as { data: { message_id: string } };

    const cancelResp = await fetch(`${baseUrl}/api/v1/messages/${cancelJson.data.message_id}/cancel`, {
      method: 'POST',
      headers: { 'X-API-Key': apiKey },
    });
    assert.equal(cancelResp.status, 200);

    const cancelledMsg = await prisma.message.findUnique({
      where: { messageCode: cancelJson.data.message_id },
    });
    assert.equal(cancelledMsg?.status, 'CANCELLED');

    // Test retry on temporary failure
    await new Promise((r) => setTimeout(r, 550));
    mockTransport.failNextSend = true;
    const retryTarget = await fetch(`${baseUrl}/api/v1/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
      body: JSON.stringify({ to: '081211122233', message: 'Uji retry otomatis' }),
    });
    const retryJson = (await retryTarget.json()) as { data: { message_id: string } };
    await queueWorker.processNext();

    const afterFail = await prisma.message.findUnique({
      where: { messageCode: retryJson.data.message_id },
      include: { queueJob: true },
    });
    assert.equal(afterFail?.status, 'QUEUED');
    assert.equal(afterFail?.queueJob?.attempts, 1);
  });

  it('8. SakhaNet Billing event automation & idempotency', async () => {
    const eventId = `INV-TEST-${Date.now()}`;
    const res1 = await fetch(`${baseUrl}/api/v1/automation/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
      body: JSON.stringify({
        event_type: 'invoice.created',
        event_id: eventId,
        customer_id: 'SKN-AUTO-1',
        customer_name: 'Siti Rahma',
        phone: '081344556677',
        package_name: 'Fiber 50 Mbps',
        amount: 350000,
        due_date: '25 Desember 2026',
      }),
    });
    assert.equal(res1.status, 202);
    const data1 = (await res1.json()) as { data: { processed: boolean; messageCode: string } };
    assert.equal(data1.data.processed, true);

    const createdMsg = await prisma.message.findUnique({
      where: { messageCode: data1.data.messageCode },
    });
    assert.ok(createdMsg?.body.includes('Siti Rahma'));
    assert.ok(createdMsg?.body.includes('350.000'));
  });

  it('9. Webhook HMAC signature verification & delivery log', async () => {
    const secret = 'sakhanet_test_webhook_secret_123';
    const whRes = await fetch(`${baseUrl}/api/v1/webhooks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Test Billing Receiver',
        url: webhookUrl,
        secret,
        events: ['message.sent', 'message.failed'],
      }),
    });
    assert.equal(whRes.status, 201);
    const whJson = (await whRes.json()) as { data: { id: string } };

    const testRes = await fetch(`${baseUrl}/api/v1/webhooks/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ endpointId: whJson.data.id }),
    });
    assert.equal(testRes.status, 200);
    assert.ok(receivedWebhooks.length >= 1);

    const latest = receivedWebhooks[receivedWebhooks.length - 1];
    const sigHeader = String(latest.headers['x-sakhanet-signature'] || '').replace('sha256=', '');
    const tsHeader = String(latest.headers['x-sakhanet-timestamp'] || '');
    assert.equal(verifyHmacSha256(latest.rawBody, secret, tsHeader, sigHeader), true);

    // Wrong signature must fail verification
    assert.equal(
      verifyHmacSha256(latest.rawBody, 'wrong_secret', tsHeader, signHmacSha256(latest.rawBody, secret, tsHeader)),
      false
    );
  });

  it('10. Encrypted backup & restore cycle', async () => {
    const backup = await createFullBackup();
    createdBackupFiles.push(backup.dbBackup.filename, backup.bundleBackup.filename);
    assert.ok(fs.existsSync(path.resolve(process.cwd(), 'storage', 'backups', backup.dbBackup.filename)));
    assert.ok(fs.existsSync(path.resolve(process.cwd(), 'storage', 'backups', backup.bundleBackup.filename)));

    const restored = await restoreEncryptedBundle(backup.bundleBackup.filename);
    assert.ok(restored.restoredTemplates >= 6);
    assert.ok(restored.restoredSettings >= 5);
  });

  it('11. Billing template QRIS attachment & queue worker media dispatch', async () => {
    const billingTpl = await prisma.messageTemplate.findUnique({ where: { slug: 'tagihan-baru' } });
    assert.ok(billingTpl);
    assert.equal(billingTpl.mediaUrl, '/assets/aistudio/image_ce20c8a0.png');
    assert.equal(billingTpl.mediaType, 'image');
    assert.equal(billingTpl.mediaName, 'QRIS-SKNET-BNG-TMR.png');

    await new Promise((r) => setTimeout(r, 550));
    const qrisSentBefore = mockTransport.sentMediaMessages.length;

    // Drain any queued messages until QRIS billing message from test 8 is dispatched
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 550));
      await queueWorker.processNext();
    }

    const qrisDispatched = mockTransport.sentMediaMessages
      .slice(qrisSentBefore)
      .find((m) => m.fileName === 'QRIS-SKNET-BNG-TMR.png' && m.caption.includes('Siti Rahma'));
    assert.ok(qrisDispatched, 'Billing message must dispatch QRIS image attachment');
    assert.equal(qrisDispatched.mediaType, 'image');
    assert.ok(qrisDispatched.bytes > 1000);
  });

  it('12. File upload & scheduled group campaign automatic execution', async () => {
    // Seed a consented group customer
    await prisma.customer.upsert({
      where: { customerCode: 'SKN-GRP-01' },
      update: {
        name: 'Dewi Anggraini',
        phone: '6281555666777',
        groupTag: 'tagihan-vip',
        serviceState: 'ACTIVE',
        waConsent: true,
        deletedAt: null,
      },
      create: {
        customerCode: 'SKN-GRP-01',
        name: 'Dewi Anggraini',
        phone: '6281555666777',
        groupTag: 'tagihan-vip',
        serviceState: 'ACTIVE',
        waConsent: true,
      },
    });

    // Upload a PDF/TXT attachment
    const sampleContent = Buffer.from('Rekap Tagihan SakhaNet Desember 2026', 'utf-8').toString('base64');
    const upRes = await fetch(`${baseUrl}/api/v1/media/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        filename: 'info-tagihan-desember.txt',
        contentBase64: sampleContent,
      }),
    });
    assert.equal(upRes.status, 201);
    const upJson = (await upRes.json()) as {
      data: { mediaUrl: string; mediaType: 'document'; mediaName: string };
    };
    assert.ok(upJson.data.mediaUrl.startsWith('/api/v1/media/'));
    assert.equal(upJson.data.mediaType, 'document');
    createdUploadPaths.push(
      path.resolve(process.cwd(), 'storage', 'uploads', path.basename(upJson.data.mediaUrl))
    );

    // Unauthenticated media access must be rejected
    const unauthMedia = await fetch(`${baseUrl}${upJson.data.mediaUrl}`);
    assert.equal(unauthMedia.status, 401);

    // Authenticated media preview works
    const authMedia = await fetch(`${baseUrl}${upJson.data.mediaUrl}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(authMedia.status, 200);

    // Create a due scheduled group campaign (scheduled 10 seconds ago so processDueCampaigns triggers immediately)
    const pastDue = new Date(Date.now() - 10_000).toISOString();
    const schedRes = await fetch(`${baseUrl}/api/v1/schedules`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        title: 'Kirim Dokumen Tagihan VIP',
        group_tag: 'tagihan-vip',
        service_state: 'ACTIVE',
        category: 'billing',
        message: 'Halo {nama_pelanggan}, terlampir file info tagihan bulan {periode}.',
        media_url: upJson.data.mediaUrl,
        media_type: upJson.data.mediaType,
        media_name: upJson.data.mediaName,
        scheduled_at: pastDue,
        recurrence: 'ONCE',
      }),
    });
    assert.equal(schedRes.status, 201);
    const schedJson = (await schedRes.json()) as { data: { id: string; status: string } };
    assert.equal(schedJson.data.status, 'SCHEDULED');

    // Run scheduler cycle
    const executedCount = await scheduledCampaignWorker.processDueCampaigns();
    assert.equal(executedCount, 1);

    const updatedSched = await prisma.scheduledCampaign.findUnique({
      where: { id: schedJson.data.id },
    });
    assert.equal(updatedSched?.status, 'COMPLETED');
    assert.equal(updatedSched?.totalRecipients, 1);

    // Process queued scheduled message
    await new Promise((r) => setTimeout(r, 550));
    const mediaBefore = mockTransport.sentMediaMessages.length;
    await queueWorker.processNext();

    const dispatchedDoc = mockTransport.sentMediaMessages
      .slice(mediaBefore)
      .find((m) => m.fileName === 'info-tagihan-desember.txt');
    assert.ok(dispatchedDoc, 'Scheduled group file must be dispatched via sendMedia');
    assert.equal(dispatchedDoc.phone, '6281555666777');
    assert.ok(dispatchedDoc.caption.includes('Dewi Anggraini'));
  });

  it('13. Contact template variables, Paket 5MB/10MB pricing sync & daily JT due-date billing automation', async () => {
    // Seed 2 opted-in active customers on JT tanggal 25: Paket 5MB (100000) and Paket 10MB (150000)
    await prisma.customer.upsert({
      where: { customerCode: 'PPPOE-JT25-A' },
      update: {
        name: 'ANDRE',
        phone: '6285762287674',
        packageName: 'Paket 5MB',
        monthlyFee: 100000,
        dueDay: 25,
        groupTag: 'jt-25',
        serviceState: 'ACTIVE',
        waConsent: true,
        deletedAt: null,
      },
      create: {
        customerCode: 'PPPOE-JT25-A',
        name: 'ANDRE',
        phone: '6285762287674',
        packageName: 'Paket 5MB',
        monthlyFee: 100000,
        dueDay: 25,
        groupTag: 'jt-25',
        serviceState: 'ACTIVE',
        waConsent: true,
      },
    });

    await prisma.customer.upsert({
      where: { customerCode: 'PPPOE-JT25-B' },
      update: {
        name: 'FIRMAN',
        phone: '6282177382938',
        packageName: 'Paket 10MB',
        monthlyFee: 150000,
        dueDay: 25,
        groupTag: 'jt-25',
        serviceState: 'ACTIVE',
        waConsent: true,
        deletedAt: null,
      },
      create: {
        customerCode: 'PPPOE-JT25-B',
        name: 'FIRMAN',
        phone: '6282177382938',
        packageName: 'Paket 10MB',
        monthlyFee: 150000,
        dueDay: 25,
        groupTag: 'jt-25',
        serviceState: 'ACTIVE',
        waConsent: true,
      },
    });

    const vars5 = buildCustomerTemplateVariables({
      customerCode: 'PPPOE-JT25-A',
      name: 'ANDRE',
      phone: '6285762287674',
      packageName: 'Paket 5MB',
      monthlyFee: 100000,
      dueDay: 25,
      groupTag: 'jt-25',
    });
    assert.equal(vars5.nama_pelanggan, 'ANDRE');
    assert.equal(vars5.id_pelanggan, 'PPPOE-JT25-A');
    assert.equal(vars5.paket, 'Paket 5MB');
    assert.equal(vars5.nominal, '100.000');
    assert.ok(vars5.tanggal_jatuh_tempo.startsWith('25 '));
    assert.equal(vars5.no_hp, '6285762287674');
    assert.equal(vars5.kelompok, 'jt-25');

    // Verify creating a Paket 10MB contact auto-enforces monthlyFee 150000
    const cust10Res = await fetch(`${baseUrl}/api/v1/customers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        customerCode: 'SKN-PKG10-TEST',
        name: 'Tester 10MB',
        phone: '081299990010',
        packageName: 'Paket 10MB',
        monthlyFee: 100000,
      }),
    });
    assert.equal(cust10Res.status, 201);
    const cust10Json = (await cust10Res.json()) as {
      data: { packageName: string; monthlyFee: number };
    };
    assert.equal(cust10Json.data.packageName, 'Paket 10MB');
    assert.equal(cust10Json.data.monthlyFee, 150000);

    // Check due-date status & update config via API
    const statusRes = await fetch(`${baseUrl}/api/v1/automation/due-date`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(statusRes.status, 200);

    const putRes = await fetch(`${baseUrl}/api/v1/automation/due-date`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        enabled: true,
        sendTime: '08:00',
        templateSlug: 'tagihan-baru',
      }),
    });
    assert.equal(putRes.status, 200);

    // Run JT day 25 trigger
    const runRes1 = await fetch(`${baseUrl}/api/v1/automation/due-date/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ day: 25 }),
    });
    assert.equal(runRes1.status, 200);
    const runJson1 = (await runRes1.json()) as {
      data: {
        ran: boolean;
        day: number;
        totalMatched: number;
        queuedCount: number;
        deduplicatedCount: number;
      };
    };
    assert.equal(runJson1.data.ran, true);
    assert.equal(runJson1.data.day, 25);
    assert.ok(runJson1.data.queuedCount >= 2);

    // Process queued JT messages and verify QRIS + Rp100.000 body
    const mediaBefore = mockTransport.sentMediaMessages.length;
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 550));
      await queueWorker.processNext();
    }
    const recentMedia = mockTransport.sentMediaMessages.slice(mediaBefore);
    const andreSent = recentMedia.find(
      (m) =>
        m.fileName === 'QRIS-SKNET-BNG-TMR.png' &&
        m.caption.includes('ANDRE') &&
        m.caption.includes('Paket 5MB') &&
        m.caption.includes('Rp100.000')
    );
    const firmanSent = recentMedia.find(
      (m) =>
        m.fileName === 'QRIS-SKNET-BNG-TMR.png' &&
        m.caption.includes('FIRMAN') &&
        m.caption.includes('Paket 10MB') &&
        m.caption.includes('Rp150.000')
    );
    assert.ok(andreSent, 'JT 25 Paket 5MB customer ANDRE must receive QRIS Rp100.000 bill');
    assert.ok(firmanSent, 'JT 25 Paket 10MB customer FIRMAN must receive QRIS Rp150.000 bill');

    // Second run for same JT day in same month must deduplicate (0 new queued)
    const runRes2 = await fetch(`${baseUrl}/api/v1/automation/due-date/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ day: 25 }),
    });
    assert.equal(runRes2.status, 200);
    const runJson2 = (await runRes2.json()) as {
      data: { queuedCount: number; deduplicatedCount: number };
    };
    assert.equal(runJson2.data.queuedCount, 0);
    assert.ok(runJson2.data.deduplicatedCount >= 2);

    // Individual send using only phone number (no customer_id) must still resolve contact variables
    const indKnownRes = await fetch(`${baseUrl}/api/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        to: '085762287674',
        message: 'ID: {id_pelanggan}, Tagihan: Rp{nominal}, JT: {tanggal_jatuh_tempo}',
      }),
    });
    assert.equal(indKnownRes.status, 202);
    const indKnownJson = (await indKnownRes.json()) as { data: { message_id: string } };
    const indKnownMsg = await prisma.message.findUnique({
      where: { messageCode: indKnownJson.data.message_id },
    });
    assert.ok(indKnownMsg?.body.includes('ID: PPPOE-JT25-A'));
    assert.ok(indKnownMsg?.body.includes('Rp100.000'));
    assert.ok(!indKnownMsg?.body.includes('{nominal}'));
    assert.ok(!indKnownMsg?.body.includes('{tanggal_jatuh_tempo}'));

    // Individual send to unknown phone number must replace variables with defaults (no raw {placeholders})
    const indUnknownRes = await fetch(`${baseUrl}/api/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        to: '081273479924',
        message: 'ID: {id_pelanggan}, Tagihan: Rp{nominal}, JT: {tanggal_jatuh_tempo}',
      }),
    });
    assert.equal(indUnknownRes.status, 202);
    const indUnknownJson = (await indUnknownRes.json()) as { data: { message_id: string } };
    const indUnknownMsg = await prisma.message.findUnique({
      where: { messageCode: indUnknownJson.data.message_id },
    });
    assert.ok(indUnknownMsg?.body.includes('Rp100.000'));
    assert.ok(!indUnknownMsg?.body.includes('{nominal}'));
    assert.ok(!indUnknownMsg?.body.includes('{tanggal_jatuh_tempo}'));
  });
});
