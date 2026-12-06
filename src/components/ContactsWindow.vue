<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import type { ConvItem } from '../api/types';
import { avatarOf } from '../composables/useAvatars';
import {
  currentAccountObj,
  currentSnapshot,
  openConversation,
  state,
  togglePin,
} from '../stores/appStore';
import WindowFrame from './WindowFrame.vue';

const props = defineProps<{ scale: number; stageW: number; stageH: number; zIndex: number }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'focus'): void }>();

const search = ref('');
const filterType = ref<'all' | 'contact' | 'group'>('all');
const vpRef = ref<HTMLElement | null>(null);
const handleTop = ref(0);
const showSlider = ref(false);

const SLIDE_H = 566.8;
const HANDLE_H = 52;
const TRAVEL = SLIDE_H - HANDLE_H;

const zhCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

const friendCount = computed(() =>
  currentSnapshot.value.convs.filter((c) => c.type === 'contact').length,
);
const groupCount = computed(() =>
  currentSnapshot.value.convs.filter((c) => c.type === 'group').length,
);

const filtered = computed<ConvItem[]>(() => {
  const kw = search.value.trim().toLowerCase();
  let list = currentSnapshot.value.convs.slice();
  if (filterType.value !== 'all') {
    list = list.filter((c) => c.type === filterType.value);
  }
  if (kw) {
    list = list.filter((c) => `${c.name} ${c.number}`.toLowerCase().includes(kw));
  }

  // 智能排序：1. 置顶优先（按置顶时间倒序） 2. 全部视图下好友在前、群聊在后 3. 有近期聊天的按时间倒序 4. 其余按中文拼音/字母自然排序
  list.sort((a, b) => {
    const pa = state.pinned[a.number] || 0;
    const pb = state.pinned[b.number] || 0;
    if (pa !== pb) return pb - pa;

    if (filterType.value === 'all' && a.type !== b.type) {
      return a.type === 'contact' ? -1 : 1;
    }

    const da = Math.max(a.last_date || 0, state.openedAt[a.number] || 0);
    const db = Math.max(b.last_date || 0, state.openedAt[b.number] || 0);
    if (da !== db) return db - da;

    return zhCollator.compare(a.name || a.number, b.name || b.number);
  });

  return list;
});

function previewOf(c: ConvItem): string {
  const th = currentSnapshot.value.threads[c.number] || [];
  if (!th.length) return '';
  const m = th[th.length - 1];
  const head = m.dir === 'in' && c.type === 'group' && m.from_name
    ? `${m.from_name}: `
    : m.dir === 'out'
      ? '我: '
      : '';
  return head + String(m.text || '').replace(/\n/g, ' ');
}

let syncRaf = 0;
function syncSlider() {
  syncRaf = 0;
  const vp = vpRef.value;
  if (!vp) return;
  const range = Math.max(0, vp.scrollHeight - vp.clientHeight);
  if (range <= 0) {
    showSlider.value = false;
    handleTop.value = 0;
    return;
  }
  showSlider.value = true;
  handleTop.value = Math.round(Math.min(TRAVEL, TRAVEL * (vp.scrollTop / range)));
}

function scheduleSync() {
  if (!syncRaf) syncRaf = requestAnimationFrame(syncSlider);
}

let dragInfo: { y: number; top: number } | null = null;
function onHandleDown(e: MouseEvent) {
  dragInfo = { y: e.clientY, top: handleTop.value };
  window.addEventListener('mousemove', onHandleMove);
  window.addEventListener('mouseup', onHandleUp);
  e.preventDefault();
  e.stopPropagation();
}
function onHandleMove(e: MouseEvent) {
  if (!dragInfo || !vpRef.value) return;
  const s = props.scale || 1;
  const top = Math.min(TRAVEL, Math.max(0, dragInfo.top + (e.clientY - dragInfo.y) / s));
  handleTop.value = Math.round(top);
  const range = Math.max(0, vpRef.value.scrollHeight - vpRef.value.clientHeight);
  if (TRAVEL > 0 && range > 0) vpRef.value.scrollTop = (top / TRAVEL) * range;
}
function onHandleUp() {
  dragInfo = null;
  window.removeEventListener('mousemove', onHandleMove);
  window.removeEventListener('mouseup', onHandleUp);
}

watch([() => filtered.value.length, filterType], () => {
  if (state.contactsSelIdx >= filtered.value.length) state.contactsSelIdx = 0;
  nextTick(syncSlider);
});

onMounted(() => nextTick(syncSlider));
onUnmounted(onHandleUp);

function scrollSelectedIntoView() {
  nextTick(() => {
    const vp = vpRef.value;
    if (!vp) return;
    const row = vp.querySelector(`[data-cidx="${state.contactsSelIdx}"]`) as HTMLElement | null;
    if (!row) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < vp.scrollTop) {
      vp.scrollTop = top;
    } else if (bottom > vp.scrollTop + vp.clientHeight) {
      vp.scrollTop = bottom - vp.clientHeight;
    }
  });
}

function moveSel(delta: number) {
  const len = filtered.value.length;
  if (!len) return;
  state.contactsSelIdx = (state.contactsSelIdx + delta + len) % len;
  scrollSelectedIntoView();
}

function activateSelected() {
  const item = filtered.value[state.contactsSelIdx];
  if (item) openConversation(item.number, true);
}

function selectedConv(): ConvItem | null {
  return filtered.value[state.contactsSelIdx] || null;
}

defineExpose({ moveSel, activateSelected, selectedConv, vpRef });
</script>

<template>
  <WindowFrame
    title="联系人"
    icon="./spr/FriendTitle.png"
    :width="598"
    :height="780"
    :init-left="113"
    :init-top="98"
    :z-index="zIndex"
    :scale="scale"
    :stage-w="stageW"
    :stage-h="stageH"
    :account="currentAccountObj"
    :compact-badge="true"
    :show-double-close="true"
    @close="emit('close')"
    @focus="emit('focus')"
  >
    <div style="position:absolute;left:7.8px;top:49.4px;width:574.6px;height:715px;background:#F5F2EB">
      <!-- 顶部筛选标签 + 搜索 -->
      <div style="position:absolute;left:0;top:0;width:574.6px;height:52px;display:flex;align-items:center;gap:6px;padding:0 12px;border-bottom:1px solid #d6cfc2">
        <div
          class="cursorable"
          style="padding:3px 9px;border-radius:3px;font-size:21px;white-space:nowrap"
          :style="{ background: filterType === 'all' ? '#4E4D47' : '#E7E0D7', color: filterType === 'all' ? '#F5F2EB' : '#4E4D47' }"
          @click="filterType = 'all'"
        >全部 {{ friendCount + groupCount }}</div>
        <div
          class="cursorable"
          style="padding:3px 9px;border-radius:3px;font-size:21px;white-space:nowrap"
          :style="{ background: filterType === 'contact' ? '#4E4D47' : '#E7E0D7', color: filterType === 'contact' ? '#F5F2EB' : '#4E4D47' }"
          @click="filterType = 'contact'"
        >好友 {{ friendCount }}</div>
        <div
          class="cursorable"
          style="padding:3px 9px;border-radius:3px;font-size:21px;white-space:nowrap"
          :style="{ background: filterType === 'group' ? '#4E4D47' : '#E7E0D7', color: filterType === 'group' ? '#F5F2EB' : '#4E4D47' }"
          @click="filterType = 'group'"
        >群 {{ groupCount }}</div>
        <input
          v-model="search"
          class="pixel-input"
          type="text"
          placeholder="搜索昵称 / 号码…"
          style="margin-left:auto;width:196px;height:34px;font-size:20px;background:#FBF9F5"
        >
      </div>

      <!-- 列表视口 -->
      <div
        ref="vpRef"
        class="no-scrollbar"
        style="position:absolute;left:0;top:52px;width:574.6px;height:663px;overflow-y:auto;overflow-x:hidden"
        @scroll.passive="scheduleSync"
      >
        <div v-if="!filtered.length" style="padding:36px 16px;text-align:center;font-size:24px;color:#9c9486">
          {{ search ? '没有匹配的联系人' : '暂无联系人' }}
        </div>
        <div
          v-for="(c, idx) in filtered"
          :key="c.number"
          :data-cidx="idx"
          class="list-row"
          :class="{ rowsel: idx === state.contactsSelIdx }"
          style="height:104px"
          :style="{ background: state.pinned[c.number] ? 'rgba(179,166,147,.20)' : undefined }"
          @click="state.contactsSelIdx = idx; openConversation(c.number, true)"
          @contextmenu.prevent="togglePin(c.number)"
        >
          <img
            :src="avatarOf(c.number).src"
            loading="lazy"
            decoding="async"
            :style="{
              position: 'absolute', left: '15.6px', top: '13px',
              width: '59.8px', height: '59.8px', borderRadius: '3px',
              imageRendering: avatarOf(c.number).px,
            }"
          >
          <div
            style="position:absolute;left:88.4px;top:13px;right:108px;font-size:28px;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
            :style="{ color: state.muted[c.number] ? '#9c9486' : '#3b3832' }"
          >
            {{ c.name }}
            <span style="color:#9c9486;margin-left:6px;font-size:21px">{{ c.number }}</span>
          </div>
          <div style="position:absolute;left:88.4px;top:52px;right:108px;display:flex;align-items:center;overflow:hidden">
            <span
              style="font-size:21px;white-space:pre;flex-shrink:0"
              :style="{ color: c.type === 'group' ? '#6D8C7D' : '#9c9486' }"
            >{{ c.virtualPeer ? '虚拟账号' : (c.type === 'group' ? '群聊' : '好友') }}</span>
            <span style="font-size:21px;color:#9c9486;margin-left:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
              {{ previewOf(c) }}
            </span>
          </div>

          <!-- 置顶按钮 -->
          <div
            class="cursorable"
            :title="state.pinned[c.number] ? '点击取消置顶' : '点击置顶'"
            style="position:absolute;right:36px;top:36px;padding:3px 9px;border-radius:4px;font-size:18px;line-height:1.2"
            :style="{
              background: state.pinned[c.number] ? '#4E4D47' : 'rgba(178,163,138,.32)',
              color: state.pinned[c.number] ? '#F5F2EB' : '#6b665c',
            }"
            @click.stop="togglePin(c.number)"
          >{{ state.pinned[c.number] ? '已置顶' : '置顶' }}</div>

          <div style="position:absolute;left:0;right:0;bottom:0;height:1px;background:#d6cfc2"></div>
        </div>
      </div>

      <!-- 原版像素风滚动条 -->
      <div
        v-show="showSlider"
        style="position:absolute;right:0;top:52px;width:28.6px;height:663px;pointer-events:auto"
      >
        <div style="position:absolute;inset:0;border-style:solid;border-width:46.8px 0 49.4px 0;border-image:url('./spr/SliderV_080_076_070_100.png') 18 0 19 0 fill stretch"></div>
        <div style="position:absolute;left:0;top:46.8px;width:28.6px;height:566.8px">
          <div
            class="cursorable"
            style="position:absolute;left:0;width:28.6px;height:52px"
            :style="{ top: handleTop + 'px' }"
            @mousedown="onHandleDown"
          >
            <div style="position:absolute;inset:0;border-style:solid;border-width:18.2px 7.8px 31.2px 5.2px;border-image:url('./spr/Handle.png') 7 3 12 2 fill stretch"></div>
          </div>
        </div>
      </div>
    </div>
  </WindowFrame>
</template>
