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

export interface UploadedMediaResult {
  id: string;
  ref: string;
  size: number;
  filename: string;
}

/** 流式上传二进制文件到数据层 POST /media/upload（不走 base64，支持最高 5GB，并回调上传进度） */
export function uploadMediaFile(
  file: File,
  onProgress?: (pct: number) => void,
): Promise<UploadedMediaResult> {
  const ds = getDs();
  const filename = file.name || 'file.bin';
  const url = `${mediaBase()}/media/upload?filename=${encodeURIComponent(filename)}`;

  return new Promise<UploadedMediaResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.setRequestHeader('x-seagull-key', ds.key);
    xhr.setRequestHeader('content-type', file.type || 'application/octet-stream');

    if (onProgress) {
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
        }
      };
    }

    xhr.onload = () => {
      try {
        const json = JSON.parse(xhr.responseText || '{}') as {
          ok?: boolean;
          data?: UploadedMediaResult;
          error?: { code?: string; message?: string };
        };
        if (xhr.status >= 200 && xhr.status < 300 && json.ok && json.data?.ref) {
          onProgress?.(100);
          resolve(json.data);
          return;
        }
        const code = json.error?.code || `HTTP_${xhr.status}`;
        const msg = json.error?.message || xhr.statusText || 'upload failed';
        reject(new Error(`${code}: ${msg}`));
      } catch {
        reject(new Error(`HTTP ${xhr.status}: invalid upload response`));
      }
    };

    xhr.onerror = () => reject(new Error('网络错误，文件上传中断'));
    xhr.onabort = () => reject(new Error('文件上传已取消'));
    xhr.send(file);
  });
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
