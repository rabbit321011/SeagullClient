<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';

const props = defineProps<{
  menuOpen: boolean;
  menuIdx: number;
}>();

const emit = defineEmits<{
  (e: 'toggle-menu'): void;
  (e: 'menu-action', idx: number): void;
  (e: 'soft-prev'): void;
  (e: 'soft-next'): void;
  (e: 'opt-up'): void;
  (e: 'opt-down'): void;
}>();

const clock = ref('00:00');
let timer: number | null = null;

function updateClock() {
  const d = new Date();
  clock.value = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
}

onMounted(() => {
  updateClock();
  timer = window.setInterval(updateClock, 10000);
});
onUnmounted(() => {
  if (timer !== null) clearInterval(timer);
});

const menuItems = [
  { label: '收起窗口', icon: './spr/SettingIcon_0.png' },
  { label: '联系人', icon: './spr/SettingIcon_2.png' },
  { label: '新鲜事', icon: './spr/News.png' },
  { label: '控制台', icon: './spr/SettingIcon_1.png' },
];
</script>

<template>
  <div id="topbar">
    <img :src="'./spr/setting.png'" style="height:36px;width:36px;image-rendering:pixelated;margin-left:14px">
    <span class="cursorable" @click.stop="emit('toggle-menu')">菜单</span>
    <span class="esc cursorable" @click.stop="emit('toggle-menu')">
      <img :src="'./spr/esc.png'" style="width:65px;height:26px;image-rendering:pixelated">
    </span>
    <span>软件</span>
    <span class="tb cursorable" title="上一个软件 (← / Alt+←)" @click="emit('soft-prev')">
      <img :src="'./spr/triangle_w.png'" style="width:20.8px;height:10.4px;image-rendering:pixelated;transform:rotate(-90deg)">
    </span>
    <span class="tb cursorable" title="下一个软件 (→ / Alt+→)" @click="emit('soft-next')">
      <img :src="'./spr/triangle_w.png'" style="width:20.8px;height:10.4px;image-rendering:pixelated;transform:rotate(90deg)">
    </span>
    <span>选项</span>
    <span class="tb cursorable" title="上一项 (↑ / Alt+↑)" @click="emit('opt-up')">
      <img :src="'./spr/triangle_w.png'" style="width:20.8px;height:10.4px;image-rendering:pixelated;transform:rotate(0deg)">
    </span>
    <span class="tb cursorable" title="下一项 (↓ / Alt+↓)" @click="emit('opt-down')">
      <img :src="'./spr/triangle_w.png'" style="width:20.8px;height:10.4px;image-rendering:pixelated;transform:rotate(180deg)">
    </span>
    <span style="margin-left:auto;margin-right:25px;font-size:32px">{{ clock }}</span>
  </div>

  <!-- 顶部下拉菜单 -->
  <div
    v-if="menuOpen"
    style="position:absolute;left:62px;top:44px;width:312px;z-index:120;box-shadow:0 2px 6px rgba(0,0,0,.35)"
    @click.stop
  >
    <div
      v-for="(item, i) in menuItems"
      :key="item.label"
      class="cursorable"
      style="position:relative;height:41.6px;margin-bottom:2.6px"
      :style="{ background: menuIdx === i ? '#B3A693' : '#F6F3EC' }"
      @click="emit('menu-action', i)"
    >
      <img :src="item.icon" style="width:26px;height:26px;image-rendering:pixelated;position:absolute;left:15.6px;top:7.8px">
      <span style="position:absolute;left:57.2px;top:7.8px;font-size:31.2px;color:#4E4D47;white-space:pre">{{ item.label }}</span>
    </div>
  </div>
</template>
