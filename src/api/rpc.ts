import type { GlobalDsConfig } from './types';

export function getDs(): GlobalDsConfig {
  return window.DS || {
    url: 'http://127.0.0.1:3100/rpc',
    key: '',
    account: '',
    pollMs: 200,
    avatars: true,
  };
}

export function mediaBase(): string {
  return getDs().url.replace(/\/rpc\/?$/, '');
}

export function mediaUrl(id: string): string {
  return `${mediaBase()}/media/${encodeURIComponent(id)}`;
}

export function dsProxyUrl(): string {
  return `${mediaBase()}/ds`;
}

export async function rpc<T = unknown>(f: string, p: Record<string, unknown> = {}): Promise<T> {
  const ds = getDs();
  const res = await fetch(ds.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: ds.key, f, p }),
  });
  const json = (await res.json()) as { ok: boolean; data?: T; error?: { code?: string; message?: string } };
  if (!json.ok) {
    throw new Error(`${json.error?.code || 'ERR'}: ${json.error?.message || 'request failed'}`);
  }
  return json.data as T;
}
