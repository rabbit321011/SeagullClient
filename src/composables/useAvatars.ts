import { reactive } from 'vue';
import { getDs, rpc } from '../api/rpc';

const SPRITES = ['Nami', 'Nil', 'Kathy', 'Sake', 'Lynn', 'Ben'];
const CONCURRENCY = 6;

const cache = reactive<Record<string, string | null>>({});
const pending = new Set<string>();
const queue: Array<{ qq: string; acc: string }> = [];
let activeCount = 0;

export function spriteFor(number: string): string {
  let h = 0;
  const s = String(number || '');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return SPRITES[h % SPRITES.length];
}

export function avatarOf(number: string): { src: string; px: 'auto' | 'pixelated' } {
  const real = cache[String(number)];
  if (real) return { src: real, px: 'auto' };
  return { src: `./spr/${spriteFor(number)}.png`, px: 'pixelated' };
}

export function setAvatarCache(qq: string, dataUrl: string): void {
  cache[String(qq)] = dataUrl;
}

function pump(): void {
  while (activeCount < CONCURRENCY && queue.length > 0) {
    const job = queue.shift();
    if (!job) break;
    if (job.qq in cache) {
      pending.delete(job.qq);
      continue;
    }
    activeCount++;
    rpc<{ image: string | null }>('get_profile_picture', {
      account: job.acc,
      friend_qq_number: job.qq,
    })
      .then((r) => {
        cache[job.qq] = r?.image || null;
      })
      .catch(() => {
        cache[job.qq] = null;
      })
      .finally(() => {
        pending.delete(job.qq);
        activeCount--;
        pump();
      });
  }
}

export function ensureAvatar(qq: string, account?: string): void {
  const ds = getDs();
  if (ds.avatars === false || !qq) return;
  const key = String(qq);
  if (key in cache || pending.has(key)) return;
  const acc = account || ds.account;
  if (!acc) return;
  pending.add(key);
  queue.push({ qq: key, acc });
  pump();
}
