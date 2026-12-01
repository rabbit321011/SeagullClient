import { avatarOf } from './useAvatars';

const COOLDOWN_MS = 2500;
const lastSentAt: Record<string, number> = {};

export interface NotifyMessagePayload {
  account: string;
  conv: string;
  convName: string;
  senderName?: string;
  isGroup?: boolean;
  text: string;
  onOpen?: (account: string, conv: string) => void;
}

export async function sendSystemNotification(
  title: string,
  body: string,
  opts?: { account?: string; conv?: string; iconDataUrl?: string; onClick?: () => void },
): Promise<boolean> {
  // 1. Electron 原生 Windows 通知（无需浏览器授权，支持后台托盘与点击唤起）
  if (window.electronAPI?.notify) {
    try {
      return await window.electronAPI.notify({
        title,
        body,
        account: opts?.account,
        conv: opts?.conv,
        iconDataUrl: opts?.iconDataUrl,
      });
    } catch {
      return false;
    }
  }

  // 2. 浏览器 Notification API 兜底（http://127.0.0.1 或 https:// 下可用）
  if (typeof Notification === 'undefined') return false;
  try {
    let perm = Notification.permission;
    if (perm === 'default') perm = await Notification.requestPermission();
    if (perm !== 'granted') return false;
    const n = new Notification(title, { body, icon: opts?.iconDataUrl });
    n.onclick = () => {
      window.focus();
      opts?.onClick?.();
    };
    return true;
  } catch {
    return false;
  }
}

export function notifyIncomingMessage(payload: NotifyMessagePayload): void {
  const key = `${payload.account}:${payload.conv}`;
  const now = Date.now();
  if (now - (lastSentAt[key] || 0) < COOLDOWN_MS) return;
  lastSentAt[key] = now;

  const title = payload.convName || payload.conv;
  const prefix = payload.isGroup && payload.senderName ? `${payload.senderName}: ` : '';
  const body = (prefix + (payload.text || '[新消息]')).slice(0, 120);
  const av = avatarOf(payload.conv);
  const iconDataUrl = av.src.startsWith('data:image/') ? av.src : undefined;

  sendSystemNotification(title, body, {
    account: payload.account,
    conv: payload.conv,
    iconDataUrl,
    onClick: () => payload.onOpen?.(payload.account, payload.conv),
  });
}
