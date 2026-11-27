// Auth token is kept strictly in JS memory (never localStorage/sessionStorage).
let memoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return memoryAuthToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T>(
  path: string,
  options?: RequestInit & { rawToken?: string }
): Promise<T> {
  const token = options?.rawToken ?? memoryAuthToken;
  const headers = new Headers(options?.headers || {});

  if (!headers.has('Content-Type') && options?.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) {
    const errMsg = json?.error || `HTTP ${res.status}: Permintaan gagal`;
    throw new ApiError(errMsg, res.status);
  }

  return json.data as T;
}

export function resolveMediaDisplayUrl(url: string | null | undefined): string {
  if (!url) return '';
  if (url.startsWith('/api/v1/media/') && memoryAuthToken) {
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}token=${encodeURIComponent(memoryAuthToken)}`;
  }
  return url;
}

export async function uploadMediaFile(file: File): Promise<{
  mediaUrl: string;
  mediaType: 'image' | 'document';
  mediaName: string;
  sizeBytes: number;
}> {
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('Ukuran file maksimal 10 MB');
  }
  const contentBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca file dari perangkat'));
    reader.readAsDataURL(file);
  });

  return apiRequest<{
    mediaUrl: string;
    mediaType: 'image' | 'document';
    mediaName: string;
    sizeBytes: number;
  }>('/api/v1/media/upload', {
    method: 'POST',
    body: JSON.stringify({
      filename: file.name,
      contentBase64,
    }),
  });
}

export function createGatewayWebSocket(
  onMessage: (event: string, data: unknown) => void,
  onStateChange?: (connected: boolean) => void
): () => void {
  const token = memoryAuthToken;
  if (!token) return () => {};

  let closedByClient = false;
  let socket: WebSocket | null = null;
  let retryTimer: number | null = null;

  const connect = () => {
    if (closedByClient) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
    socket = new WebSocket(url);

    socket.onopen = () => {
      onStateChange?.(true);
    };

    socket.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(String(ev.data)) as { event: string; data: unknown };
        onMessage(parsed.event, parsed.data);
      } catch {
        // ignore malformed frames
      }
    };

    socket.onclose = () => {
      onStateChange?.(false);
      if (!closedByClient) {
        retryTimer = window.setTimeout(connect, 3000);
      }
    };

    socket.onerror = () => {
      socket?.close();
    };
  };

  connect();

  return () => {
    closedByClient = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    socket?.close();
  };
}
