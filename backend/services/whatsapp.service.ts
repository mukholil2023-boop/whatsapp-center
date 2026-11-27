import fs from 'node:fs';
import path from 'node:path';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
  type WASocket,
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import pino from 'pino';
import QRCode from 'qrcode';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { toWhatsAppJid } from '../lib/phone.js';
import { wsHub } from '../ws/hub.js';
import { dispatchWebhookEvent } from './webhook.service.js';

export type WaConnectionState =
  | 'DISCONNECTED'
  | 'WAITING FOR QR'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'LOGGED OUT'
  | 'ERROR';

export interface WaSessionSnapshot {
  sessionKey: string;
  label: string;
  status: WaConnectionState;
  phoneNumber: string | null;
  pushName: string | null;
  qrRaw: string | null;
  qrDataUrl: string | null;
  lastConnectedAt: string | null;
  lastDisconnectedAt: string | null;
  lastDisconnectReason: string | null;
  reconnectAttempts: number;
  uptimeSeconds: number;
  hasSavedCredentials: boolean;
}

export interface SendMessageResult {
  providerMsgId: string;
}

export interface SendMediaInput {
  caption?: string;
  mediaBuffer: Buffer;
  mediaType: 'image' | 'document';
  fileName?: string;
  mimetype?: string;
}

export interface WhatsAppTransport {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  logout(): Promise<void>;
  wipeSession(): Promise<void>;
  sendText(phone: string, text: string): Promise<SendMessageResult>;
  sendMedia(phone: string, media: SendMediaInput): Promise<SendMessageResult>;
  getSnapshot(): WaSessionSnapshot;
}

const SESSION_KEY = 'sakhanet-primary';
const MAX_RECONNECT_ATTEMPTS = 5;

export class BaileysWhatsAppService implements WhatsAppTransport {
  private sock: WASocket | null = null;
  private status: WaConnectionState = 'DISCONNECTED';
  private phoneNumber: string | null = null;
  private pushName: string | null = null;
  private qrRaw: string | null = null;
  private qrDataUrl: string | null = null;
  private lastConnectedAt: Date | null = null;
  private lastDisconnectedAt: Date | null = null;
  private lastDisconnectReason: string | null = null;
  private reconnectAttempts = 0;
  private uptimeStartedAt: Date | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private manualDisconnect = false;
  private connectInProgress = false;
  private sessionDir: string;

  constructor(sessionDir?: string) {
    this.sessionDir = path.join(sessionDir || env.waSessionDir, SESSION_KEY);
    fs.mkdirSync(this.sessionDir, { recursive: true });
  }

  private hasSavedCreds(): boolean {
    const credsPath = path.join(this.sessionDir, 'creds.json');
    return fs.existsSync(credsPath);
  }

  private async persistSessionState(): Promise<void> {
    try {
      await prisma.whatsappSession.upsert({
        where: { sessionKey: SESSION_KEY },
        update: {
          status: this.status,
          phoneNumber: this.phoneNumber,
          pushName: this.pushName,
          lastConnectedAt: this.lastConnectedAt,
          lastDisconnectedAt: this.lastDisconnectedAt,
          lastDisconnectReason: this.lastDisconnectReason,
          reconnectAttempts: this.reconnectAttempts,
          uptimeStartedAt: this.uptimeStartedAt,
        },
        create: {
          sessionKey: SESSION_KEY,
          label: 'SakhaNet Primary Gateway',
          status: this.status,
          phoneNumber: this.phoneNumber,
          pushName: this.pushName,
          lastConnectedAt: this.lastConnectedAt,
          lastDisconnectedAt: this.lastDisconnectedAt,
          lastDisconnectReason: this.lastDisconnectReason,
          reconnectAttempts: this.reconnectAttempts,
          uptimeStartedAt: this.uptimeStartedAt,
        },
      });
    } catch (err) {
      logger.error('whatsapp', 'Failed to persist session state to DB', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private broadcastState(): void {
    wsHub.broadcast('whatsapp:status', this.getSnapshot());
  }

  private async setStatus(
    newStatus: WaConnectionState,
    extra?: { reason?: string; clearQr?: boolean }
  ): Promise<void> {
    this.status = newStatus;
    if (extra?.reason !== undefined) {
      this.lastDisconnectReason = extra.reason;
    }
    if (extra?.clearQr) {
      this.qrRaw = null;
      this.qrDataUrl = null;
    }
    await this.persistSessionState();
    this.broadcastState();
  }

  getSnapshot(): WaSessionSnapshot {
    const uptimeSeconds =
      this.status === 'CONNECTED' && this.uptimeStartedAt
        ? Math.max(0, Math.floor((Date.now() - this.uptimeStartedAt.getTime()) / 1000))
        : 0;

    return {
      sessionKey: SESSION_KEY,
      label: 'SakhaNet Primary Gateway',
      status: this.status,
      phoneNumber: this.phoneNumber,
      pushName: this.pushName,
      qrRaw: this.qrRaw,
      qrDataUrl: this.qrDataUrl,
      lastConnectedAt: this.lastConnectedAt ? this.lastConnectedAt.toISOString() : null,
      lastDisconnectedAt: this.lastDisconnectedAt ? this.lastDisconnectedAt.toISOString() : null,
      lastDisconnectReason: this.lastDisconnectReason,
      reconnectAttempts: this.reconnectAttempts,
      uptimeSeconds,
      hasSavedCredentials: this.hasSavedCreds(),
    };
  }

  async initOnBoot(): Promise<void> {
    // Reset stale CONNECTED state in DB on boot before real socket verification
    await this.setStatus('DISCONNECTED', { clearQr: true });
    if (this.hasSavedCreds()) {
      logger.info('whatsapp', 'Saved WhatsApp credentials found, attempting automatic reconnect');
      await this.connect().catch((err) => {
        logger.warn('whatsapp', 'Initial auto-reconnect failed', {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }
  }

  async connect(): Promise<void> {
    if (this.connectInProgress) return;
    if (this.status === 'CONNECTED' && this.sock?.user) return;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.connectInProgress = true;
    this.manualDisconnect = false;

    try {
      fs.mkdirSync(this.sessionDir, { recursive: true });
      await this.setStatus('CONNECTING', { reason: '' });

      const { state, saveCreds } = await useMultiFileAuthState(this.sessionDir);
      let version: [number, number, number] | undefined;
      try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.version;
      } catch {
        version = undefined;
      }

      const baileysLogger = pino({ level: 'silent' });
      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, baileysLogger),
        },
        logger: baileysLogger,
        browser: Browsers.ubuntu('SakhaNet Gateway'),
        printQRInTerminal: false,
        syncFullHistory: false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
      });

      this.sock = sock;

      sock.ev.on('creds.update', async () => {
        await saveCreds();
      });

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            this.qrRaw = qr;
            this.qrDataUrl = await QRCode.toDataURL(qr, {
              width: 280,
              margin: 2,
              color: { dark: '#0A1120', light: '#FFFFFF' },
            });
            await this.setStatus('WAITING FOR QR');
            logger.info('whatsapp', 'QR code generated from Baileys auth stream');
          } catch (err) {
            logger.error('whatsapp', 'Failed to render QR code image', {
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }

        if (connection === 'connecting') {
          if (!this.qrRaw) {
            await this.setStatus('CONNECTING');
          }
        }

        if (connection === 'open') {
          const rawJid = sock.user?.id || '';
          const phone = rawJid.split(':')[0].split('@')[0] || null;
          this.phoneNumber = phone;
          this.pushName = sock.user?.name || null;
          this.lastConnectedAt = new Date();
          this.uptimeStartedAt = new Date();
          this.reconnectAttempts = 0;
          await this.setStatus('CONNECTED', { reason: '', clearQr: true });
          logger.info('whatsapp', 'WhatsApp connected via Baileys', { phoneNumber: phone });
          await dispatchWebhookEvent('whatsapp.connected', {
            sessionKey: SESSION_KEY,
            phoneNumber: phone,
            pushName: this.pushName,
            connectedAt: this.lastConnectedAt.toISOString(),
          }).catch(() => {});
        }

        if (connection === 'close') {
          const boomErr = lastDisconnect?.error as Boom | undefined;
          const statusCode = boomErr?.output?.statusCode;
          const reasonMessage = boomErr?.message || `Connection closed (${statusCode || 'unknown'})`;
          this.lastDisconnectedAt = new Date();
          this.uptimeStartedAt = null;
          this.sock = null;

          if (this.manualDisconnect) {
            await this.setStatus('DISCONNECTED', { reason: 'Disconnected by administrator', clearQr: true });
            await dispatchWebhookEvent('whatsapp.disconnected', {
              sessionKey: SESSION_KEY,
              reason: 'Disconnected by administrator',
            }).catch(() => {});
            return;
          }

          if (statusCode === DisconnectReason.loggedOut) {
            this.phoneNumber = null;
            this.pushName = null;
            this.reconnectAttempts = 0;
            await this.setStatus('LOGGED OUT', {
              reason: 'Sesi WhatsApp logout dari perangkat utama. Hapus sesi atau scan QR ulang.',
              clearQr: true,
            });
            logger.warn('whatsapp', 'WhatsApp session logged out (401)');
            await dispatchWebhookEvent('whatsapp.disconnected', {
              sessionKey: SESSION_KEY,
              reason: 'Logged out from primary device',
            }).catch(() => {});
            return;
          }

          if (this.reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
            this.reconnectAttempts += 1;
            const delayMs = Math.min(32000, 2000 * Math.pow(2, this.reconnectAttempts - 1));
            await this.setStatus('RECONNECTING', {
              reason: `${reasonMessage} — mencoba hubung ulang (${this.reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})`,
              clearQr: true,
            });
            logger.warn('whatsapp', `Reconnecting in ${delayMs}ms`, {
              attempt: this.reconnectAttempts,
              statusCode,
            });
            this.reconnectTimer = setTimeout(() => {
              this.connect().catch(() => {});
            }, delayMs);
          } else {
            await this.setStatus('ERROR', {
              reason: `Gagal tersambung ulang setelah ${MAX_RECONNECT_ATTEMPTS} percobaan: ${reasonMessage}`,
              clearQr: true,
            });
            logger.error('whatsapp', 'Max reconnect attempts reached', { statusCode, reasonMessage });
            await dispatchWebhookEvent('whatsapp.disconnected', {
              sessionKey: SESSION_KEY,
              reason: reasonMessage,
            }).catch(() => {});
          }
        }
      });

      // Track real delivery & read receipts from WhatsApp servers (never fabricated)
      sock.ev.on('messages.update', async (updates) => {
        for (const u of updates) {
          const providerMsgId = u.key?.id;
          const receiptStatus = u.update?.status;
          if (!providerMsgId || receiptStatus === undefined || receiptStatus === null) continue;

          // Baileys WAMessageStatus: 2 = SERVER_ACK (sent), 3 = DELIVERY_ACK (delivered), 4 = READ
          const msg = await prisma.message.findFirst({ where: { providerMsgId } });
          if (!msg) continue;

          if (receiptStatus === 3 && msg.status !== 'DELIVERED' && msg.status !== 'READ') {
            const now = new Date();
            const updated = await prisma.message.update({
              where: { id: msg.id },
              data: { status: 'DELIVERED', deliveredAt: now },
            });
            wsHub.broadcast('message:status', updated);
            await dispatchWebhookEvent('message.delivered', {
              message_id: updated.messageCode,
              to: updated.recipientPhone,
              delivered_at: now.toISOString(),
            }).catch(() => {});
          } else if (receiptStatus >= 4 && msg.status !== 'READ') {
            const now = new Date();
            const updated = await prisma.message.update({
              where: { id: msg.id },
              data: {
                status: 'READ',
                deliveredAt: msg.deliveredAt || now,
                readAt: now,
              },
            });
            wsHub.broadcast('message:status', updated);
            await dispatchWebhookEvent('message.read', {
              message_id: updated.messageCode,
              to: updated.recipientPhone,
              read_at: now.toISOString(),
            }).catch(() => {});
          }
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memulai koneksi Baileys';
      logger.error('whatsapp', 'Failed to initialize Baileys socket', { error: msg });
      await this.setStatus('ERROR', { reason: msg, clearQr: true });
    } finally {
      this.connectInProgress = false;
    }
  }

  async disconnect(): Promise<void> {
    this.manualDisconnect = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.sock) {
      try {
        await this.sock.end(undefined);
      } catch {
        // ignore close errors
      }
      this.sock = null;
    }
    this.uptimeStartedAt = null;
    this.reconnectAttempts = 0;
    await this.setStatus('DISCONNECTED', {
      reason: 'Koneksi diputuskan oleh administrator',
      clearQr: true,
    });
    logger.info('whatsapp', 'WhatsApp disconnected manually');
  }

  async logout(): Promise<void> {
    this.manualDisconnect = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.sock) {
      try {
        await this.sock.logout();
      } catch {
        try {
          await this.sock.end(undefined);
        } catch {
          // ignore
        }
      }
      this.sock = null;
    }
    this.phoneNumber = null;
    this.pushName = null;
    this.uptimeStartedAt = null;
    this.reconnectAttempts = 0;
    await this.setStatus('LOGGED OUT', {
      reason: 'Logout dari sesi WhatsApp berhasil',
      clearQr: true,
    });
    logger.info('whatsapp', 'WhatsApp session logged out');
  }

  async wipeSession(): Promise<void> {
    await this.disconnect();
    if (fs.existsSync(this.sessionDir)) {
      fs.rmSync(this.sessionDir, { recursive: true, force: true });
    }
    fs.mkdirSync(this.sessionDir, { recursive: true });
    this.phoneNumber = null;
    this.pushName = null;
    this.lastConnectedAt = null;
    this.lastDisconnectReason = 'Sesi autentikasi lokal dihapus';
    await this.setStatus('DISCONNECTED', { clearQr: true });
    logger.info('whatsapp', 'Local WhatsApp session credentials wiped');
  }

  async sendText(phone: string, text: string): Promise<SendMessageResult> {
    if (this.status !== 'CONNECTED' || !this.sock || !this.sock.user) {
      throw new Error(`WhatsApp belum terhubung (status saat ini: ${this.status})`);
    }
    const jid = toWhatsAppJid(phone);
    const result = await this.sock.sendMessage(jid, { text });
    const providerMsgId = result?.key?.id || `wa-${Date.now()}`;
    return { providerMsgId };
  }

  async sendMedia(phone: string, media: SendMediaInput): Promise<SendMessageResult> {
    if (this.status !== 'CONNECTED' || !this.sock || !this.sock.user) {
      throw new Error(`WhatsApp belum terhubung (status saat ini: ${this.status})`);
    }
    const jid = toWhatsAppJid(phone);
    const content =
      media.mediaType === 'image'
        ? {
            image: media.mediaBuffer,
            ...(media.caption ? { caption: media.caption } : {}),
          }
        : {
            document: media.mediaBuffer,
            fileName: media.fileName || 'dokumen-sakhanet.pdf',
            mimetype: media.mimetype || 'application/octet-stream',
            ...(media.caption ? { caption: media.caption } : {}),
          };
    const result = await this.sock.sendMessage(jid, content);
    const providerMsgId = result?.key?.id || `wa-${Date.now()}`;
    return { providerMsgId };
  }
}

/**
 * Pluggable transport singleton (defaults to real BaileysWhatsAppService; tests may swap with MockWhatsAppTransport).
 */
let activeTransport: WhatsAppTransport = new BaileysWhatsAppService();

export function getWhatsAppService(): WhatsAppTransport {
  return activeTransport;
}

export function setWhatsAppTransportForTesting(transport: WhatsAppTransport): void {
  activeTransport = transport;
}

export async function initializeWhatsAppOnBoot(): Promise<void> {
  if (activeTransport instanceof BaileysWhatsAppService) {
    await activeTransport.initOnBoot();
  }
}
