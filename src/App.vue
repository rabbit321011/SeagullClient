<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import ChatWindow from './components/ChatWindow.vue';
import ConsoleWindow from './components/ConsoleWindow.vue';
import ContactsWindow from './components/ContactsWindow.vue';
import DockBar from './components/DockBar.vue';
import MediaModals from './components/MediaModals.vue';
import QzoneWindow from './components/QzoneWindow.vue';
import TopBar from './components/TopBar.vue';
import {
  bootApp,
  closeCurrentConversation,
  currentConv,
  state,
  toggleMute,
  touchOpened,
} from './stores/appStore';
import { loadQzoneList } from './stores/qzoneStore';

const scale = ref(1);
const stageW = ref(1355);
const stageH = ref(1021);
const menuOpen = ref(false);
const menuIdx = ref(0);
const topZ = ref(30);

const dockRef = ref<InstanceType<typeof DockBar> | null>(null);
const chatRef = ref<InstanceType<typeof ChatWindow> | null>(null);
const contactsRef = ref<InstanceType<typeof ContactsWindow> | null>(null);

function fitStage() {
  const raw = Math.min(window.innerWidth / 1355, window.innerHeight / 1021);
  const s = Math.max(0.45, Math.min(1.15, raw));
  scale.value = s;
  stageW.value = Math.floor(window.innerWidth / s);
  stageH.value = Math.floor(window.innerHeight / s);
}

function isOtherInput(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return false;
  return el.id !== 'typer';
}

function switchSoft(delta: number) {
  const entries = dockRef.value?.entries || [];
  if (!entries.length) return;
  let idx = entries.findIndex((e) => {
    if (e.kind !== state.activeWindow) return false;
    return e.account ? e.account === state.activeAccount : true;
  });
  if (idx < 0) idx = 0;
  const next = entries[(idx + delta + entries.length) % entries.length];
  dockRef.value?.onClick(next);
}

function navVertical(delta: number) {
  if (menuOpen.value) {
    menuIdx.value = (menuIdx.value + delta + 4) % 4;
    return;
  }
  if (state.activeWindow === 'chat') chatRef.value?.moveRecent(delta);
  else if (state.activeWindow === 'contacts') contactsRef.value?.moveSel(delta);
}

function onMenuAction(i: number) {
  menuOpen.value = false;
  if (i === 0) state.activeWindow = null;
  else if (i === 1) state.activeWindow = 'contacts';
  else if (i === 2) { state.activeWindow = 'qzone'; loadQzoneList(); }
  else if (i === 3) state.activeWindow = 'console';
}

/* ---- PgUp / PgDn rAF 平滑滚动 ---- */
let scrollSess: {
  dir: number; t0: number; last: number;
  target: number; cur: number; applied: number; speed: number;
  holding: boolean; raf: number;
} | null = null;

function curScrollBox(): HTMLElement | null {
  if (state.activeWindow === 'chat') return chatRef.value?.msgsRef || null;
  if (state.activeWindow === 'contacts') return contactsRef.value?.vpRef || null;
  return null;
}

function stopScroll() {
  if (!scrollSess) return;
  cancelAnimationFrame(scrollSess.raf);
  scrollSess = null;
}

function tickScroll(now: number) {
  if (!scrollSess) return;
  const dt = Math.min(0.05, Math.max(0.001, (now - scrollSess.last) / 1000));
  scrollSess.last = now;
  if (scrollSess.holding && now - scrollSess.t0 > 180) {
    scrollSess.speed = Math.min(2800, scrollSess.speed + 2000 * dt);
    scrollSess.target += scrollSess.speed * dt;
  }
  scrollSess.cur += (scrollSess.target - scrollSess.cur) * (1 - Math.exp(-14 * dt));
  const want = Math.round(scrollSess.cur);
  if (want !== scrollSess.applied) {
    const box = curScrollBox();
    if (box) box.scrollTop += scrollSess.dir * (want - scrollSess.applied);
    scrollSess.applied = want;
  }
  if (!scrollSess.holding && Math.abs(scrollSess.target - scrollSess.cur) < 0.5) {
    stopScroll();
    return;
  }
  scrollSess.raf = requestAnimationFrame(tickScroll);
}

function onKeyDown(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) return;
  const ae = document.activeElement;
  if (isOtherInput(ae)) {
    if (e.key === 'Escape') { (ae as HTMLElement).blur(); e.preventDefault(); }
    return;
  }

  const typing = ae?.id === 'typer';
  const hasText = typing && Boolean((ae as HTMLTextAreaElement).value.length);

  if (e.key === 'PageUp' || e.key === 'PageDown') {
    if (e.repeat) { e.preventDefault(); return; }
    if (!curScrollBox()) return;
    if (state.activeWindow === 'chat' && currentConv.value) touchOpened(currentConv.value.number);
    stopScroll();
    const now = performance.now();
    scrollSess = {
      dir: e.key === 'PageUp' ? -1 : 1,
      t0: now, last: now, target: 96, cur: 0, applied: 0, speed: 420,
      holding: true, raf: 0,
    };
    scrollSess.raf = requestAnimationFrame(tickScroll);
    e.preventDefault();
    return;
  }

  if (e.key === 'Escape') {
    if (state.viewerSrc) { state.viewerSrc = ''; e.preventDefault(); return; }
    if (state.forwardModal) { state.forwardModal = null; e.preventDefault(); return; }
    if (menuOpen.value) { menuOpen.value = false; e.preventDefault(); return; }
    if (state.replyTarget) { state.replyTarget = null; e.preventDefault(); return; }
    if (typing) { (ae as HTMLElement).blur(); e.preventDefault(); return; }
    state.activeWindow = null;
    e.preventDefault();
    return;
  }

  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    if (e.altKey || !hasText) {
      e.preventDefault();
      switchSoft(e.key === 'ArrowRight' ? 1 : -1);
    }
    return;
  }

  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    if (e.altKey || !hasText) {
      e.preventDefault();
      navVertical(e.key === 'ArrowUp' ? -1 : 1);
    }
    return;
  }

  if (e.key === 'Delete' && state.activeWindow === 'chat' && !hasText) {
    e.preventDefault();
    const wasTyping = typing;
    closeCurrentConversation();
    if (wasTyping) chatRef.value?.focusTyper();
    return;
  }

  if (e.key === 'End' && state.activeWindow === 'chat' && !hasText) {
    chatRef.value?.scrollToBottom();
    e.preventDefault();
    return;
  }

  if (e.key === 'Home' && !hasText) {
    if (state.activeWindow === 'chat' && currentConv.value) {
      toggleMute(currentConv.value.number);
      e.preventDefault();
    } else if (state.activeWindow === 'contacts') {
      const sel = contactsRef.value?.selectedConv();
      if (sel) { toggleMute(sel.number); e.preventDefault(); }
    }
    return;
  }

  if (e.key === 'Enter' && !typing) {
    if (menuOpen.value) { onMenuAction(menuIdx.value); e.preventDefault(); return; }
    if (state.activeWindow === 'contacts') { contactsRef.value?.activateSelected(); e.preventDefault(); return; }
  }

  if (e.key === 'Backspace' && !typing && state.activeWindow === 'chat') {
    chatRef.value?.onBackspaceBtn();
    e.preventDefault();
    return;
  }

  // 未聚焦时在聊天窗直接打字自动聚焦输入框
  if (!typing && !e.ctrlKey && !e.altKey && !e.metaKey && e.key.length === 1 && state.activeWindow === 'chat') {
    chatRef.value?.focusTyper();
  }
}

function onKeyUp(e: KeyboardEvent) {
  if ((e.key === 'PageUp' || e.key === 'PageDown') && scrollSess) {
    scrollSess.holding = false;
  }
}

function onWindowBlur() {
  if (scrollSess) scrollSess.holding = false;
}

function onDocClick() {
  if (menuOpen.value) menuOpen.value = false;
}

onMounted(() => {
  fitStage();
  window.addEventListener('resize', fitStage);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);
  document.addEventListener('click', onDocClick);
  bootApp();
});

onUnmounted(() => {
  stopScroll();
  window.removeEventListener('resize', fitStage);
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('keyup', onKeyUp);
  window.removeEventListener('blur', onWindowBlur);
  document.removeEventListener('click', onDocClick);
});
</script>

<template>
  <div id="viewport">
    <div
      id="stage"
      :style="{
        width: stageW + 'px',
        height: stageH + 'px',
        transform: `scale(${scale})`,
      }"
    >
      <div id="desk"></div>

      <TopBar
        :menu-open="menuOpen"
        :menu-idx="menuIdx"
        @toggle-menu="menuOpen = !menuOpen"
        @menu-action="onMenuAction"
        @soft-prev="switchSoft(-1)"
        @soft-next="switchSoft(1)"
        @opt-up="navVertical(-1)"
        @opt-down="navVertical(1)"
      />

      <ContactsWindow
        v-show="state.activeWindow === 'contacts'"
        ref="contactsRef"
        :scale="scale"
        :stage-w="stageW"
        :stage-h="stageH"
        :z-index="topZ"
        @close="state.activeWindow = null"
        @focus="topZ++"
      />

      <ChatWindow
        v-show="state.activeWindow === 'chat'"
        ref="chatRef"
        :scale="scale"
        :stage-w="stageW"
        :stage-h="stageH"
        :z-index="topZ"
        @close="state.activeWindow = null"
        @focus="topZ++"
      />

      <QzoneWindow
        v-if="state.activeWindow === 'qzone'"
        :scale="scale"
        :stage-w="stageW"
        :stage-h="stageH"
        :z-index="topZ"
        @close="state.activeWindow = null"
        @focus="topZ++"
      />

      <ConsoleWindow
        v-if="state.activeWindow === 'console'"
        :scale="scale"
        :stage-w="stageW"
        :stage-h="stageH"
        :z-index="topZ"
        @close="state.activeWindow = null"
        @focus="topZ++"
      />

      <MediaModals :scale="scale" :stage-w="stageW" :stage-h="stageH" />

      <DockBar ref="dockRef" :stage-w="stageW" :stage-h="stageH" />

      <div v-if="state.toastText" class="toast-bar">{{ state.toastText }}</div>
    </div>
  </div>
</template>
