import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { verifySessionToken } from '../lib/crypto.js';
import { logger } from '../lib/logger.js';

export type WsEventType =
  | 'whatsapp:status'
  | 'queue:updated'
  | 'message:status'
  | 'system:log'
  | 'webhook:delivered';

export interface WsBroadcastPayload<T = unknown> {
  event: WsEventType;
  data: T;
  timestamp: string;
}

class WebSocketHub {
  private wss: WebSocketServer | null = null;
  private clients = new Set<WebSocket>();

  attach(server: HttpServer): void {
    if (this.wss) return;
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', (ws, req) => {
      try {
        const url = new URL(req.url || '/ws', 'http://localhost');
        const token = url.searchParams.get('token') || '';
        const session = verifySessionToken(token);
        if (!session) {
          ws.close(4001, 'Unauthorized');
          return;
        }

        this.clients.add(ws);
        ws.send(
          JSON.stringify({
            event: 'system:connected',
            data: { username: session.username, role: session.role },
            timestamp: new Date().toISOString(),
          })
        );

        ws.on('close', () => {
          this.clients.delete(ws);
        });

        ws.on('error', () => {
          this.clients.delete(ws);
        });
      } catch {
        ws.close(4000, 'Invalid connection');
      }
    });

    logger.onLog((entry) => {
      this.broadcast('system:log', entry);
    });
  }

  broadcast<T>(event: WsEventType, data: T): void {
    if (!this.wss || this.clients.size === 0) return;
    const message = JSON.stringify({
      event,
      data,
      timestamp: new Date().toISOString(),
    } satisfies WsBroadcastPayload<T>);

    for (const client of this.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    }
  }

  getConnectedCount(): number {
    return this.clients.size;
  }

  close(): void {
    if (this.wss) {
      for (const client of this.clients) {
        client.close();
      }
      this.clients.clear();
      this.wss.close();
      this.wss = null;
    }
  }
}

export const wsHub = new WebSocketHub();
