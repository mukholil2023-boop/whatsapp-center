import crypto from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { decryptSecret, signHmacSha256 } from '../lib/crypto.js';
import { validateSafeExternalUrl } from '../lib/phone.js';
import { logger } from '../lib/logger.js';
import { wsHub } from '../ws/hub.js';

export type WebhookEventName =
  | 'message.queued'
  | 'message.sent'
  | 'message.delivered'
  | 'message.read'
  | 'message.failed'
  | 'whatsapp.connected'
  | 'whatsapp.disconnected'
  | 'webhook.test';

export interface WebhookDispatchResult {
  endpointId: string;
  deliveryId: string;
  success: boolean;
  responseCode: number | null;
  latencyMs: number;
  error?: string;
}

export async function dispatchWebhookEvent(
  event: WebhookEventName,
  data: Record<string, unknown>,
  options?: { onlyEndpointId?: string }
): Promise<WebhookDispatchResult[]> {
  const endpoints = await prisma.webhookEndpoint.findMany({
    where: {
      deletedAt: null,
      isActive: true,
      ...(options?.onlyEndpointId ? { id: options.onlyEndpointId } : {}),
    },
  });

  const results: WebhookDispatchResult[] = [];

  for (const endpoint of endpoints) {
    let subscribed: string[] = [];
    try {
      subscribed = JSON.parse(endpoint.events) as string[];
    } catch {
      subscribed = [];
    }

    if (event !== 'webhook.test' && !subscribed.includes(event)) {
      continue;
    }

    const urlCheck = validateSafeExternalUrl(endpoint.url);
    if (!urlCheck.valid) {
      const deliveryId = crypto.randomUUID();
      await prisma.webhookLog.create({
        data: {
          endpointId: endpoint.id,
          deliveryId,
          event,
          payload: JSON.stringify(data),
          status: 'FAILED',
          errorMessage: urlCheck.reason || 'URL diblokir',
        },
      });
      results.push({
        endpointId: endpoint.id,
        deliveryId,
        success: false,
        responseCode: null,
        latencyMs: 0,
        error: urlCheck.reason,
      });
      continue;
    }

    const secret = decryptSecret(endpoint.secretEncrypted) || '';
    const deliveryId = crypto.randomUUID();
    const maxAttempts = Math.max(1, Math.min(5, endpoint.maxRetries || 3));
    let delivered = false;
    let finalCode: number | null = null;
    let finalLatency = 0;
    let finalError: string | undefined;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const timestamp = String(Math.floor(Date.now() / 1000));
      const envelope = JSON.stringify({
        id: deliveryId,
        event,
        timestamp,
        data,
      });
      const signature = secret ? signHmacSha256(envelope, secret, timestamp) : '';
      const start = Date.now();

      try {
        const response = await fetch(endpoint.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'SakhaNet-WhatsApp-Gateway/1.0',
            'X-SakhaNet-Event': event,
            'X-SakhaNet-Delivery-Id': deliveryId,
            'X-SakhaNet-Timestamp': timestamp,
            ...(signature ? { 'X-SakhaNet-Signature': `sha256=${signature}` } : {}),
          },
          body: envelope,
          signal: AbortSignal.timeout(endpoint.timeoutMs || 8000),
        });

        finalLatency = Date.now() - start;
        finalCode = response.status;
        const bodyText = (await response.text()).slice(0, 1000);

        if (response.ok) {
          await prisma.webhookLog.create({
            data: {
              endpointId: endpoint.id,
              deliveryId,
              event,
              payload: envelope,
              responseCode: response.status,
              responseBody: bodyText,
              latencyMs: finalLatency,
              attempt,
              status: 'SUCCESS',
            },
          });
          delivered = true;
          wsHub.broadcast('webhook:delivered', {
            endpointId: endpoint.id,
            event,
            status: 'SUCCESS',
            responseCode: response.status,
            latencyMs: finalLatency,
          });
          break;
        } else {
          finalError = `HTTP ${response.status}: ${bodyText || response.statusText}`;
          await prisma.webhookLog.create({
            data: {
              endpointId: endpoint.id,
              deliveryId,
              event,
              payload: envelope,
              responseCode: response.status,
              responseBody: bodyText,
              latencyMs: finalLatency,
              attempt,
              status: 'FAILED',
              errorMessage: finalError,
            },
          });
        }
      } catch (err) {
        finalLatency = Date.now() - start;
        finalError = err instanceof Error ? err.message : 'Network error';
        await prisma.webhookLog.create({
          data: {
            endpointId: endpoint.id,
            deliveryId,
            event,
            payload: envelope,
            latencyMs: finalLatency,
            attempt,
            status: 'FAILED',
            errorMessage: finalError,
          },
        });
      }

      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
      }
    }

    if (!delivered) {
      logger.warn('webhook', `Webhook delivery failed after ${maxAttempts} attempts`, {
        endpointId: endpoint.id,
        event,
        error: finalError,
      });
    }

    results.push({
      endpointId: endpoint.id,
      deliveryId,
      success: delivered,
      responseCode: finalCode,
      latencyMs: finalLatency,
      error: finalError,
    });
  }

  return results;
}
