import { mediaUrl } from './rpc';
import type { ConvItem, DsSettings, DsStats, LocalMsg } from './types';

const CONTEXT_LIMIT = 500;
const MAX_IMAGES = 20;
const MAX_IMAGE_BYTES = 128 * 1024;
const MAX_IMAGE_DIM = 1280;

function isPlaceholderOnly(t: string): boolean {
  return /^(\[[^\]]*\]\s*)+$/.test(String(t || '').trim());
}

function compressToJpeg(dataUrl: string, targetBytes: number): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (!w || !h) { resolve(null); return; }

      const s = Math.min(1, MAX_IMAGE_DIM / Math.max(w, h));
      let cw = Math.max(1, Math.round(w * s));
      let ch = Math.max(1, Math.round(h * s));

      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      if (!ctx) { resolve(null); return; }

      const draw = () => {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, cw, ch);
        ctx.drawImage(img, 0, 0, cw, ch);
      };
      draw();

      let guard = 0;
      const tryQuality = (q: number) => {
        if (++guard > 24) { resolve(canvas.toDataURL('image/jpeg', 0.3)); return; }
        const out = canvas.toDataURL('image/jpeg', q);
        const bytes = Math.round((out.length - out.indexOf(',') - 1) * 3 / 4);
        if (bytes <= targetBytes) { resolve(out); return; }
        if (q > 0.32) { tryQuality(Math.max(0.3, q - 0.1)); return; }
        cw = Math.max(48, Math.round(cw * 0.75));
        ch = Math.max(32, Math.round(ch * 0.75));
        canvas.width = cw;
        canvas.height = ch;
        draw();
        tryQuality(0.6);
      };
      tryQuality(0.82);
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

async function mediaDataUrl(id: string): Promise<string | null> {
  try {
    const r = await fetch(mediaUrl(id));
    if (!r.ok) return null;
    const blob = await r.blob();
    const raw = await new Promise<string | null>((resolve) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => resolve(null);
      fr.readAsDataURL(blob);
    });
    if (!raw) return null;
    return await compressToJpeg(raw, MAX_IMAGE_BYTES);
  } catch {
    return null;
  }
}

export async function generateContinuation(
  conv: ConvItem,
  messages: LocalMsg[],
  dsCfg: DsSettings,
  onUsage?: (statsDelta: { hit: number; miss: number }) => void,
): Promise<string> {
  const key = (dsCfg.key || '').trim();
  if (!key) throw new Error('请先在控制台 → AI 续写设置填入 DeepSeek Key');

  let start = Math.max(0, messages.length - CONTEXT_LIMIT);
  start -= start % 50;
  if (start < 0) start = 0;

  const parts: Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }> = [];
  let buf = '';
  let budget = MAX_IMAGES;

  const who = (m: LocalMsg) =>
    m.dir === 'in' ? (conv.type === 'group' ? (m.from_name || '对方') : conv.name) : '我';

  for (let i = start; i < messages.length; i++) {
    const m = messages[i];
    const pics = (m.media || []).filter((x) => x.type === 'image' && x.id);
    if (!pics.length) {
      if (m.text) buf += `${who(m)}: ${m.text}\n`;
      continue;
    }
    if (m.text && !isPlaceholderOnly(m.text)) buf += `${who(m)}: ${m.text}\n`;
    else buf += `${who(m)}: [图片]\n`;

    if (pics[0].id && budget > 0) {
      budget--;
      const du = await mediaDataUrl(pics[0].id);
      if (du) {
        if (buf) { parts.push({ type: 'text', text: buf }); buf = ''; }
        parts.push({ type: 'image_url', image_url: { url: du } });
      }
    }
  }
  if (buf) parts.push({ type: 'text', text: buf });
  if (!parts.length) throw new Error('当前会话暂无上下文');

  parts.push({
    type: 'text',
    text: '\n以上是最近的聊天记录（图片按出现顺序附在对应位置）。请写出「我」的下一条消息。',
  });

  const effort = dsCfg.effort || 'low';
  const body: Record<string, unknown> = {
    model: (dsCfg.model || 'deepseek-chat').trim(),
    messages: [
      {
        role: 'system',
        content:
          '你要续写聊天记录里「我」这一方的下一条消息。\n\n【最高要求：语气必须高度还原】\n你必须完全模仿聊天记录里「我」本人的说话方式，包括：\n· 用词习惯、口头禅、网络用语、方言词\n· 句子长短、是否拆成好几条短句、是否用逗号代替句号\n· 标点习惯（常常不打句号、连用？？、用～、用…）\n· emoji / 颜文字 / 表情的使用频率和种类\n· 语气词（啊、吧、呢、嘛、诶、草、哈…）\n· 错别字、重复字、随手缩写、不完整的句子\n\n读起来必须像同一个人紧接着说的话。\n绝对不要比对方平时更书面、更礼貌、更完整、更有条理。\n不要总结、不要解释、不要加引号、不要加「我:」前缀。\n只输出那一条消息的正文。',
      },
      { role: 'user', content: parts },
    ],
    stream: false,
    max_tokens: 4000,
  };

  if (effort === 'off') {
    body.thinking = { type: 'disabled' };
    body.temperature = 1.0;
  } else {
    body.thinking = { type: 'enabled' };
    body.reasoning_effort = effort === 'high' ? 'high' : 'low';
  }

  let status = 0;
  let ok = false;
  let txt = '';
  if (window.electronAPI?.deepseekChat) {
    // Electron 主进程直连 DeepSeek（无 CORS 限制，也不再依赖数据层公网 /ds 代理）
    const res = await window.electronAPI.deepseekChat({ key, payload: body });
    status = res.status;
    ok = res.ok;
    txt = res.text;
  } else {
    const r = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
    });
    status = r.status;
    ok = r.ok;
    txt = await r.text();
  }
  if (!ok) throw new Error(`HTTP ${status} ${txt.slice(0, 160)}`);
  const j = JSON.parse(txt) as {
    usage?: { prompt_cache_hit_tokens?: number; prompt_cache_miss_tokens?: number };
    choices?: Array<{ message?: { content?: unknown; reasoning_content?: string }; finish_reason?: string }>;
  };
  if (j.usage && onUsage) {
    const hit = Number(j.usage.prompt_cache_hit_tokens || 0);
    const miss = Number(j.usage.prompt_cache_miss_tokens || 0);
    if (hit || miss) onUsage({ hit, miss });
  }
  const ch = j.choices?.[0];
  let out = ch?.message?.content;
  if (Array.isArray(out)) {
    out = out.map((p: { text?: string; content?: string }) => p?.text || p?.content || '').join('');
  }
  const finalStr = String(out || '').trim();
  if (!finalStr) {
    if (ch?.message?.reasoning_content) throw new Error('只返回了思考内容');
    throw new Error('模型返回空内容');
  }
  return finalStr;
}

export function formatDsStats(s?: DsStats): string {
  if (!s || (!s.hit && !s.miss)) return '缓存命中：还没有数据（按一次 Tab 续写后显示）';
  const last = Math.round((s.lastHit || 0) * 100);
  const total = Math.round((s.hit / (s.hit + s.miss)) * 100);
  return `缓存命中：最近 ${last}%　累计 ${total}%（命中 ${s.hit} / 未命中 ${s.miss} token）`;
}
