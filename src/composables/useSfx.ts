export type SfxName =
  | 'UI_Notif_SendChatMessage'
  | 'UI_Notif_NewChatMessage'
  | 'Object_Interact_NKeyDown_1';

const pools: Partial<Record<SfxName, HTMLAudioElement[]>> = {};
const idxMap: Partial<Record<SfxName, number>> = {};
const lastMap: Partial<Record<SfxName, number>> = {};

function ensurePool(name: SfxName): HTMLAudioElement[] {
  if (pools[name]) return pools[name]!;
  const count = name === 'Object_Interact_NKeyDown_1' ? 4 : 2;
  const list: HTMLAudioElement[] = [];
  for (let i = 0; i < count; i++) {
    const a = new Audio(`./sfx/${name}.wav`);
    a.preload = 'auto';
    list.push(a);
  }
  pools[name] = list;
  idxMap[name] = 0;
  return list;
}

export function playSfx(name: SfxName): void {
  const now = performance.now();
  if (name === 'Object_Interact_NKeyDown_1' && now - (lastMap[name] || 0) < 42) return;
  lastMap[name] = now;
  const pool = ensurePool(name);
  const idx = idxMap[name] || 0;
  const audio = pool[idx % pool.length];
  idxMap[name] = (idx + 1) % pool.length;
  try {
    audio.currentTime = 0;
    const p = audio.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {
    // ignore autoplay restrictions
  }
}
