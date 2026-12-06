<script setup lang="ts">
import { computed } from 'vue';
import {
  isAccountEnabled,
  state,
  switchAccount,
  unreadCountFor,
  type WindowKind,
} from '../stores/appStore';
import { loadQzoneList } from '../stores/qzoneStore';

export interface DockEntry {
  key: string;
  label: string;
  icon: string;
  kind: WindowKind;
  account?: string;
  badge?: number;
  badgeColor?: string;
}

const entries = computed<DockEntry[]>(() => {
  const list: DockEntry[] = [];
  const enabledAccs = state.accounts.filter((a) => isAccountEnabled(a.number));
  enabledAccs.forEach((a, i) => {
    const suffix = i === 0 ? '' : String(i + 1);
    list.push({
      key: `contacts:${a.number}`,
      label: `好友${suffix}`,
      icon: './spr/Friend.png',
      kind: 'contacts',
      account: a.number,
    });
    list.push({
      key: `chat:${a.number}`,
      label: `聊天${suffix}`,
      icon: './spr/RECHAT.png',
      kind: 'chat',
      account: a.number,
      badge: unreadCountFor(a.number),
      badgeColor: '#BE3A2B',
    });
  });

  // 复活原版「新鲜事」图标作为 QQ 空间
  list.push({
    key: 'qzone',
    label: '新鲜事',
    icon: './spr/News.png',
    kind: 'qzone',
  });

  list.push({
    key: 'console',
    label: '控制台',
    icon: './spr/setting.png',
    kind: 'console',
    badge: state.requests.length,
    badgeColor: '#D97706',
  });

  return list;
});

const props = withDefaults(defineProps<{
  stageW?: number;
  stageH?: number;
}>(), {
  stageW: 1355,
  stageH: 1021,
});

const positioned = computed(() => {
  const arr = entries.value;
  const total = arr.length;
  const sw = props.stageW || 1355;
  const maxSpan = Math.max(360, sw - 180);
  const step = total > 1 ? Math.min(150, Math.max(92, Math.floor(maxSpan / total))) : 150;
  const startLeft = Math.round((sw - (total - 1) * step) / 2);
  return arr.map((e, idx) => ({ ...e, left: startLeft + idx * step }));
});

function isActive(e: DockEntry): boolean {
  if (state.activeWindow !== e.kind) return false;
  if (e.account) return state.activeAccount === e.account;
  return true;
}

function onClick(e: DockEntry) {
  if (e.account) switchAccount(e.account);
  if (isActive(e)) {
    state.activeWindow = null;
    return;
  }
  state.activeWindow = e.kind;
  if (e.kind === 'qzone') {
    loadQzoneList();
  }
}

defineExpose({ entries, onClick });
</script>

<template>
  <div
    v-for="item in positioned"
    :key="item.key"
    class="ditem"
    :class="{ on: isActive(item) }"
    :style="{ left: item.left + 'px', bottom: '18px', zIndex: 25 }"
    @click="onClick(item)"
  >
    <img :src="item.icon" style="width:83.2px;height:67.6px;image-rendering:pixelated">
    <div class="dlabel">{{ item.label }}</div>
    <span
      v-if="item.badge && item.badge > 0"
      class="dock-dot"
      :style="{ background: item.badgeColor || '#BE3A2B' }"
    >{{ item.badge > 99 ? '99+' : item.badge }}</span>
  </div>
</template>
