<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { copyImageToClipboard, state } from '../stores/appStore';
import WindowFrame from './WindowFrame.vue';

const props = defineProps<{ scale: number; stageW: number; stageH: number }>();

const imgDim = ref('');
const natW = ref(0);
const natH = ref(0);
const zoom = ref(1);
const panX = ref(0);
const panY = ref(0);
const maximized = ref(false);
const frontModal = ref<'viewer' | 'forward'>('viewer');
const canvasRef = ref<HTMLElement | null>(null);

const viewerW = computed(() => (maximized.value ? Math.max(820, props.stageW - 48) : 820));
const viewerH = computed(() => (maximized.value ? Math.max(660, props.stageH - 80) : 660));
const contentW = computed(() => viewerW.value - 41.6);
const contentH = computed(() => viewerH.value - 65);

const viewerZ = computed(() => (frontModal.value === 'viewer' ? 115 : 105));
const forwardZ = computed(() => (frontModal.value === 'forward' ? 115 : 105));

function resetZoom() {
  zoom.value = 1;
  panX.value = 0;
  panY.value = 0;
}

function setZoom(next: number) {
  const clamped = Math.max(0.25, Math.min(6, Math.round(next * 100) / 100));
  zoom.value = clamped;
  if (clamped <= 1) {
    panX.value = 0;
    panY.value = 0;
  }
}

function zoomBy(factor: number) {
  setZoom(zoom.value * factor);
}

function zoomActualSize() {
  if (!natW.value || !natH.value || !canvasRef.value) {
    setZoom(2);
    return;
  }
  const boxW = Math.max(100, canvasRef.value.clientWidth - 16);
  const boxH = Math.max(100, canvasRef.value.clientHeight - 16);
  const fitScale = Math.min(1, boxW / natW.value, boxH / natH.value);
  if (fitScale > 0 && fitScale < 1) {
    setZoom(1 / fitScale);
  } else {
    setZoom(1);
  }
}

function onWheelZoom(e: WheelEvent) {
  const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
  zoomBy(factor);
}

function onImgDblClick() {
  if (zoom.value > 1.05) resetZoom();
  else setZoom(2);
}

let panDrag: { sx: number; sy: number; bx: number; by: number } | null = null;
const panning = ref(false);

function onPanDown(e: MouseEvent) {
  if (zoom.value <= 1 || e.button !== 0) return;
  panning.value = true;
  panDrag = { sx: e.clientX, sy: e.clientY, bx: panX.value, by: panY.value };
  window.addEventListener('mousemove', onPanMove);
  window.addEventListener('mouseup', onPanUp);
  e.preventDefault();
}

function onPanMove(e: MouseEvent) {
  if (!panDrag) return;
  const s = props.scale || 1;
  panX.value = Math.round(panDrag.bx + (e.clientX - panDrag.sx) / s);
  panY.value = Math.round(panDrag.by + (e.clientY - panDrag.sy) / s);
}

function onPanUp() {
  panning.value = false;
  panDrag = null;
  window.removeEventListener('mousemove', onPanMove);
  window.removeEventListener('mouseup', onPanUp);
}

function onImgLoad(e: Event) {
  const el = e.target as HTMLImageElement;
  if (el.naturalWidth) {
    natW.value = el.naturalWidth;
    natH.value = el.naturalHeight;
    imgDim.value = ` ${el.naturalWidth}×${el.naturalHeight}`;
  }
}

function closeViewer() {
  state.viewerSrc = '';
  imgDim.value = '';
  natW.value = 0;
  natH.value = 0;
  maximized.value = false;
  resetZoom();
}

function closeForward() {
  state.forwardModal = null;
}

watch(() => state.viewerSrc, (src) => {
  if (src) {
    frontModal.value = 'viewer';
    resetZoom();
  }
});

watch(() => state.forwardModal, (fm) => {
  if (fm) frontModal.value = 'forward';
});

function onKeyDown(e: KeyboardEvent) {
  if (!state.viewerSrc) return;
  const ae = document.activeElement;
  if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;
  if (e.key === '+' || e.key === '=') { zoomBy(1.2); e.preventDefault(); }
  else if (e.key === '-') { zoomBy(1 / 1.2); e.preventDefault(); }
  else if (e.key === '0') { resetZoom(); e.preventDefault(); }
}

onMounted(() => window.addEventListener('keydown', onKeyDown));
onUnmounted(() => {
  onPanUp();
  window.removeEventListener('keydown', onKeyDown);
});

function forwardText(m: Record<string, unknown>): string {
  if (typeof m.raw_message === 'string' && m.raw_message) return m.raw_message;
  if (typeof m.text === 'string' && m.text) return m.text;
  if (Array.isArray(m.message)) {
    return m.message
      .map((s: Record<string, unknown>) => {
        if (s.type === 'text') return String((s.data as Record<string, unknown>)?.text || '');
        if (s.type === 'image') return '[图片]';
        if (s.type === 'video') return '[视频]';
        if (s.type === 'record') return '[语音]';
        if (s.type === 'at') return `@${(s.data as Record<string, unknown>)?.qq || ''}`;
        return `[${s.type}]`;
      })
      .join('');
  }
  if (typeof m.content === 'string') return m.content;
  return JSON.stringify(m).slice(0, 160);
}

function forwardSender(m: Record<string, unknown>): string {
  const sender = m.sender as Record<string, unknown> | undefined;
  return String(sender?.card || sender?.nickname || m.nickname || m.from_name || m.user_id || '未知');
}
</script>

<template>
  <!-- 大图查看窗（支持滚轮缩放、拖动平移、双击放大、窗口最大化） -->
  <WindowFrame
    v-if="state.viewerSrc"
    :title="'图片' + imgDim"
    icon="./spr/ReChatTitle.png"
    :width="viewerW"
    :height="viewerH"
    :init-left="270"
    :init-top="150"
    :z-index="viewerZ"
    :scale="scale"
    :stage-w="stageW"
    :stage-h="stageH"
    @focus="frontModal = 'viewer'"
    @close="closeViewer"
  >
    <div
      style="position:absolute;left:18.2px;top:49.4px;display:flex;flex-direction:column;background:#F5F2EB"
      :style="{ width: contentW + 'px', height: contentH + 'px' }"
    >
      <div
        ref="canvasRef"
        style="flex:1;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden;padding:8px;position:relative"
        :style="{ cursor: zoom > 1 ? (panning ? 'grabbing' : 'grab') : 'zoom-in' }"
        @wheel.prevent="onWheelZoom"
        @mousedown="onPanDown"
      >
        <img
          :src="state.viewerSrc"
          draggable="false"
          style="max-width:100%;max-height:100%;image-rendering:auto;display:block;transform-origin:center center;transition:transform .06s linear"
          :style="{
            transform: `translate3d(${panX}px,${panY}px,0) scale(${zoom})`,
            transition: panning ? 'none' : 'transform .06s linear',
          }"
          @load="onImgLoad"
          @dblclick.stop="onImgDblClick"
        >
      </div>
      <div style="height:44px;border-top:1px solid #d6cfc2;display:flex;align-items:center;padding:0 12px;gap:6px;flex-shrink:0">
        <div class="cbtn" style="background:#8c8377;padding:4px 10px" title="缩小 (-)" @click="zoomBy(1 / 1.25)">-</div>
        <div
          class="cbtn"
          style="background:#B2A38A;min-width:68px"
          title="点击适应窗口 (0)"
          @click="resetZoom"
        >{{ Math.round(zoom * 100) }}%</div>
        <div class="cbtn" style="background:#8c8377;padding:4px 10px" title="放大 (+)" @click="zoomBy(1.25)">+</div>
        <div class="cbtn" style="background:#9E8F78" title="按图片原始像素显示" @click="zoomActualSize">1:1</div>
        <div
          class="cbtn"
          style="background:#6D8C7D"
          @click="maximized = !maximized"
        >{{ maximized ? '还原窗口' : '放大窗口' }}</div>
        <div style="flex:1"></div>
        <div class="cbtn" style="background:#4E4D47" @click="copyImageToClipboard(state.viewerSrc)">复制图片</div>
        <a
          :href="state.viewerSrc"
          target="_blank"
          download
          class="cbtn"
          style="background:#7A8B99;text-decoration:none"
        >保存图片</a>
      </div>
    </div>
  </WindowFrame>

  <!-- 合并转发查看窗 -->
  <WindowFrame
    v-if="state.forwardModal"
    title="合并转发记录"
    icon="./spr/ReChatTitle.png"
    :width="720"
    :height="600"
    :init-left="320"
    :init-top="180"
    :z-index="forwardZ"
    :scale="scale"
    :stage-w="stageW"
    :stage-h="stageH"
    @focus="frontModal = 'forward'"
    @close="closeForward"
  >
    <div
      class="no-scrollbar selectable"
      style="position:absolute;left:18.2px;top:49.4px;width:678.4px;height:535px;overflow-y:auto;background:#F5F2EB;padding:12px 16px"
    >
      <div v-if="!state.forwardModal.messages.length" style="padding:30px;text-align:center;font-size:24px;color:#9c9486">
        暂无转发内容
      </div>
      <div
        v-for="(m, idx) in state.forwardModal.messages"
        :key="idx"
        style="padding:10px 0;border-bottom:1px solid #d6cfc2"
      >
        <div style="font-size:21px;color:#7A7469;margin-bottom:4px">{{ forwardSender(m) }}</div>
        <div style="font-size:25px;color:#3a3833;white-space:pre-wrap;word-break:break-word;line-height:1.35">
          {{ forwardText(m) }}
        </div>
      </div>
    </div>
  </WindowFrame>
</template>
