export interface GlobalDsConfig {
  url: string;
  key: string;
  account: string;
  pollMs?: number;
  avatars?: boolean;
  /** 仅当客户端与 SuperSeagullSystem 在同一台机器时设为 true，才直接传本地路径 */
  sameHost?: boolean;
}

export interface ElectronAPI {
  isElectron: boolean;
  notify: (payload: {
    title: string;
    body: string;
    account?: string;
    conv?: string;
    iconDataUrl?: string;
  }) => Promise<boolean>;
  onOpenConv: (cb: (payload: { account?: string; conv?: string }) => void) => () => void;
  readStateSync?: () => { store?: Record<string, unknown>; settings?: AppSettings } | null;
  writeState?: (data: { store: Record<string, unknown>; settings: AppSettings }) => Promise<boolean>;
  readMsgCache?: (account: string) => Promise<AccountMsgCache | null>;
  writeMsgCache?: (account: string, data: AccountMsgCache) => Promise<boolean>;
  writeMsgCacheSync?: (account: string, data: AccountMsgCache) => boolean;
  clearMsgCache?: (account?: string) => Promise<boolean>;
  onStateChanged?: (cb: (data: { store?: Record<string, unknown>; settings?: AppSettings }) => void) => () => void;
  getPathForFile?: (file: File) => string;
  copyImage?: (src: string) => Promise<boolean>;
  deepseekChat?: (req: {
    key: string;
    payload: Record<string, unknown>;
  }) => Promise<{ ok: boolean; status: number; text: string }>;
  quit: () => Promise<void>;
}

declare global {
  interface Window {
    DS?: GlobalDsConfig;
    electronAPI?: ElectronAPI;
  }
}

export type AccountState = 'online' | 'offline' | 'need_login' | 'rate_limited' | 'disabled' | string;
export type AccountKind = 'qq' | 'virtual';

export interface AccountItem {
  number: string;
  alias: string;
  state: AccountState;
  kind: AccountKind;
}

export interface ClientItem {
  name: string;
  label: string;
  supports_signin: boolean;
}

export interface ConvItem {
  number: string;
  name: string;
  type: 'contact' | 'group';
  permission: number;
  last_date: number;
  sortAt: number;
  virtualPeer?: boolean;
}

export interface MediaRef {
  type: string;
  id: string | null;
  url: string | null;
}

export interface MsgOut {
  date: number;
  platform_ts?: number;
  time?: number;
  conv: string;
  dir: 'in' | 'out';
  kind: string;
  from: string;
  from_name: string;
  text: string;
  message_id?: string;
  reply_to?: string;
  mentions?: string[];
  forwards?: string[];
  media?: MediaRef[];
  state?: string;
}

export interface LocalMsg {
  uid: string;
  dir: 'in' | 'out';
  text: string;
  from: string;
  from_name: string;
  date: number;
  platform_ts?: number;
  message_id?: string;
  reply_to?: string;
  mentions?: string[];
  forwards?: string[];
  media?: MediaRef[];
  pending?: boolean;
  failed?: boolean;
  recalled?: boolean;
  localSrc?: string | null;
  localKind?: 'image' | 'video' | 'record' | 'file';
}

export type SendSegment =
  | { type: 'text'; text: string }
  | { type: 'reply'; id: string }
  | { type: 'at'; qq: string }
  | { type: 'image' | 'video' | 'record' | 'file'; file: string; name?: string }
  | { type: 'face'; id: string };

export interface RequestItem {
  id: number;
  account: string;
  request_type: 'friend' | 'group';
  sub_type: string;
  flag: string;
  user_id: string;
  group_id: string;
  invitor_id: string;
  comment: string;
  state: string;
  reason: string;
  platform_ts: number;
  created_at: number;
  handled_at: number;
}

export interface GroupMemberItem {
  user_id: number | string;
  nickname?: string;
  card?: string;
  role?: string;
}

export interface GroupNoticeItem {
  notice_id?: string;
  id?: string;
  sender_id?: number | string;
  publish_time?: number;
  message?: { text?: string };
  content?: string;
  text?: string;
}

export interface ForwardMsgResult {
  id: string;
  cached: boolean;
  messages: Array<Record<string, unknown>>;
}

export interface QzonePost {
  tid: string;
  uin?: number | string;
  name?: string;
  nickname?: string;
  content?: string;
  time?: number;
  created_time?: number;
  createTime?: string;
  images?: Array<string | { url?: string; url1?: string; url2?: string; url3?: string; smallurl?: string }>;
  pics?: Array<string | { url?: string; url1?: string; url2?: string; url3?: string; smallurl?: string }>;
  pic?: Array<string | { url?: string; url1?: string; url2?: string; url3?: string; smallurl?: string }>;
  commentlist?: Array<Record<string, unknown>>;
  comments?: Array<Record<string, unknown>>;
  comment_num?: number;
  cmtnum?: number;
  is_private?: boolean;
  ugc_right?: number;
  [k: string]: unknown;
}

export interface DsSettings {
  key?: string;
  model?: string;
  effort?: 'off' | 'low' | 'high';
}

export interface DsStats {
  hit: number;
  miss: number;
  lastHit: number;
}

export interface AppSettings {
  off?: Record<string, boolean>;
  hidden?: Record<string, boolean>;
  aliases?: Record<string, string>;
  notify?: boolean;
  ds?: DsSettings;
  dsStats?: DsStats;
}

export interface AccountMsgCache {
  version: 1;
  sourceUrl: string;
  account: string;
  pull: number;
  savedAt: number;
  convs: ConvItem[];
  threads: Record<string, LocalMsg[]>;
}
