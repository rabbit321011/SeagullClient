import type { AccountMsgCache, ConvItem, LocalMsg } from './types';

const IDB_NAME = 'seagull-msg-cache-v1';
const IDB_STORE = 'accounts';

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet(key: string): Promise<AccountMsgCache | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as AccountMsgCache) || null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function idbSet(key: string, val: AccountMsgCache): Promise<boolean> {
  const db = await openIdb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(val, key);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

async function idbDelete(key?: string): Promise<boolean> {
  const db = await openIdb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      if (key) store.delete(key);
      else store.clear();
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

function isValidCache(
  raw: unknown,
  account: string,
  sourceUrl: string,
): raw is AccountMsgCache {
  if (!raw || typeof raw !== 'object') return false;
  const c = raw as Partial<AccountMsgCache>;
  if (c.version !== 1) return false;
  if (c.account !== account) return false;
  if (c.sourceUrl !== sourceUrl) return false;
  if (typeof c.pull !== 'number' || !Number.isFinite(c.pull) || c.pull <= 0) return false;
  if (!Array.isArray(c.convs) || !c.threads || typeof c.threads !== 'object') return false;
  return true;
}

/** 清理不该落盘的临时态字段（未确认 outbox、失效 blob: 预览 URL） */
export function buildCleanCachePayload(
  account: string,
  sourceUrl: string,
  pull: number,
  convs: ConvItem[],
  threads: Record<string, LocalMsg[]>,
): AccountMsgCache {
  const cleanConvs: ConvItem[] = convs.map((c) => ({
    number: c.number,
    name: c.name,
    type: c.type,
    permission: c.permission,
    last_date: c.last_date,
    sortAt: c.sortAt,
    ...(c.virtualPeer ? { virtualPeer: true } : {}),
  }));

  const cleanThreads: Record<string, LocalMsg[]> = {};
  for (const [convNum, list] of Object.entries(threads)) {
    const kept: LocalMsg[] = [];
    for (const m of list || []) {
      if (m.pending || m.failed) continue;
      const item: LocalMsg = {
        uid: m.uid,
        dir: m.dir,
        text: m.text,
        from: m.from,
        from_name: m.from_name,
        date: m.date,
      };
      if (m.platform_ts) item.platform_ts = m.platform_ts;
      if (m.message_id) item.message_id = m.message_id;
      if (m.reply_to) item.reply_to = m.reply_to;
      if (m.mentions?.length) item.mentions = [...m.mentions];
      if (m.forwards?.length) item.forwards = [...m.forwards];
      if (m.media?.length) item.media = m.media.map((x) => ({ type: x.type, id: x.id, url: x.url }));
      if (m.recalled) item.recalled = true;
      kept.push(item);
    }
    cleanThreads[convNum] = kept;
  }

  return {
    version: 1,
    sourceUrl,
    account,
    pull,
    savedAt: Date.now(),
    convs: cleanConvs,
    threads: cleanThreads,
  };
}

export async function readAccountMsgCache(
  account: string,
  sourceUrl: string,
): Promise<AccountMsgCache | null> {
  try {
    const raw = window.electronAPI?.readMsgCache
      ? await window.electronAPI.readMsgCache(account)
      : await idbGet(account);
    if (!isValidCache(raw, account, sourceUrl)) return null;
    return raw;
  } catch {
    return null;
  }
}

export async function writeAccountMsgCache(payload: AccountMsgCache): Promise<boolean> {
  try {
    if (window.electronAPI?.writeMsgCache) {
      return await window.electronAPI.writeMsgCache(payload.account, payload);
    }
    return await idbSet(payload.account, payload);
  } catch {
    return false;
  }
}

export function writeAccountMsgCacheSync(payload: AccountMsgCache): boolean {
  try {
    if (window.electronAPI?.writeMsgCacheSync) {
      return window.electronAPI.writeMsgCacheSync(payload.account, payload);
    }
  } catch {
    // ignore
  }
  return false;
}

export async function clearAccountMsgCache(account?: string): Promise<boolean> {
  try {
    if (window.electronAPI?.clearMsgCache) {
      return await window.electronAPI.clearMsgCache(account);
    }
    return await idbDelete(account);
  } catch {
    return false;
  }
}
