<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import type { AccountItem } from '../api/types';
import { avatarOf } from '../composables/useAvatars';
import { accountDisplayName } from '../stores/appStore';

const props = withDefaults(defineProps<{
  title: string;
  icon: string;
  width: number;
  height: number;
  initLeft: number;
  initTop: number;
  zIndex?: number;
  scale?: number;
  stageW?: number;
  stageH?: number;
  account?: AccountItem | null;
  compactBadge?: boolean;
  showDoubleClose?: boolean;
}>(), {
  zIndex: 30,
  scale: 1,
  stageW: 1355,
  stageH: 1021,
  account: null,
  compactBadge: false,
  showDoubleClose: false,
});

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'focus'): void;
}>();

function clampPos(l: number, t: number): { l: number; t: number } {
  const sw = props.stageW || 1355;
  const sh = props.stageH || 1021;
  const minL = Math.min(0, -props.width + 140);
  const maxL = Math.max(0, sw - 140);
  const minT = 48;
  const maxT = Math.max(48, sh - 70);
  return {
    l: Math.round(Math.max(minL, Math.min(maxL, l))),
    t: Math.round(Math.max(minT, Math.min(maxT, t))),
  };
}

const initial = clampPos(
  props.initLeft + Math.round(((props.stageW || 1355) - 1355) / 2),
  props.initTop + Math.round(((props.stageH || 1021) - 1021) / 3),
);
const left = ref(initial.l);
const top = ref(initial.t);
const dragDx = ref(0);
const dragDy = ref(0);
const dragging = ref(false);

watch([() => props.stageW, () => props.stageH, () => props.width, () => props.height], () => {
  const sw = props.stageW || 1355;
  const sh = props.stageH || 1021;
  if (props.width >= sw - 60 && props.height >= sh - 100) {
    left.value = Math.max(0, Math.round((sw - props.width) / 2));
    top.value = Math.max(48, Math.round((sh - props.height + 48) / 2));
    return;
  }
  const c = clampPos(left.value, top.value);
  left.value = c.l;
  top.value = c.t;
});

let startX = 0;
let startY = 0;
let curX = 0;
let curY = 0;
let rafId = 0;
let active = false;

const accAvatar = computed(() => (props.account ? avatarOf(props.account.number) : null));
const accAlias = computed(() => accountDisplayName(props.account));

function flushDrag() {
  rafId = 0;
  if (!dragging.value) return;
  const s = props.scale || 1;
  const rawDx = (curX - startX) / s;
  const rawDy = (curY - startY) / s;
  const clamped = clampPos(left.value + rawDx, top.value + rawDy);
  dragDx.value = Math.round(clamped.l - left.value);
  dragDy.value = Math.round(clamped.t - top.value);
}

function onMouseMove(e: MouseEvent) {
  if (!active) return;
  curX = e.clientX;
  curY = e.clientY;
  if (!dragging.value) {
    if (Math.abs(curX - startX) < 6 && Math.abs(curY - startY) < 6) return;
    dragging.value = true;
    startX = curX;
    startY = curY;
  }
  if (!rafId) rafId = requestAnimationFrame(flushDrag);
}

function endDrag() {
  if (!active) return;
  active = false;
  if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  if (dragging.value) {
    left.value = Math.round(left.value + dragDx.value);
    top.value = Math.round(top.value + dragDy.value);
    dragDx.value = 0;
    dragDy.value = 0;
    dragging.value = false;
  }
  window.removeEventListener('mousemove', onMouseMove);
  window.removeEventListener('mouseup', endDrag);
  window.removeEventListener('blur', endDrag);
}

function onTitleMouseDown(e: MouseEvent) {
  emit('focus');
  if ((e.target as HTMLElement).closest('.wbtn')) return;
  active = true;
  startX = e.clientX;
  startY = e.clientY;
  curX = e.clientX;
  curY = e.clientY;
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', endDrag);
  window.addEventListener('blur', endDrag);
  e.preventDefault();
}

onUnmounted(endDrag);
</script>

<template>
  <div
    class="win"
    :class="{ dragging }"
    :style="{
      left: left + 'px',
      top: top + 'px',
      width: width + 'px',
      height: height + 'px',
      zIndex,
      transform: dragging ? `translate3d(${dragDx}px,${dragDy}px,0)` : undefined,
    }"
    @mousedown="emit('focus')"
  >
    <div class="win-bg"></div>

    <!-- 标题栏 -->
    <div
      style="position:absolute;left:0;top:0;height:44.2px"
      :style="{ width: width + 'px' }"
      @mousedown="onTitleMouseDown"
    >
      <div style="position:absolute;left:13px;top:7.8px;display:flex;align-items:center;gap:10px;pointer-events:none">
        <img :src="icon" style="height:31.2px;width:auto;image-rendering:pixelated;display:block">
        <span style="font-size:31.2px;line-height:1;color:#4F4E4A;white-space:pre">{{ title }}</span>
      </div>

      <!-- 本 QQ 号头像与昵称 -->
      <div
        v-if="account && accAvatar"
        :title="accAlias ? `${accAlias} (${account.number})` : account.number"
        style="position:absolute;top:6px;height:32px;display:flex;align-items:center;gap:8px;padding:0 10px 0 4px;border-radius:4px;background:rgba(245,242,235,.82);border:1px solid rgba(106,102,93,.28);pointer-events:none"
        :style="{ right: showDoubleClose ? '152px' : '94px', maxWidth: compactBadge ? '250px' : '540px' }"
      >
        <img
          :src="accAvatar.src"
          :style="{ width: '26px', height: '26px', borderRadius: '3px', objectFit: 'cover', flexShrink: 0, imageRendering: accAvatar.px }"
        >
        <span style="font-size:24px;line-height:1;color:#4E4D47;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
          {{ accAlias || account.number }}
        </span>
        <span
          v-if="!compactBadge && accAlias"
          style="color:#8c8377;font-size:20px;flex-shrink:0"
        >{{ account.number }}</span>
      </div>

      <!-- 关闭按钮 -->
      <div
        v-if="showDoubleClose"
        style="position:absolute;top:2.6px;width:59.8px;height:41.6px;pointer-events:none"
        :style="{ left: (width - 85.8 - 57.2) + 'px' }"
      >
        <img :src="'./spr/Close_0.png'" style="width:100%;height:100%;display:block;image-rendering:pixelated">
      </div>
      <div
        class="wbtn cursorable"
        style="position:absolute;top:2.6px;width:59.8px;height:41.6px"
        :style="{ left: (width - 85.8) + 'px' }"
        @click.stop="emit('close')"
      >
        <img :src="'./spr/Close_2.png'" style="width:100%;height:100%;display:block;image-rendering:pixelated">
      </div>
    </div>

    <!-- 内容区 -->
    <slot />
  </div>
</template>
