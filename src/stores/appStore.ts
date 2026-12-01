import { reactive, computed } from 'vue';
import { getDs, rpc } from '../api/rpc';
import type {
  AccountItem,
  AppSettings,
  ClientItem,
  ConvItem,
  ForwardMsgResult,
  GroupMemberItem,
  LocalMsg,
  MsgOut,
  RequestItem,
  SendSegment,
} from '../api/types';
import { ensureAvatar, setAvatarCache } from '../composables/useAvatars';
import { notifyIncomingMessage } from '../composables/useNotify';
import { playSfx } from '../composables/useSfx';

const PSTORE_KEY = 's4u.store';
const SETTINGS_KEY = 's4u.settings';
const OUTBOX_TTL = 60000;

interface PersistedStore {
  seen?: Record<string, Record<string, number>>;
  muted?: Record<string, Record<string, boolean>>;
  closed?: Record<string, Record<string, boolean>>;
  recalled?: Record<string, Record<string, boolean>>;
  pinned?: Record<string, Record<string, number>>;
  openedAt?: Record<string, Record<string, number>>;
}

interface OutboxItem {
  conv: string;
  text: string;
  at: number;
  entry: LocalMsg;
}

interface AccountSnapshot {
  convs: ConvItem[];
  threads: Record<string, LocalMsg[]>;
  pull: number;
  outbox: OutboxItem[];
  curConv: string | null;
  loaded: boolean;
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || '') as T;
  } catch {
    return fallback;
  }
}

const fileState = window.electronAPI?.readStateSync ? window.electronAPI.readStateSync() : null;
const persisted: PersistedStore = (fileState?.store as PersistedStore) || loadJson<PersistedStore>(PSTORE_KEY, {});
const settings: AppSettings = reactive(fileState?.settings || loadJson<AppSettings>(SETTINGS_KEY, {}));

let saveTimer: number | null = null;
function flushDiskState(): void {
  try {
    localStorage.setItem(PSTORE_KEY, JSON.stringify(persisted));
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota
  }
  if (window.electronAPI?.writeState) {
    window.electronAPI.writeState({
      store: JSON.parse(JSON.stringify(persisted)),
      settings: JSON.parse(JSON.stringify(settings)),
    }).catch(() => {});
  }
}

function scheduleSaveStore(): void {
  if (saveTimer !== null) return;
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    flushDiskState();
  }, 300);
}

export function saveSettings(): void {
  flushDiskState();
}

// 首次升级若 user-state.json 尚不存在，自动把 localStorage 现有状态迁移落盘
if (window.electronAPI?.writeState && !fileState) {
  flushDiskState();
}

function ensureMap<T>(root: Record<string, Record<string, T>> | undefined, field: keyof PersistedStore, acc: string): Record<string, T> {
  if (!persisted[field]) (persisted as Record<string, unknown>)[field] = {};
  const bucket = persisted[field] as Record<string, Record<string, T>>;
  if (!bucket[acc]) bucket[acc] = {};
  return bucket[acc];
}

let uidSeq = 1;
function nextUid(): string {
  return 'm' + (++uidSeq) + '_' + Date.now().toString(36);
}

export type WindowKind = 'contacts' | 'chat' | 'qzone' | 'console';

export const state = reactive({
  accounts: [] as AccountItem[],
  clients: [] as ClientItem[],
  requests: [] as RequestItem[],
  activeAccount: '',
  activeWindow: 'chat' as WindowKind | null,
  snapshots: {} as Record<string, AccountSnapshot>,
  seen: {} as Record<string, number>,
  muted: {} as Record<string, boolean>,
  closed: {} as Record<string, boolean>,
  recalled: {} as Record<string, boolean>,
  pinned: {} as Record<string, number>,
  openedAt: {} as Record<string, number>,
  settings,

  // 选中的联系人行 / 引用目标
  contactsSelIdx: 0,
  replyTarget: null as LocalMsg | null,
  groupMembersCache: {} as Record<string, GroupMemberItem[]>,

  // 弹窗与提示
  viewerSrc: '' as string,
  forwardModal: null as ForwardMsgResult | null,
  toastText: '' as string,
  connectError: '' as string,
});

let toastTimer: number | null = null;
export function showToast(msg: string, ms = 2200): void {
  state.toastText = msg;
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    state.toastText = '';
    toastTimer = null;
  }, ms);
}

export function getSnapshot(acc = state.activeAccount): AccountSnapshot {
  if (!state.snapshots[acc]) {
    state.snapshots[acc] = {
      convs: [],
      threads: {},
      pull: 0,
      outbox: [],
      curConv: null,
      loaded: false,
    };
  }
  return state.snapshots[acc];
}

export const currentSnapshot = computed(() => getSnapshot(state.activeAccount));
export const currentAccountObj = computed(() =>
  state.accounts.find((a) => a.number === state.activeAccount) || null,
);
export const currentConv = computed<ConvItem | null>(() => {
  const snap = currentSnapshot.value;
  if (!snap.curConv) return null;
  return snap.convs.find((c) => c.number === snap.curConv) || null;
});
export const visibleRecentConvs = computed<ConvItem[]>(() =>
  currentSnapshot.value.convs
    .filter((c) => !state.closed[c.number])
    .slice()
    .sort((a, b) => {
      // 1. 置顶永远最前
      const pa = state.pinned[a.number] || 0;
      const pb = state.pinned[b.number] || 0;
      if (pa !== pb) return pb - pa;

      // 2. 未免打扰整体排在免打扰前面（水群不会挤掉重要会话）
      const ma = state.muted[a.number] ? 1 : 0;
      const mb = state.muted[b.number] ? 1 : 0;
      if (ma !== mb) return ma - mb;

      // 3. 同组内部：免打扰组按最新消息/近期打开倒序，未免打扰组按活跃/近期打开倒序
      const ta = ma
        ? Math.max(a.last_date || 0, state.openedAt[a.number] || 0)
        : Math.max(a.sortAt || 0, state.openedAt[a.number] || 0);
      const tb = mb
        ? Math.max(b.last_date || 0, state.openedAt[b.number] || 0)
        : Math.max(b.sortAt || 0, state.openedAt[b.number] || 0);
      return tb - ta;
    }),
);
export const currentMessages = computed<LocalMsg[]>(() => {
  const snap = currentSnapshot.value;
  if (!snap.curConv) return [];
  return snap.threads[snap.curConv] || [];
});

export function isAccountEnabled(num: string): boolean {
  if (state.settings.hidden && state.settings.hidden[num]) return false;
  return !(state.settings.off && state.settings.off[num]);
}

export function isAccountHidden(num: string): boolean {
  return !!(state.settings.hidden && state.settings.hidden[num]);
}

export function removeAccountLocally(num: string): void {
  if (!state.settings.hidden) state.settings.hidden = {};
  state.settings.hidden[num] = true;
  if (state.settings.off) delete state.settings.off[num];
  saveSettings();

  delete state.snapshots[num];
  if (persisted.seen) delete persisted.seen[num];
  if (persisted.muted) delete persisted.muted[num];
  if (persisted.closed) delete persisted.closed[num];
  if (persisted.recalled) delete persisted.recalled[num];
  if (persisted.pinned) delete persisted.pinned[num];
  if (persisted.openedAt) delete persisted.openedAt[num];
  scheduleSaveStore();

  if (state.activeAccount === num) {
    const next = state.accounts.find((a) => !isAccountHidden(a.number) && isAccountEnabled(a.number))
      || state.accounts.find((a) => !isAccountHidden(a.number));
    if (next) switchAccount(next.number);
    else state.activeAccount = '';
  }
  showToast(`已从本应用移出 ${num}（数据层不受影响）`);
}

export function restoreHiddenAccounts(): void {
  state.settings.hidden = {};
  saveSettings();
  loadAccounts(false);
  showToast('已恢复所有已移出账号');
}

export function accountDisplayName(a: AccountItem | null | undefined): string {
  if (!a) return '';
  const custom = state.settings.aliases?.[a.number];
  return (custom || a.alias || '').trim();
}

export function hasUnread(c: ConvItem, acc = state.activeAccount): boolean {
  const mutedMap = acc === state.activeAccount ? state.muted : ensureMap<boolean>(persisted.muted, 'muted', acc);
  const seenMap = acc === state.activeAccount ? state.seen : ensureMap<number>(persisted.seen, 'seen', acc);
  if (mutedMap[c.number]) return false;
  return (c.last_date || 0) > (seenMap[c.number] || 0);
}

export function unreadCountFor(acc: string): number {
  const snap = state.snapshots[acc];
  if (!snap) return 0;
  let n = 0;
  for (const c of snap.convs) {
    if (hasUnread(c, acc)) n++;
  }
  return n;
}

function loadAccMaps(acc: string): void {
  state.seen = reactive({ ...ensureMap<number>(persisted.seen, 'seen', acc) });
  state.muted = reactive({ ...ensureMap<boolean>(persisted.muted, 'muted', acc) });
  state.closed = reactive({ ...ensureMap<boolean>(persisted.closed, 'closed', acc) });
  state.recalled = reactive({ ...ensureMap<boolean>(persisted.recalled, 'recalled', acc) });
  state.pinned = reactive({ ...ensureMap<number>(persisted.pinned, 'pinned', acc) });
  state.openedAt = reactive({ ...ensureMap<number>(persisted.openedAt, 'openedAt', acc) });
}

function flushAccMaps(acc = state.activeAccount): void {
  if (!acc) return;
  if (!persisted.seen) persisted.seen = {};
  if (!persisted.muted) persisted.muted = {};
  if (!persisted.closed) persisted.closed = {};
  if (!persisted.recalled) persisted.recalled = {};
  if (!persisted.pinned) persisted.pinned = {};
  if (!persisted.openedAt) persisted.openedAt = {};
  persisted.seen[acc] = { ...state.seen };
  persisted.muted[acc] = { ...state.muted };
  persisted.closed[acc] = { ...state.closed };
  persisted.recalled[acc] = { ...state.recalled };
  persisted.pinned[acc] = { ...state.pinned };
  persisted.openedAt[acc] = { ...state.openedAt };
  scheduleSaveStore();
}

function harvestAliasesFromConvs(list: Array<{ number: string; name?: string }>): void {
  for (const c of list) {
    const num = String(c.number);
    const acc = state.accounts.find((a) => a.number === num);
    if (acc && !acc.alias && c.name && c.name !== num) {
      acc.alias = c.name;
    }
  }
}

export async function resolveMissingAliases(): Promise<void> {
  for (const a of state.accounts) {
    if (accountDisplayName(a)) continue;
    if (a.kind === 'qq' && a.state === 'online') {
      try {
        const info = await rpc<{ nickname?: string; nick?: string }>('get_stranger_info', {
          account: a.number,
          user_id: Number(a.number),
          no_cache: false,
        });
        const nick = (info?.nickname || info?.nick || '').trim();
        if (nick && nick !== a.number) {
          a.alias = nick;
          continue;
        }
      } catch {
        // fallback below
      }
    }
    try {
      const convs = await rpc<Array<{ number: string; name: string }>>('list_conversation', { account: a.number });
      harvestAliasesFromConvs(convs || []);
    } catch {
      // ignore
    }
  }
}

export async function loadAccounts(initial = false): Promise<void> {
  const prevAlias: Record<string, string> = {};
  for (const a of state.accounts) if (a.alias) prevAlias[a.number] = a.alias;

  try {
    const list = await rpc<Array<{ number: string; alias?: string; state?: string; kind?: string }>>('list_account');
    state.accounts = (list || []).map((a) => {
      const num = String(a.number);
      return {
        number: num,
        alias: a.alias || prevAlias[num] || '',
        state: a.state || 'offline',
        kind: (a.kind === 'virtual' || num.startsWith('v:')) ? 'virtual' : 'qq',
      };
    });
    state.connectError = '';
  } catch (e) {
    state.connectError = e instanceof Error ? e.message : String(e);
    const fallbackAcc = getDs().account;
    if (!state.accounts.length && fallbackAcc) {
      state.accounts = [{ number: String(fallbackAcc), alias: '', state: 'offline', kind: 'qq' }];
    }
  }

  const ds = getDs();
  const exists = state.accounts.some((a) => a.number === state.activeAccount);
  if (!exists && state.accounts.length) {
    const configured = ds.account ? state.accounts.find((a) => a.number === String(ds.account)) : null;
    const picked =
      (configured && isAccountEnabled(configured.number) ? configured : null) ||
      state.accounts.find((a) => a.state === 'online' && isAccountEnabled(a.number)) ||
      state.accounts.find((a) => isAccountEnabled(a.number)) ||
      state.accounts[0];
    state.activeAccount = picked.number;
    ds.account = picked.number;
    loadAccMaps(picked.number);
  }

  for (const a of state.accounts) {
    ensureAvatar(a.number, a.number);
  }

  resolveMissingAliases();

  if (initial && !state.activeWindow) {
    state.activeWindow = 'chat';
  }
}

export async function loadClients(): Promise<void> {
  try {
    const list = await rpc<ClientItem[]>('list_enable_client');
    state.clients = Array.isArray(list) ? list : [];
  } catch {
    state.clients = [];
  }
}

export async function loadRequests(): Promise<void> {
  try {
    const list = await rpc<RequestItem[]>('list_request', { state: 'pending', limit: 100 });
    state.requests = Array.isArray(list) ? list : [];
  } catch {
    // ignore
  }
}

const HISTORICAL_THRESHOLD_MS = 60_000;

function normalizeTsMs(ts?: number): number {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return 0;
  return ts < 1e12 ? ts * 1000 : ts;
}

function effectiveTimeMs(m: { platform_ts?: number; date?: number }): number {
  return normalizeTsMs(m.platform_ts) || normalizeTsMs(m.date) || 0;
}

function isHistoricalMsg(m: { platform_ts?: number; time?: number }, now = Date.now()): boolean {
  const pts = normalizeTsMs(m.platform_ts ?? m.time);
  if (!pts) return false;
  return now - pts > HISTORICAL_THRESHOLD_MS;
}

function insertMsgSorted(list: LocalMsg[], item: LocalMsg): void {
  const t = effectiveTimeMs(item);
  if (!list.length || t >= effectiveTimeMs(list[list.length - 1])) {
    list.push(item);
    return;
  }
  let idx = list.length - 1;
  while (idx > 0 && effectiveTimeMs(list[idx - 1]) > t) {
    idx--;
  }
  list.splice(idx, 0, item);
}

function stripReplyPrefix(text: string, hasReply: boolean): string {
  if (!hasReply) return text;
  return text.replace(/^\[回复\]\s*/, '');
}

function normalizeClaimText(text: string): string {
  return String(text || '').replace(/^\[回复\]\s*/, '').trim();
}

function toLocalMsg(m: MsgOut, recalledMap: Record<string, boolean>): LocalMsg {
  const mid = m.message_id ? String(m.message_id) : undefined;
  const replyTo = m.reply_to ? String(m.reply_to) : undefined;
  const pts = normalizeTsMs(m.platform_ts ?? m.time) || undefined;
  return {
    uid: mid ? `mid_${mid}_${m.date}` : nextUid(),
    dir: m.dir,
    text: stripReplyPrefix(m.text || '', Boolean(replyTo)),
    from: String(m.from || ''),
    from_name: m.from_name || '',
    date: m.date,
    platform_ts: pts,
    message_id: mid,
    reply_to: replyTo,
    mentions: m.mentions,
    forwards: m.forwards,
    media: m.media,
    recalled: m.state === 'recalled' || (mid ? !!recalledMap[mid] : false),
  };
}

function claimOwn(snap: AccountSnapshot, convNumber: string, text: string, date: number, messageId?: string, replyTo?: string): boolean {
  const now = Date.now();
  for (let i = snap.outbox.length - 1; i >= 0; i--) {
    if (now - snap.outbox[i].at > OUTBOX_TTL) snap.outbox.splice(i, 1);
  }
  const normIn = normalizeClaimText(text);
  for (let j = 0; j < snap.outbox.length; j++) {
    const o = snap.outbox[j];
    const normOut = normalizeClaimText(o.text);
    const sameReply = (!o.entry.reply_to && !replyTo) || (o.entry.reply_to === replyTo);
    const sameText = normOut === normIn || (normOut.startsWith('[') && normIn.startsWith('['));
    if (o.conv === convNumber && sameText && sameReply) {
      snap.outbox.splice(j, 1);
      o.entry.date = date;
      o.entry.pending = false;
      if (messageId) o.entry.message_id = messageId;
      return true;
    }
  }
  return false;
}

const WANT_CONV = (() => {
  const m = /[?&]conv=([^&]+)/.exec(location.search);
  return m ? decodeURIComponent(m[1]) : null;
})();
let wantConvUsed = false;

export async function fullLoad(acc = state.activeAccount): Promise<void> {
  if (!acc) return;
  const snap = getSnapshot(acc);
  const accObj = state.accounts.find((a) => a.number === acc);
  const isVirt = accObj?.kind === 'virtual' || acc.startsWith('v:');

  const [convList, virtList] = await Promise.all([
    rpc<Array<{ number: string; name: string; type: 'contact' | 'group'; permission: number; last_date: number }>>(
      'list_conversation',
      { account: acc },
    ),
    isVirt ? rpc<Array<{ number: string; alias: string }>>('list_virtual_account').catch(() => []) : Promise.resolve([]),
  ]);

  harvestAliasesFromConvs(convList || []);

  const seenSet = new Set<string>();
  const convs: ConvItem[] = (convList || []).map((c) => {
    const num = String(c.number);
    seenSet.add(num);
    return {
      number: num,
      name: c.name || num,
      type: c.type,
      permission: c.permission ?? 0,
      last_date: c.last_date || 0,
      sortAt: c.last_date || 0,
    };
  });

  if (virtList?.length) {
    for (const vp of virtList) {
      const num = String(vp.number);
      if (num === acc || seenSet.has(num)) continue;
      convs.push({
        number: num,
        name: vp.alias || num,
        type: 'contact',
        permission: 0,
        last_date: 0,
        sortAt: 0,
        virtualPeer: true,
      });
    }
  }

  convs.sort((a, b) => (b.sortAt || 0) - (a.sortAt || 0));
  snap.convs = convs;

  const res = await rpc<{ messages?: MsgOut[] }>('get', {
    account: acc,
    conversation_number: null,
    date: null,
  });

  const recalledMap = acc === state.activeAccount ? state.recalled : ensureMap<boolean>(persisted.recalled, 'recalled', acc);
  const nextThreads: Record<string, LocalMsg[]> = {};
  for (const c of convs) nextThreads[c.number] = [];
  let maxPull = 0;

  for (const m of res.messages || []) {
    if (!nextThreads[m.conv]) continue;
    if (m.date > maxPull) maxPull = m.date;
    if (m.dir === 'out' && claimOwn(snap, m.conv, m.text, m.date, m.message_id, m.reply_to ? String(m.reply_to) : undefined)) continue;
    nextThreads[m.conv].push(toLocalMsg(m, recalledMap));
  }
  for (const convNum of Object.keys(nextThreads)) {
    nextThreads[convNum].sort((a, b) => {
      const diff = effectiveTimeMs(a) - effectiveTimeMs(b);
      return diff !== 0 ? diff : a.date - b.date;
    });
  }
  snap.threads = nextThreads;
  snap.pull = maxPull;
  snap.loaded = true;

  if (WANT_CONV && !wantConvUsed && convs.some((c) => c.number === WANT_CONV)) {
    snap.curConv = WANT_CONV;
    wantConvUsed = true;
  } else if (!snap.curConv || !convs.some((c) => c.number === snap.curConv)) {
    const firstOpen = convs.find((c) => !(acc === state.activeAccount ? state.closed[c.number] : false));
    snap.curConv = firstOpen?.number || convs[0]?.number || null;
  }

  if (acc === state.activeAccount && snap.curConv) {
    markSeen(snap.curConv);
  }

  for (const c of convs) ensureAvatar(c.number, acc);
}

function isDirectedToMe(m: MsgOut, acc: string, thread: LocalMsg[]): 'at' | 'reply' | null {
  if (m.dir !== 'in') return null;
  // 只认精准 @ 本账号（严格忽略 @全体成员 'all'）
  if (Array.isArray(m.mentions) && m.mentions.some((qq) => String(qq).trim() === acc)) {
    return 'at';
  }
  if (m.reply_to) {
    const rid = String(m.reply_to).trim();
    const quoted = thread.find((x) => x.message_id && String(x.message_id).trim() === rid);
    if (quoted && (quoted.dir === 'out' || quoted.from === acc)) {
      return 'reply';
    }
  }
  return null;
}

let pollBusy = false;
export async function pollCurrent(): Promise<void> {
  const acc = state.activeAccount;
  if (pollBusy || !acc || !isAccountEnabled(acc)) return;
  const snap = getSnapshot(acc);
  if (!snap.loaded) return;

  pollBusy = true;
  try {
    const res = await rpc<{ messages?: MsgOut[] }>('get', {
      account: acc,
      conversation_number: null,
      date: snap.pull || null,
    });
    if (acc !== state.activeAccount) return;
    const msgs = res.messages || [];
    if (!msgs.length) return;

    let unknown = false;
    let liveFresh = 0;
    let reorder = false;
    const now = Date.now();
    const liveTouched = new Set<string>();
    const backfillOnly = new Map<string, number>();
    const dirOf: Record<string, 'in' | 'out'> = {};
    const notifyLatest: Record<string, MsgOut> = {};
    const urgentReason: Record<string, 'at' | 'reply'> = {};
    const inCountByConv: Record<string, number> = {};
    const hasPlatformTsByConv: Record<string, boolean> = {};

    for (const m of msgs) {
      const c = snap.convs.find((x) => x.number === m.conv);
      if (!c) { unknown = true; continue; }
      if (m.date > snap.pull) snap.pull = m.date;

      const hist = isHistoricalMsg(m, now);
      if (normalizeTsMs(m.platform_ts ?? m.time) > 0) hasPlatformTsByConv[m.conv] = true;

      if (m.dir === 'out' && claimOwn(snap, m.conv, m.text, m.date, m.message_id, m.reply_to ? String(m.reply_to) : undefined)) {
        liveTouched.add(m.conv);
        dirOf[m.conv] = 'out';
        continue;
      }

      if (!snap.threads[m.conv]) snap.threads[m.conv] = [];
      insertMsgSorted(snap.threads[m.conv], toLocalMsg(m, state.recalled));

      if (hist) {
        // 历史补拉消息：静默按时间插入，不弹通知、不响音、不抢置顶
        backfillOnly.set(m.conv, Math.max(backfillOnly.get(m.conv) || 0, m.date));
        continue;
      }

      liveTouched.add(m.conv);
      dirOf[m.conv] = m.dir;
      if (m.dir === 'in') {
        inCountByConv[m.conv] = (inCountByConv[m.conv] || 0) + 1;
        notifyLatest[m.conv] = m;
        const directed = isDirectedToMe(m, acc, snap.threads[m.conv] || []);
        if (directed) urgentReason[m.conv] = directed;
        if (!state.muted[m.conv] || directed) liveFresh++;
      }
    }

    if (unknown) {
      await fullLoad(acc);
      return;
    }

    // 仅收到历史补拉的会话：推进已读水位避免产生假红点
    let seenDirty = false;
    for (const [convNum, maxDate] of backfillOnly.entries()) {
      if (liveTouched.has(convNum)) continue;
      const c = snap.convs.find((x) => x.number === convNum);
      if (!c) continue;
      const wasUnread = hasUnread(c, acc);
      c.last_date = Math.max(c.last_date || 0, maxDate);
      if (!wasUnread) {
        state.seen[convNum] = Math.max(state.seen[convNum] || 0, maxDate);
        seenDirty = true;
      }
    }
    if (seenDirty) flushAccMaps(acc);

    for (const convNum of liveTouched) {
      const c = snap.convs.find((x) => x.number === convNum);
      if (!c) continue;
      const list = snap.threads[convNum] || [];
      const lastDate = list.reduce((mx, item) => Math.max(mx, item.date || 0), 0);
      c.last_date = Math.max(c.last_date || 0, lastDate);
      if (!state.muted[c.number] || dirOf[convNum] === 'out') {
        c.sortAt = c.last_date;
        reorder = true;
      }
      if (state.closed[c.number] && !state.muted[c.number]) {
        delete state.closed[c.number];
        flushAccMaps(acc);
      }
    }

    if (reorder) {
      snap.convs.sort((a, b) => (b.sortAt || 0) - (a.sortAt || 0));
    }

    if (snap.curConv && liveTouched.has(snap.curConv) && document.hasFocus() && state.activeWindow === 'chat') {
      markSeen(snap.curConv);
    }

    // 系统弹窗通知（免打扰会话默认不弹，但精准 @我 / 回复我 时穿透提醒；忽略 @全体成员；当前聚焦正在看的同一个会话不弹）
    if (state.settings.notify !== false) {
      const winFocused = document.hasFocus();
      for (const convNum of Object.keys(notifyLatest)) {
        const urgent = urgentReason[convNum];
        if (state.muted[convNum] && !urgent) continue;
        // 兜底：若数据层尚未透出 platform_ts，单次轮询同会话涌入 >= 5 条视为补拉批次，不弹通知
        if (!hasPlatformTsByConv[convNum] && (inCountByConv[convNum] || 0) >= 5) continue;
        const isViewingNow = winFocused && state.activeWindow === 'chat' && snap.curConv === convNum;
        if (isViewingNow) continue;
        const c = snap.convs.find((x) => x.number === convNum);
        const lastM = notifyLatest[convNum];
        const urgentTag = state.muted[convNum] && urgent
          ? (urgent === 'at' ? '[有人@你] ' : '[回复了你] ')
          : '';
        notifyIncomingMessage({
          account: acc,
          conv: convNum,
          convName: c?.name || convNum,
          senderName: lastM.from_name,
          isGroup: c?.type === 'group',
          text: urgentTag + (lastM.text || ''),
          onOpen: (targetAcc, targetConv) => {
            if (targetAcc && targetAcc !== state.activeAccount) switchAccount(targetAcc);
            if (targetConv) openConversation(targetConv);
          },
        });
      }
    }

    if (liveFresh > 0 && document.hasFocus()) {
      playSfx('UI_Notif_NewChatMessage');
    }
  } catch {
    // ignore transient poll error
  } finally {
    pollBusy = false;
  }
}

export function markSeen(convNumber: string): void {
  const c = currentSnapshot.value.convs.find((x) => x.number === convNumber);
  if (!c) return;
  if ((state.seen[convNumber] || 0) < (c.last_date || 0)) {
    state.seen[convNumber] = c.last_date || 0;
    flushAccMaps();
  }
}

export function switchAccount(num: string): void {
  if (!num || num === state.activeAccount) return;
  flushAccMaps(state.activeAccount);
  state.activeAccount = num;
  getDs().account = num;
  state.replyTarget = null;
  loadAccMaps(num);
  const snap = getSnapshot(num);
  if (!snap.loaded) {
    fullLoad(num).catch((e) => showToast('加载会话失败：' + (e instanceof Error ? e.message : String(e))));
  }
}

export function touchOpened(convNumber: string): void {
  if (!convNumber) return;
  const now = Date.now();
  if (now - (state.openedAt[convNumber] || 0) < 3000) return;
  state.openedAt[convNumber] = now;
  flushAccMaps();
}

export function openConversation(convNumber: string, markOpened = false): void {
  if (state.closed[convNumber]) {
    delete state.closed[convNumber];
    flushAccMaps();
  }
  if (markOpened) touchOpened(convNumber);
  currentSnapshot.value.curConv = convNumber;
  state.replyTarget = null;
  state.activeWindow = 'chat';
  markSeen(convNumber);
}

export function closeCurrentConversation(): void {
  const snap = currentSnapshot.value;
  const cur = snap.curConv;
  if (!cur) return;

  const listBefore = visibleRecentConvs.value;
  const pos = listBefore.findIndex((c) => c.number === cur);

  state.closed[cur] = true;
  flushAccMaps();
  state.replyTarget = null;

  const rem = visibleRecentConvs.value;
  if (rem.length > 0) {
    const nextPos = Math.min(pos >= 0 ? pos : 0, rem.length - 1);
    snap.curConv = rem[nextPos].number;
    markSeen(snap.curConv);
  } else {
    snap.curConv = null;
  }
}

export function toggleMute(convNumber: string): void {
  if (!convNumber) return;
  state.muted[convNumber] = !state.muted[convNumber];
  flushAccMaps();
}

export function togglePin(convNumber: string): void {
  if (!convNumber) return;
  if (state.pinned[convNumber]) {
    delete state.pinned[convNumber];
    showToast('已取消置顶');
  } else {
    state.pinned[convNumber] = Date.now();
    showToast('已置顶');
  }
  flushAccMaps();
}

export async function bulkAction(acc: string, what: 'mute' | 'mutegroups' | 'close'): Promise<void> {
  const list = await rpc<Array<{ number: string; type: 'contact' | 'group' }>>('list_conversation', { account: acc });
  const isAct = acc === state.activeAccount;
  const mutedMap = isAct ? state.muted : ensureMap<boolean>(persisted.muted, 'muted', acc);
  const closedMap = isAct ? state.closed : ensureMap<boolean>(persisted.closed, 'closed', acc);

  for (const x of list || []) {
    const num = String(x.number);
    if (what === 'mute') mutedMap[num] = true;
    else if (what === 'mutegroups') { if (x.type === 'group') mutedMap[num] = true; }
    else closedMap[num] = true;
  }

  if (isAct) {
    flushAccMaps(acc);
    if (what === 'close') currentSnapshot.value.curConv = null;
  } else {
    scheduleSaveStore();
  }
  showToast(what === 'mutegroups' ? '已将所有群设为免打扰' : what === 'mute' ? '已全部免打扰' : '已全部关闭聊天');
}

/* ================= 发送消息（支持 segments 图文混排 + 引用 + @ + 视频/文件） ================= */

const FILE_REF = /%\[([^\]]+)\]/g;
const AT_REF = /@\[(\d+|all)\]/g;
const IMG_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];
const VID_EXT = ['mp4', 'mov', 'webm', 'mkv', 'avi'];
const AUD_EXT = ['amr', 'mp3', 'wav', 'ogg', 'm4a', 'flac', 'silk'];

function kindOfPath(p: string): 'image' | 'video' | 'record' | 'file' {
  const m = /\.([a-z0-9]+)$/i.exec(p);
  const ext = m ? m[1].toLowerCase() : '';
  if (IMG_EXT.includes(ext)) return 'image';
  if (VID_EXT.includes(ext)) return 'video';
  if (AUD_EXT.includes(ext)) return 'record';
  return 'file';
}

function parseTextToSegments(raw: string): { segments: SendSegment[]; previewText: string; firstLocalImg: string | null } {
  const segments: SendSegment[] = [];
  let previewText = '';
  let firstLocalImg: string | null = null;

  // 先按 %[路径] 拆，再在每段纯文本里解析 @[qq]
  const pushTextWithAt = (chunk: string) => {
    let last = 0;
    AT_REF.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = AT_REF.exec(chunk)) !== null) {
      if (m.index > last) {
        const s = chunk.slice(last, m.index);
        segments.push({ type: 'text', text: s });
        previewText += s;
      }
      segments.push({ type: 'at', qq: m[1] });
      previewText += `@${m[1]} `;
      last = m.index + m[0].length;
    }
    if (last < chunk.length) {
      const tail = chunk.slice(last);
      segments.push({ type: 'text', text: tail });
      previewText += tail;
    }
  };

  let last = 0;
  FILE_REF.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = FILE_REF.exec(raw)) !== null) {
    if (m.index > last) pushTextWithAt(raw.slice(last, m.index));
    const path = (m[1] || '').trim();
    if (path) {
      const kind = kindOfPath(path);
      segments.push({ type: kind, file: path });
      previewText += kind === 'image' ? '[图片]' : kind === 'video' ? '[视频]' : kind === 'record' ? '[语音]' : '[文件]';
      if (kind === 'image' && !firstLocalImg) {
        firstLocalImg = 'file:///' + path.replace(/\\/g, '/').replace(/^\/+/, '');
      }
    }
    last = m.index + m[0].length;
  }
  if (last < raw.length) pushTextWithAt(raw.slice(last));

  return { segments, previewText: previewText.trim() || raw, firstLocalImg };
}

export async function sendComposerText(text: string): Promise<void> {
  const conv = currentConv.value;
  if (!conv || !text.trim()) return;
  const acc = state.activeAccount;
  const snap = getSnapshot(acc);

  const parsed = parseTextToSegments(text);
  const segs: SendSegment[] = [...parsed.segments];
  const replyId = state.replyTarget?.message_id;
  if (replyId) {
    segs.unshift({ type: 'reply', id: replyId });
  }
  state.replyTarget = null;

  const entry: LocalMsg = {
    uid: nextUid(),
    dir: 'out',
    text: parsed.previewText,
    from: acc,
    from_name: accountDisplayName(currentAccountObj.value) || acc,
    date: Date.now(),
    reply_to: replyId,
    pending: true,
    localSrc: parsed.firstLocalImg,
    localKind: parsed.firstLocalImg ? 'image' : undefined,
  };

  if (!snap.threads[conv.number]) snap.threads[conv.number] = [];
  snap.threads[conv.number].push(entry);
  snap.outbox.push({ conv: conv.number, text: entry.text, at: Date.now(), entry });
  touchOpened(conv.number);
  playSfx('UI_Notif_SendChatMessage');

  try {
    const res = await rpc<{ state?: string }>('send', {
      account: acc,
      conversation_number: conv.number,
      segments: segs,
    });
    if (!res || res.state === 'failed') {
      entry.failed = true;
      entry.pending = false;
    }
  } catch (e) {
    entry.failed = true;
    entry.pending = false;
    showToast('发送失败：' + (e instanceof Error ? e.message : String(e)));
  }
}

export function sendFileBlob(file: File): void {
  const conv = currentConv.value;
  if (!conv || !file) return;
  const acc = state.activeAccount;
  const snap = getSnapshot(acc);

  const mime = file.type || '';
  const kind: 'image' | 'video' | 'record' | 'file' = mime.startsWith('image/')
    ? 'image'
    : mime.startsWith('video/')
      ? 'video'
      : mime.startsWith('audio/')
        ? 'record'
        : kindOfPath(file.name);

  const label = kind === 'image' ? '[图片]' : kind === 'video' ? '[视频]' : kind === 'record' ? '[语音]' : '[文件]';

  // 仅当明确配置 sameHost: true（同机部署）时才直接传本地路径；跨机/隧道部署走 base64:// 上传字节
  const localDiskPath = getDs().sameHost && window.electronAPI?.getPathForFile
    ? window.electronAPI.getPathForFile(file)
    : '';
  if (localDiskPath) {
    const fileUri = 'file:///' + localDiskPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const entry: LocalMsg = {
      uid: nextUid(),
      dir: 'out',
      text: kind === 'file' && file.name ? `${label} ${file.name}` : label,
      from: acc,
      from_name: accountDisplayName(currentAccountObj.value) || acc,
      date: Date.now(),
      pending: true,
      localSrc: kind === 'image' || kind === 'video' ? fileUri : null,
      localKind: kind,
    };
    if (!snap.threads[conv.number]) snap.threads[conv.number] = [];
    snap.threads[conv.number].push(entry);
    snap.outbox.push({ conv: conv.number, text: label, at: Date.now(), entry });
    touchOpened(conv.number);
    playSfx('UI_Notif_SendChatMessage');

    rpc<{ state?: string }>('send', {
      account: acc,
      conversation_number: conv.number,
      current_type: kind,
      current: localDiskPath,
    })
      .then((res) => {
        if (!res || res.state === 'failed') {
          entry.failed = true;
          entry.pending = false;
        }
      })
      .catch((e) => {
        entry.failed = true;
        entry.pending = false;
        showToast('文件发送失败：' + (e instanceof Error ? e.message : String(e)));
      });
    return;
  }

  // 跨机/隧道部署走 base64://（受数据层当前 8MB JSON 上限约束，约 5.5MB 原始文件）
  if (file.size > 5.5 * 1024 * 1024) {
    showToast('文件超过 5.5MB，当前数据层 JSON 上限 8MB，需后端提供流式上传接口');
    return;
  }

  const fr = new FileReader();
  fr.onload = async () => {
    const dataUrl = String(fr.result);
    const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const entry: LocalMsg = {
      uid: nextUid(),
      dir: 'out',
      text: kind === 'file' && file.name ? `${label} ${file.name}` : label,
      from: acc,
      from_name: accountDisplayName(currentAccountObj.value) || acc,
      date: Date.now(),
      pending: true,
      localSrc: kind === 'image' || kind === 'video' ? dataUrl : null,
      localKind: kind,
    };
    if (!snap.threads[conv.number]) snap.threads[conv.number] = [];
    snap.threads[conv.number].push(entry);
    snap.outbox.push({ conv: conv.number, text: label, at: Date.now(), entry });
    touchOpened(conv.number);
    playSfx('UI_Notif_SendChatMessage');

    try {
      const res = await rpc<{ state?: string }>('send', {
        account: acc,
        conversation_number: conv.number,
        current_type: kind,
        current: 'base64://' + b64,
      });
      if (!res || res.state === 'failed') {
        entry.failed = true;
        entry.pending = false;
      }
    } catch (e) {
      entry.failed = true;
      entry.pending = false;
      showToast('文件发送失败：' + (e instanceof Error ? e.message : String(e)));
    }
  };
  fr.readAsDataURL(file);
}

/** 复制图片到系统剪贴板（Electron 原生支持 PNG/JPG/GIF，WebP 自动通过 Canvas 转 PNG 兜底） */
export async function copyImageToClipboard(src: string): Promise<void> {
  if (!src) return;
  try {
    if (window.electronAPI?.copyImage) {
      const ok = await window.electronAPI.copyImage(src);
      if (ok) {
        showToast('已复制图片');
        return;
      }
    }
    // 兜底：通过 Canvas 转成标准 PNG（解决 WebP / 纯浏览器 Clipboard API 限制）
    const pngDataUrl = await new Promise<string>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) { reject(new Error('no canvas')); return; }
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error('load failed'));
      img.src = src;
    });
    if (window.electronAPI?.copyImage) {
      const ok2 = await window.electronAPI.copyImage(pngDataUrl);
      if (ok2) { showToast('已复制图片'); return; }
    }
    const resp = await fetch(pngDataUrl);
    const blob = await resp.blob();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    showToast('已复制图片');
  } catch {
    showToast('复制图片失败');
  }
}

/* ================= 扩展交互：撤回 / 戳一戳 / 合并转发 / 历史补拉 / 权限 / 退群 ================= */

export async function recallMessage(msg: LocalMsg): Promise<void> {
  if (!msg.message_id) {
    showToast('该消息没有 message_id，无法撤回');
    return;
  }
  try {
    await rpc('delete_msg', { account: state.activeAccount, message_id: msg.message_id });
    msg.recalled = true;
    state.recalled[msg.message_id] = true;
    flushAccMaps();
    showToast('消息已撤回');
  } catch (e) {
    showToast('撤回失败：' + (e instanceof Error ? e.message : String(e)));
  }
}

export async function pokeUser(userId: string, groupId?: string): Promise<void> {
  if (!userId) return;
  try {
    const p: Record<string, unknown> = { account: state.activeAccount, user_id: Number(userId) };
    if (groupId) p.group_id = Number(groupId);
    await rpc('send_poke', p);
    showToast('已戳一戳对方');
  } catch (e) {
    showToast('戳一戳失败：' + (e instanceof Error ? e.message : String(e)));
  }
}

export async function openForward(forwardId: string): Promise<void> {
  try {
    const res = await rpc<ForwardMsgResult>('get_forward_msg', {
      account: state.activeAccount,
      forward_id: forwardId,
    });
    state.forwardModal = res;
  } catch (e) {
    showToast('读取合并转发失败：' + (e instanceof Error ? e.message : String(e)));
  }
}

export async function syncConvHistory(convNumber: string, count = 20): Promise<void> {
  try {
    const r = await rpc<{ fetched?: number; inserted?: number }>('sync_history', {
      account: state.activeAccount,
      conversation_number: convNumber,
      count,
    });
    await fullLoad(state.activeAccount);
    showToast(`补拉完成：获取 ${r.fetched ?? 0} 条，新增 ${r.inserted ?? 0} 条`);
  } catch (e) {
    showToast('补拉历史失败：' + (e instanceof Error ? e.message : String(e)));
  }
}

export async function fetchGroupMembers(groupId: string, force = false): Promise<GroupMemberItem[]> {
  const key = `${state.activeAccount}:${groupId}`;
  if (!force && state.groupMembersCache[key]) return state.groupMembersCache[key];
  try {
    const list = await rpc<GroupMemberItem[]>('get_group_member_list', {
      account: state.activeAccount,
      group_id: Number(groupId),
      no_cache: force,
    });
    state.groupMembersCache[key] = Array.isArray(list) ? list : [];
    return state.groupMembersCache[key];
  } catch {
    return [];
  }
}

export async function updatePermission(acc: string, permission: number, convNumber?: string): Promise<void> {
  const p: Record<string, unknown> = { account: acc, permission };
  if (convNumber) p.conversation_number = convNumber;
  await rpc('set_permission', p);
  if (convNumber && acc === state.activeAccount) {
    const c = currentSnapshot.value.convs.find((x) => x.number === convNumber);
    if (c) c.permission = permission;
  }
  showToast(`权限已更新为 ${permission}`);
}

export async function leaveGroup(groupId: string): Promise<void> {
  await rpc('set_group_leave', { account: state.activeAccount, group_id: Number(groupId) });
  await fullLoad(state.activeAccount);
  showToast('已退出该群');
}

export async function updateProfilePicture(acc: string, dataUrl: string): Promise<void> {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  await rpc('set_profile_picture', { account: acc, image: 'base64://' + b64 });
  setAvatarCache(acc, dataUrl);
  showToast('头像已更新');
}

let timersStarted = false;
export async function bootApp(): Promise<void> {
  await loadAccounts(true);
  await Promise.all([
    fullLoad(state.activeAccount).catch((e) => {
      state.connectError = e instanceof Error ? e.message : String(e);
    }),
    loadClients(),
    loadRequests(),
  ]);
  if (!timersStarted) {
    timersStarted = true;
    const ms = getDs().pollMs || 200;
    window.setInterval(() => { pollCurrent(); }, ms);
    window.setInterval(() => { loadRequests(); }, 10000);
    window.electronAPI?.onOpenConv((p) => {
      if (p.account && p.account !== state.activeAccount) switchAccount(p.account);
      if (p.conv) openConversation(p.conv);
    });
    window.electronAPI?.onStateChanged?.((data) => {
      if (data?.store) {
        const s = data.store as PersistedStore;
        persisted.seen = s.seen || {};
        persisted.muted = s.muted || {};
        persisted.closed = s.closed || {};
        persisted.recalled = s.recalled || {};
        persisted.pinned = s.pinned || {};
        persisted.openedAt = s.openedAt || {};
        if (state.activeAccount) loadAccMaps(state.activeAccount);
      }
      if (data?.settings) {
        Object.keys(settings).forEach((k) => delete (settings as Record<string, unknown>)[k]);
        Object.assign(settings, data.settings);
      }
      try {
        localStorage.setItem(PSTORE_KEY, JSON.stringify(persisted));
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      } catch {
        // ignore
      }
      showToast('已同步外部状态变更');
    });
  }
}
