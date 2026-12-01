<script setup lang="ts">
import { ref } from 'vue';
import { copyImageToClipboard, state } from '../stores/appStore';
import WindowFrame from './WindowFrame.vue';

defineProps<{ scale: number; stageW: number; stageH: number }>();

const imgDim = ref('');

function onImgLoad(e: Event) {
  const el = e.target as HTMLImageElement;
  if (el.naturalWidth) imgDim.value = ` ${el.naturalWidth}×${el.naturalHeight}`;
}

function closeViewer() {
  state.viewerSrc = '';
  imgDim.value = '';
}

function closeForward() {
  state.forwardModal = null;
}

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
  <!-- 大图查看窗 -->
  <WindowFrame
    v-if="state.viewerSrc"
    :title="'图片' + imgDim"
    icon="./spr/ReChatTitle.png"
    :width="820"
    :height="660"
    :init-left="270"
    :init-top="170"
    :z-index="80"
    :scale="scale"
    :stage-w="stageW"
    :stage-h="stageH"
    @close="closeViewer"
  >
    <div style="position:absolute;left:18.2px;top:49.4px;width:778.4px;height:595px;display:flex;flex-direction:column;background:#F5F2EB">
      <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden;padding:8px">
        <img
          :src="state.viewerSrc"
          draggable="false"
          style="max-width:100%;max-height:100%;image-rendering:auto;display:block"
          @load="onImgLoad"
        >
      </div>
      <div style="height:44px;border-top:1px solid #d6cfc2;display:flex;align-items:center;justify-content:flex-end;padding:0 14px;gap:8px;flex-shrink:0">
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
    :z-index="75"
    :scale="scale"
    :stage-w="stageW"
    :stage-h="stageH"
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
