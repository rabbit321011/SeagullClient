<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { generateContinuation } from '../api/ds';
import { mediaUrl, rpc } from '../api/rpc';
import type { ConvItem, GroupMemberItem, GroupNoticeItem, LocalMsg } from '../api/types';
import { avatarOf, ensureAvatar } from '../composables/useAvatars';
import { playSfx } from '../composables/useSfx';
import {
  copyImageToClipboard,
  currentAccountObj,
  currentConv,
  currentMessages,
  currentSnapshot,
  fetchGroupMembers,
  hasUnread,
  leaveGroup,
  openConversation,
  openForward,
  pokeUser,
  recallMessage,
  saveSettings,
  sendComposerText,
  sendFileBlob,
  showToast,
  state,
  syncConvHistory,
  toggleMute,
  togglePin,
  touchOpened,
  updatePermission,
  visibleRecentConvs,
} from '../stores/appStore';
import { loadQzoneList, qzoneState } from '../stores/qzoneStore';
import WindowFrame from './WindowFrame.vue';

defineProps<{ scale: number; stageW: number; stageH: number; zIndex: number }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'focus'): void }>();

const MSG_PAGE = 120;
const pageLimit = ref(MSG_PAGE);
const recentListRef = ref<HTMLElement | null>(null);
const msgsRef = ref<HTMLElement | null>(null);
const typerRef = ref<HTMLTextAreaElement | null>(null);
const draft = ref('');
const aiStatus = ref('');
const dragOver = ref(false);
const showJumpBottom = ref(false);
const unsupportedVideos = ref<Record<string, boolean>>({});

function onVideoMeta(e: Event, src: string) {
  const el = e.target as HTMLVideoElement | null;
  if (el && el.videoWidth === 0) {
    unsupportedVideos.value[src] = true;
  }
}

// 右键菜单
const ctxMenu = ref<{ x: number; y: number; msg: LocalMsg; imgSrc?: string } | null>(null);

// 右侧详情抽屉（⋯）
const drawerOpen = ref(false);
const drawerTab = ref<'info' | 'notices' | 'members'>('info');
const strangerInfo = ref<Record<string, unknown> | null>(null);
const groupNotices = ref<GroupNoticeItem[]>([]);
const groupMembers = ref<GroupMemberItem[]>([]);
const memberFilter = ref('');
const newNoticeText = ref('');

// @ 候选浮层
const atQuery = ref<string | null>(null);
const atMembers = ref<GroupMemberItem[]>([]);

const visibleMessages = computed(() => {
  const all = currentMessages.value;
  if (all.length <= pageLimit.value) return all;
  return all.slice(all.length - pageLimit.value);
});
const hiddenCount = computed(() => Math.max(0, currentMessages.value.length - visibleMessages.value.length));
const msgById = computed(() => {
  const map = new Map<string, LocalMsg>();
  for (const m of currentMessages.value) {
    if (m.message_id) map.set(String(m.message_id).trim(), m);
  }
  return map;
});
const highlightedMid = ref('');
const progWidth = computed(() => Math.min(100, (draft.value.length / 18) * 100) + '%');

const filteredMembers = computed(() => {
  const kw = memberFilter.value.trim().toLowerCase();
  if (!kw) return groupMembers.value.slice(0, 120);
  return groupMembers.value
    .filter((m) => `${m.card || ''} ${m.nickname || ''} ${m.user_id}`.toLowerCase().includes(kw))
    .slice(0, 120);
});

const atCandidates = computed(() => {
  if (atQuery.value === null) return [];
  const kw = atQuery.value.toLowerCase();
  return atMembers.value
    .filter((m) => `${m.card || ''} ${m.nickname || ''} ${m.user_id}`.toLowerCase().includes(kw))
    .slice(0, 8);
});

function isPlaceholderOnly(t: string): boolean {
  return /^(\[[^\]]*\]\s*)+$/.test(String(t || '').trim());
}

function pad2(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

function msgTimeMs(m: LocalMsg): number {
  const raw = m.platform_ts || m.date || 0;
  if (!raw) return 0;
  return raw < 1e12 ? raw * 1000 : raw;
}

function shouldShowTimeDivider(idx: number): boolean {
  const list = visibleMessages.value;
  const cur = list[idx];
  if (!cur) return false;
  const curTs = msgTimeMs(cur);
  if (!curTs) return false;
  if (idx === 0) return true;
  const prevTs = msgTimeMs(list[idx - 1]);
  if (!prevTs) return true;
  if (curTs - prevTs >= 5 * 60 * 1000) return true;
  const d1 = new Date(prevTs);
  const d2 = new Date(curTs);
  return d1.getFullYear() !== d2.getFullYear() || d1.getMonth() !== d2.getMonth() || d1.getDate() !== d2.getDate();
}

function formatDividerTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yestStart = todayStart - 86400_000;

  if (ts >= todayStart) return hm;
  if (ts >= yestStart) return `昨天 ${hm}`;
  if (d.getFullYear() === now.getFullYear()) {
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${hm}`;
  }
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${hm}`;
}

function formatFullTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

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

function msgAvatar(m: LocalMsg): { src: string; px: 'auto' | 'pixelated' } {
  if (m.dir === 'out') {
    ensureAvatar(state.activeAccount, state.activeAccount);
    return avatarOf(state.activeAccount);
  }
  const c = currentConv.value;
  const target = c?.type === 'group' && m.from ? m.from : (c?.number || m.from);
  if (target) ensureAvatar(target, state.activeAccount);
  return avatarOf(target);
}

function imgSrcsOf(m: LocalMsg): string[] {
  const out: string[] = [];
  for (const x of m.media || []) {
    if ((x.type === 'image' || x.type === 'mface') && (x.id || x.url)) {
      out.push(x.id ? mediaUrl(x.id) : x.url!);
    }
  }
  if (!out.length && m.localSrc && m.localKind === 'image') out.push(m.localSrc);
  return out;
}

function videoSrcsOf(m: LocalMsg): string[] {
  const out: string[] = [];
  for (const x of m.media || []) {
    if (x.type === 'video' && (x.id || x.url)) {
      out.push(x.id ? mediaUrl(x.id) : x.url!);
    }
  }
  if (!out.length && m.localSrc && m.localKind === 'video') out.push(m.localSrc);
  return out;
}

function audioSrcsOf(m: LocalMsg): string[] {
  return (m.media || [])
    .filter((x) => x.type === 'record' && (x.id || x.url))
    .map((x) => (x.id ? mediaUrl(x.id) : x.url!));
}

function fileItemsOf(m: LocalMsg): Array<{ url: string; label: string }> {
  return (m.media || [])
    .filter((x) => x.type === 'file' && (x.id || x.url))
    .map((x) => ({
      url: x.id ? mediaUrl(x.id) : x.url!,
      label: x.id ? `下载文件 (${x.id.slice(0, 12)})` : '打开文件',
    }));
}

function isBareImage(m: LocalMsg): boolean {
  return (
    imgSrcsOf(m).length > 0 &&
    !videoSrcsOf(m).length &&
    !audioSrcsOf(m).length &&
    !fileItemsOf(m).length &&
    !(m.forwards && m.forwards.length) &&
    !m.reply_to &&
    !m.recalled &&
    isPlaceholderOnly(m.text)
  );
}

function findQuotedMsg(replyId?: string): LocalMsg | null {
  if (!replyId) return null;
  return msgById.value.get(String(replyId).trim()) || null;
}

function quotedSnippet(m: LocalMsg | null): string {
  if (!m) return '较早的历史消息（点击尝试补拉）';
  const txt = (m.text || '').replace(/\n/g, ' ').trim();
  if (txt) return txt;
  if (imgSrcsOf(m).length) return '[图片]';
  if (videoSrcsOf(m).length) return '[视频]';
  if (audioSrcsOf(m).length) return '[语音]';
  if (fileItemsOf(m).length) return '[文件]';
  return '[消息]';
}

function scrollMessageElIntoCenter(mid: string): boolean {
  const container = msgsRef.value;
  if (!container) return false;
  const el = container.querySelector(`[data-mid="${CSS.escape(mid)}"]`) as HTMLElement | null;
  if (!el) return false;
  // 直接按容器内 offsetTop 计算滚动位置，避免 transform:scale 下 scrollIntoView 偏移或把外层 viewport 顶偏
  const targetTop = Math.max(0, el.offsetTop - Math.max(24, (container.clientHeight - el.offsetHeight) / 2));
  container.scrollTo({ top: targetTop, behavior: 'smooth' });
  highlightedMid.value = mid;
  window.setTimeout(() => {
    if (highlightedMid.value === mid) highlightedMid.value = '';
  }, 1600);
  return true;
}

async function jumpToMessage(replyId?: string, sourceMsgId?: string) {
  if (!replyId || !msgsRef.value) return;
  let key = String(replyId).trim();
  const all = currentMessages.value;
  const idx = all.findIndex((x) => x.message_id && String(x.message_id).trim() === key);

  if (idx >= 0) {
    // 若原消息在更早的分页里，自动展开 pageLimit 再精准滚过去
    const needCount = all.length - idx + 10;
    if (needCount > pageLimit.value) {
      pageLimit.value = needCount;
      await nextTick();
    }
    requestAnimationFrame(() => {
      scrollMessageElIntoCenter(key);
    });
    return;
  }

  // 本地库里还没有这条更早的消息：若为 QQ 账号，自动补拉一次历史再尝试定位
  const c = currentConv.value;
  if (c && currentAccountObj.value?.kind === 'qq') {
    showToast('本地暂无该原消息，正在补拉历史…');
    await syncConvHistory(c.number, 40);
    await nextTick();
    const afterAll = currentMessages.value;
    // 若该回复原为未入库占位 m:ref:...，补拉并 fullLoad 后会自动更新为目标超级海鸥 ID
    if (sourceMsgId) {
      const refreshed = afterAll.find((x) => x.message_id === sourceMsgId);
      if (refreshed?.reply_to) key = String(refreshed.reply_to).trim();
    }
    const afterIdx = afterAll.findIndex((x) => x.message_id && String(x.message_id).trim() === key);
    if (afterIdx >= 0) {
      const needCount = afterAll.length - afterIdx + 10;
      if (needCount > pageLimit.value) {
        pageLimit.value = needCount;
        await nextTick();
      }
      requestAnimationFrame(() => {
        scrollMessageElIntoCenter(key);
      });
    } else {
      showToast('未拉到该条更早的原消息');
    }
  } else {
    showToast('本地暂无该条原消息');
  }
}

function isNearBottom(): boolean {
  const el = msgsRef.value;
  if (!el) return true;
  return el.scrollHeight - el.scrollTop - el.clientHeight <= 130;
}

function onMsgsScroll() {
  showJumpBottom.value = !isNearBottom();
}

function onUserBrowseMsgs() {
  if (currentConv.value) touchOpened(currentConv.value.number);
}

function scrollToBottom() {
  nextTick(() => {
    requestAnimationFrame(() => {
      if (msgsRef.value) {
        msgsRef.value.scrollTop = msgsRef.value.scrollHeight;
        showJumpBottom.value = false;
      }
    });
  });
}

function loadMore() {
  const el = msgsRef.value;
  const prevFromBottom = el ? el.scrollHeight - el.scrollTop : 0;
  pageLimit.value += MSG_PAGE;
  nextTick(() => {
    if (el) el.scrollTop = Math.max(0, el.scrollHeight - prevFromBottom);
  });
}

function ensureRecentRowVisible(convNumber?: string) {
  if (!convNumber) return;
  nextTick(() => {
    const box = recentListRef.value;
    if (!box) return;
    const row = box.querySelector(`[data-rconv="${CSS.escape(convNumber)}"]`) as HTMLElement | null;
    if (!row) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < box.scrollTop) {
      box.scrollTop = top;
    } else if (bottom > box.scrollTop + box.clientHeight) {
      box.scrollTop = bottom - box.clientHeight;
    }
  });
}

watch(() => currentConv.value?.number, (num) => {
  pageLimit.value = MSG_PAGE;
  drawerOpen.value = false;
  ctxMenu.value = null;
  atQuery.value = null;
  scrollToBottom();
  ensureRecentRowVisible(num);
});

watch(() => state.activeWindow, (w) => {
  if (w === 'chat') scrollToBottom();
});

watch(() => currentMessages.value.length, () => {
  if (isNearBottom()) scrollToBottom();
  else showJumpBottom.value = true;
});

/* ---- 输入与发送 ---- */

function onDraftInput() {
  playSfx('Object_Interact_NKeyDown_1');
  const c = currentConv.value;
  if (c?.type === 'group') {
    const pos = typerRef.value?.selectionStart ?? draft.value.length;
    const before = draft.value.slice(0, pos);
    const m = /@([^\s@\[\]]*)$/.exec(before);
    if (m) {
      atQuery.value = m[1];
      fetchGroupMembers(c.number).then((list) => { atMembers.value = list; });
      return;
    }
  }
  atQuery.value = null;
}

function insertAtMember(m: GroupMemberItem) {
  const pos = typerRef.value?.selectionStart ?? draft.value.length;
  const before = draft.value.slice(0, pos);
  const after = draft.value.slice(pos);
  const replaced = before.replace(/@([^\s@\[\]]*)$/, `@[${m.user_id}] `);
  draft.value = replaced + after;
  atQuery.value = null;
  nextTick(() => {
    typerRef.value?.focus();
    typerRef.value?.setSelectionRange(replaced.length, replaced.length);
  });
}

function onSend() {
  const text = draft.value.trim();
  if (!text) return;
  draft.value = '';
  atQuery.value = null;
  sendComposerText(text);
  scrollToBottom();
}

function onBackspaceBtn() {
  const t = typerRef.value;
  if (!t) return;
  const s = t.selectionStart ?? draft.value.length;
  const e = t.selectionEnd ?? draft.value.length;
  if (s !== e) {
    draft.value = draft.value.slice(0, s) + draft.value.slice(e);
    nextTick(() => t.setSelectionRange(s, s));
  } else if (s > 0) {
    draft.value = draft.value.slice(0, s - 1) + draft.value.slice(s);
    nextTick(() => t.setSelectionRange(s - 1, s - 1));
  }
  playSfx('Object_Interact_NKeyDown_1');
  t.focus();
}

async function onTabContinue() {
  const c = currentConv.value;
  if (!c) return;
  aiStatus.value = '续写中…';
  try {
    const out = await generateContinuation(
      c,
      currentMessages.value,
      state.settings.ds || {},
      ({ hit, miss }) => {
        const prev = state.settings.dsStats || { hit: 0, miss: 0, lastHit: 0 };
        prev.hit += hit;
        prev.miss += miss;
        prev.lastHit = hit + miss > 0 ? hit / (hit + miss) : 0;
        state.settings.dsStats = prev;
        saveSettings();
      },
    );
    draft.value = out;
    aiStatus.value = '';
    nextTick(() => typerRef.value?.focus());
  } catch (e) {
    aiStatus.value = '';
    showToast('续写失败：' + (e instanceof Error ? e.message : String(e)));
  }
}

function onTyperKeydown(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Tab') {
    e.preventDefault();
    onTabContinue();
    return;
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    if (atQuery.value !== null && atCandidates.value.length) {
      e.preventDefault();
      insertAtMember(atCandidates.value[0]);
      return;
    }
    e.preventDefault();
    onSend();
  }
}

/* ---- 粘贴 & 拖拽图片/视频/文件 ---- */

function onPaste(e: ClipboardEvent) {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind === 'file') {
      const f = it.getAsFile();
      if (f) {
        e.preventDefault();
        sendFileBlob(f);
        return;
      }
    }
  }
}

function onDrop(e: DragEvent) {
  dragOver.value = false;
  const files = e.dataTransfer?.files;
  if (!files || !files.length) return;
  for (let i = 0; i < files.length; i++) {
    sendFileBlob(files[i]);
  }
}

/* ---- 右键菜单 & 头像双击戳一戳 ---- */

function onMsgContext(e: MouseEvent, msg: LocalMsg) {
  e.preventDefault();
  const body = (e.currentTarget as HTMLElement).closest('#chatbody') as HTMLElement | null;
  if (!body) return;
  const rect = body.getBoundingClientRect();
  const s = rect.width / 730.6 || 1;
  const x = Math.min(540, Math.max(10, (e.clientX - rect.left) / s));
  const y = Math.min(440, Math.max(50, (e.clientY - rect.top) / s));
  const targetImg = (e.target as HTMLElement | null)?.closest('img[data-chat-img]') as HTMLImageElement | null;
  const imgs = imgSrcsOf(msg);
  const imgSrc = targetImg?.getAttribute('src') || imgs[0] || undefined;
  ctxMenu.value = { x, y, msg, imgSrc };
}

function onAvatarDblClick(m: LocalMsg) {
  if (currentAccountObj.value?.kind !== 'qq') return;
  const c = currentConv.value;
  if (!c) return;
  if (m.dir === 'out') return;
  const uid = c.type === 'group' ? m.from : c.number;
  if (uid) pokeUser(uid, c.type === 'group' ? c.number : undefined);
}

function ctxCopy(m: LocalMsg) {
  ctxMenu.value = null;
  navigator.clipboard?.writeText(m.text || '').then(() => showToast('已复制文字')).catch(() => {});
}

function ctxCopyImg(src?: string) {
  ctxMenu.value = null;
  if (src) copyImageToClipboard(src);
}

function ctxOpenImg(src?: string) {
  ctxMenu.value = null;
  if (src) state.viewerSrc = src;
}

function ctxReply(m: LocalMsg) {
  ctxMenu.value = null;
  if (!m.message_id) { showToast('该消息没有 message_id，无法引用'); return; }
  state.replyTarget = m;
  nextTick(() => typerRef.value?.focus());
}

function ctxAt(m: LocalMsg) {
  ctxMenu.value = null;
  if (!m.from) return;
  draft.value += `@[${m.from}] `;
  nextTick(() => typerRef.value?.focus());
}

function ctxPoke(m: LocalMsg) {
  ctxMenu.value = null;
  const c = currentConv.value;
  if (!c) return;
  const uid = c.type === 'group' ? m.from : c.number;
  pokeUser(uid, c.type === 'group' ? c.number : undefined);
}

function ctxRecall(m: LocalMsg) {
  ctxMenu.value = null;
  recallMessage(m);
}

/* ---- 顶部「⋯」详情抽屉 ---- */

async function openDrawer() {
  drawerOpen.value = !drawerOpen.value;
  if (!drawerOpen.value || !currentConv.value) return;
  drawerTab.value = 'info';
  const c = currentConv.value;
  if (currentAccountObj.value?.kind === 'qq') {
    if (c.type === 'contact') {
      strangerInfo.value = null;
      rpc<Record<string, unknown>>('get_stranger_info', {
        account: state.activeAccount,
        user_id: Number(c.number),
      }).then((r) => { strangerInfo.value = r; }).catch(() => {});
    } else {
      loadNotices();
      fetchGroupMembers(c.number).then((list) => { groupMembers.value = list; });
    }
  }
}

async function loadNotices() {
  const c = currentConv.value;
  if (!c || c.type !== 'group') return;
  try {
    const res = await rpc<GroupNoticeItem[] | { notices?: GroupNoticeItem[] }>('get_group_notice', {
      account: state.activeAccount,
      group_id: Number(c.number),
      count: 20,
    });
    groupNotices.value = Array.isArray(res) ? res : (res?.notices || []);
  } catch {
    groupNotices.value = [];
  }
}

async function onPublishNotice() {
  const c = currentConv.value;
  if (!c || !newNoticeText.value.trim()) return;
  try {
    await rpc('send_group_notice', {
      account: state.activeAccount,
      group_id: Number(c.number),
      content: newNoticeText.value.trim(),
    });
    newNoticeText.value = '';
    showToast('群公告已发布');
    await loadNotices();
  } catch (e) {
    showToast('发布失败：' + (e instanceof Error ? e.message : String(e)));
  }
}

async function onDelNotice(n: GroupNoticeItem) {
  const c = currentConv.value;
  const nid = n.notice_id || n.id;
  if (!c || !nid) return;
  if (!confirm('确认删除该条群公告？')) return;
  try {
    await rpc('del_group_notice', {
      account: state.activeAccount,
      group_id: Number(c.number),
      notice_id: String(nid),
    });
    showToast('已删除群公告');
    await loadNotices();
  } catch (e) {
    showToast('删除失败：' + (e instanceof Error ? e.message : String(e)));
  }
}

async function onEditConvPermission() {
  const c = currentConv.value;
  if (!c) return;
  const raw = prompt(`修改会话「${c.name}」的权限（当前 ${c.permission}）：`, String(c.permission));
  if (raw === null) return;
  const n = Number(raw.trim());
  if (!Number.isInteger(n)) { showToast('请输入整数'); return; }
  try {
    await updatePermission(state.activeAccount, n, c.number);
  } catch (e) {
    showToast('修改权限失败：' + (e instanceof Error ? e.message : String(e)));
  }
}

function openFriendQzone(qq: string) {
  drawerOpen.value = false;
  qzoneState.targetUin = qq;
  state.activeWindow = 'qzone';
  loadQzoneList(qq);
}

async function onLeaveGroup() {
  const c = currentConv.value;
  if (!c || c.type !== 'group') return;
  if (!confirm(`确认退出群「${c.name}」(${c.number})？`)) return;
  try {
    await leaveGroup(c.number);
    drawerOpen.value = false;
  } catch (e) {
    showToast('退群失败：' + (e instanceof Error ? e.message : String(e)));
  }
}

function closeGlobalMenus() {
  ctxMenu.value = null;
}

onMounted(() => document.addEventListener('click', closeGlobalMenus));
onUnmounted(() => document.removeEventListener('click', closeGlobalMenus));

function focusTyper() {
  typerRef.value?.focus();
}

function moveRecent(delta: number) {
  const list = visibleRecentConvs.value;
  if (!list.length) return;
  const curIdx = list.findIndex((c) => c.number === currentConv.value?.number);
  const next = (curIdx < 0 ? 0 : curIdx + delta + list.length) % list.length;
  openConversation(list[next].number);
}

defineExpose({ focusTyper, moveRecent, scrollToBottom, msgsRef, typerRef, draft, onBackspaceBtn });
</script>

<template>
  <WindowFrame
    title="聊天框"
    icon="./spr/ReChatTitle.png"
    :width="1092"
    :height="728"
    :init-left="96"
    :init-top="131"
    :z-index="zIndex"
    :scale="scale"
    :stage-w="stageW"
    :stage-h="stageH"
    :account="currentAccountObj"
    :show-double-close="true"
    @close="emit('close')"
    @focus="emit('focus')"
  >
    <div style="position:absolute;left:7.8px;top:49.4px;width:1068.6px;height:663px;background:#F5F2EB">
      <!-- 左侧最近聊天列表 -->
      <div style="position:absolute;left:0;top:0;width:338px;height:663px;border-right:2px solid #d6cfc2">
        <div
          ref="recentListRef"
          class="no-scrollbar"
          style="position:absolute;left:0;top:12px;width:336px;height:639px;overflow-y:auto;overflow-x:hidden"
        >
          <div
            v-if="!visibleRecentConvs.length"
            style="padding:36px 16px;text-align:center;font-size:23px;color:#9c9486;line-height:1.5"
          >
            暂无最近聊天<br>
            <span style="font-size:19px">可从「好友」列表进入会话</span>
          </div>
          <div
            v-for="c in visibleRecentConvs"
            :key="c.number"
            :data-rconv="c.number"
            class="list-row"
            :class="{ rowcur: currentConv?.number === c.number, rowsel: currentConv?.number === c.number }"
            style="height:85.8px"
            :style="{ background: currentConv?.number !== c.number && state.pinned[c.number] ? 'rgba(179,166,147,.20)' : undefined }"
            @click="openConversation(c.number); focusTyper()"
            @contextmenu.prevent="togglePin(c.number)"
          >
            <img
              :src="avatarOf(c.number).src"
              loading="lazy"
              decoding="async"
              :style="{
                position: 'absolute', left: '13px', top: '14.3px',
                width: '57.2px', height: '57.2px', borderRadius: '3px',
                imageRendering: avatarOf(c.number).px,
              }"
            >
            <span
              v-if="hasUnread(c)"
              style="position:absolute;left:58px;top:10px;width:12px;height:12px;border-radius:50%;background:#BE3A2B;box-shadow:0 0 0 2px #F5F2EB"
            ></span>
            <div
              style="position:absolute;left:78px;top:10.4px;right:10px;display:flex;align-items:center;gap:4px"
            >
              <span
                style="flex:1;min-width:0;font-size:30px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
                :style="{ color: state.muted[c.number] ? '#9c9486' : '#3b3832' }"
              >{{ c.name }}</span>
              <span
                v-if="state.pinned[c.number]"
                style="flex-shrink:0;font-size:15px;padding:1px 5px;border-radius:3px;background:#4E4D47;color:#F5F2EB"
              >顶</span>
            </div>
            <div style="position:absolute;left:78px;top:49.4px;right:10px;font-size:24px;color:#8c8377;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
              {{ previewOf(c) }}
            </div>
            <div style="position:absolute;left:0;right:0;bottom:0;height:1px;background:#d6cfc2"></div>
          </div>
        </div>
      </div>

      <!-- 右侧聊天主体 -->
      <div
        id="chatbody"
        style="position:absolute;left:338px;top:0;width:730.6px;height:663px;background:#F5F2EB"
        @dragover.prevent="dragOver = true"
        @dragleave="dragOver = false"
        @drop.prevent="onDrop"
      >
        <!-- 拖拽遮罩 -->
        <div
          v-if="dragOver"
          style="position:absolute;inset:8px;z-index:90;background:rgba(245,242,235,.92);border:3px dashed #4E4D47;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:30px;color:#4E4D47;pointer-events:none"
        >
          松开以发送图片 / 视频 / 文件
        </div>

        <!-- 顶部深色栏 -->
        <div
          style="position:absolute;left:0;right:0;top:0;height:44.2px;background:#4E4D47;color:#D8D3CA;display:flex;align-items:center;padding:0 12px;gap:8px"
        >
          <span style="flex:1;min-width:0;text-align:center;font-size:31px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-left:110px">
            {{ state.connectError ? ('连不上数据层：' + state.connectError) : (currentConv ? `与 ${currentConv.name} 聊天` : '聊天') }}
          </span>
          <span
            v-if="currentConv"
            class="cursorable"
            title="切换免打扰 (快捷键 Home)"
            style="flex-shrink:0;font-size:19px;padding:2px 10px;border-radius:4px"
            :style="{
              background: state.muted[currentConv.number] ? '#9c9486' : 'rgba(255,255,255,.14)',
              color: state.muted[currentConv.number] ? '#fff' : '#D8D3CA',
            }"
            @click="toggleMute(currentConv.number)"
          >{{ state.muted[currentConv.number] ? '已免打扰' : '免打扰' }}</span>
          <span
            v-if="currentConv"
            class="cursorable"
            title="会话详情 / 群管理 / 补拉历史"
            style="flex-shrink:0;font-size:22px;padding:1px 9px;border-radius:4px;background:rgba(255,255,255,.14);color:#D8D3CA"
            @click.stop="openDrawer"
          >⋯</span>
        </div>

        <!-- 消息区 -->
        <div
          ref="msgsRef"
          class="no-scrollbar"
          style="position:absolute;left:0;right:0;top:44.2px;bottom:156px;overflow-y:auto;overflow-x:hidden;display:flex;flex-direction:column;gap:22px;padding:14px 16px 24px;contain:content"
          @scroll.passive="onMsgsScroll"
          @wheel.passive="onUserBrowseMsgs"
          @click="drawerOpen = false"
        >
          <div
            v-if="hiddenCount > 0"
            class="cursorable"
            style="align-self:center;padding:4px 16px;background:#E7E0D7;color:#6b665c;border-radius:4px;font-size:21px;border:1px solid #cfc8bc;flex-shrink:0"
            @click="loadMore"
          >加载更早消息（还有 {{ hiddenCount }} 条）</div>

          <template v-for="(m, idx) in visibleMessages" :key="m.uid">
            <!-- QQ 风格居中时间分隔条（首条 / 间隔 ≥ 5 分钟 / 跨天显示） -->
            <div
              v-if="shouldShowTimeDivider(idx)"
              style="align-self:center;padding:2px 12px;border-radius:999px;background:rgba(179,166,147,.26);color:#8c8377;font-size:19px;line-height:22px;flex-shrink:0;user-select:none"
            >{{ formatDividerTime(msgTimeMs(m)) }}</div>

            <div
              :data-mid="m.message_id || ''"
              class="msgrow"
              :class="{ out: m.dir === 'out', recalled: m.recalled }"
              style="position:relative;display:flex;align-items:flex-start;width:100%;flex-shrink:0"
              :style="{ justifyContent: m.dir === 'out' ? 'flex-end' : 'flex-start' }"
              @contextmenu="onMsgContext($event, m)"
            >
            <!-- 对方头像（双击戳一戳） -->
            <img
              v-if="m.dir === 'in'"
              :src="msgAvatar(m).src"
              loading="lazy"
              decoding="async"
              title="双击戳一戳"
              style="width:57.2px;height:57.2px;flex:0 0 57.2px;border-radius:3px;cursor:pointer"
              :style="{ imageRendering: msgAvatar(m).px }"
              @dblclick="onAvatarDblClick(m)"
            >

            <div
              style="display:flex;flex-direction:column;min-width:0"
              :style="{
                alignItems: m.dir === 'out' ? 'flex-end' : 'flex-start',
                marginLeft: m.dir === 'in' ? '15.6px' : '0',
                marginRight: m.dir === 'out' ? '15.6px' : '0',
              }"
            >
              <!-- 群聊发送者名 -->
              <div
                v-if="m.dir === 'in' && currentConv?.type === 'group' && m.from_name"
                style="font-size:20.8px;color:#9c9486;line-height:1;margin-bottom:5px;white-space:pre"
              >{{ m.from_name }}</div>

              <!-- 气泡本体 -->
              <div
                :class="{ bub: !isBareImage(m) }"
                :style="highlightedMid && m.message_id === highlightedMid ? { boxShadow: '0 0 0 3px #4E4D47', transition: 'box-shadow .2s' } : undefined"
                :title="formatFullTime(msgTimeMs(m))"
              >
                <!-- 引用条 -->
                <div
                  v-if="m.reply_to"
                  class="reply-quote"
                  :title="`原消息 ID: ${m.reply_to}（点击跳转）`"
                  @click="jumpToMessage(m.reply_to, m.message_id)"
                >
                  <template v-if="findQuotedMsg(m.reply_to)">
                    回复 {{ findQuotedMsg(m.reply_to)?.from_name || (findQuotedMsg(m.reply_to)?.dir === 'out' ? '我' : '对方') }}：{{ quotedSnippet(findQuotedMsg(m.reply_to)) }}
                  </template>
                  <template v-else>
                    回复 较早的历史消息（点击尝试补拉）
                  </template>
                </div>

                <!-- 文本正文 + 撤回胶囊 -->
                <template v-if="!isBareImage(m)">
                  <span>{{ m.text }}</span>
                  <span v-if="m.failed" style="color:#BE3A2B;margin-left:4px">⚠</span>
                  <span v-if="m.recalled" class="recall-pill">已撤回</span>
                </template>

                <!-- 图片（禁用原生拖拽避免吞掉 dblclick，确保双击必开大图） -->
                <img
                  v-for="(src, idx) in imgSrcsOf(m)"
                  :key="'img_' + idx"
                  data-chat-img="1"
                  :src="src"
                  draggable="false"
                  loading="lazy"
                  decoding="async"
                  title="双击查看大图 / 右键复制图片"
                  style="display:block;height:150px;width:auto;max-width:260px;object-fit:contain;border-radius:4px;cursor:pointer"
                  :style="{ marginTop: isBareImage(m) && idx === 0 ? '0px' : '6px' }"
                  @dblclick.stop.prevent="state.viewerSrc = src"
                >

                <!-- 视频 -->
                <div
                  v-for="(vsrc, idx) in videoSrcsOf(m)"
                  :key="'vid_' + idx"
                  style="margin-top:6px"
                >
                  <video
                    :src="vsrc + '#t=0.01'"
                    controls
                    playsinline
                    preload="metadata"
                    style="display:block;max-width:300px;max-height:200px;border-radius:4px;background:#1f1d1a"
                    @loadedmetadata="onVideoMeta($event, vsrc)"
                  ></video>
                  <div style="display:flex;align-items:center;gap:8px;margin-top:4px;font-size:17px">
                    <span v-if="unsupportedVideos[vsrc]" style="color:#BE3A2B">
                      ⚠ 浏览器不支持 H.265/HEVC 画面解码
                    </span>
                    <a
                      :href="vsrc"
                      target="_blank"
                      download
                      style="color:#5B7065;text-decoration:underline"
                    >下载 / 用外部播放器打开</a>
                  </div>
                </div>

                <!-- 语音 -->
                <audio
                  v-for="(asrc, idx) in audioSrcsOf(m)"
                  :key="'aud_' + idx"
                  :src="asrc"
                  controls
                  preload="none"
                  style="display:block;margin-top:6px;height:36px;max-width:260px"
                ></audio>

                <!-- 文件 -->
                <a
                  v-for="(f, idx) in fileItemsOf(m)"
                  :key="'file_' + idx"
                  :href="f.url"
                  target="_blank"
                  download
                  style="display:inline-flex;align-items:center;gap:6px;margin-top:6px;padding:4px 10px;background:rgba(255,255,255,.55);border:1px solid #bfb7a9;border-radius:4px;color:#3b3832;text-decoration:none;font-size:21px"
                >📎 {{ f.label }}</a>

                <!-- 合并转发卡片 -->
                <div
                  v-for="fid in (m.forwards || [])"
                  :key="fid"
                  class="fwd-card"
                  @click="openForward(fid)"
                >
                  <div style="font-size:22px;color:#3b3832">合并转发的聊天记录</div>
                  <div style="font-size:18px;color:#8c8377;margin-top:2px">点击查看详情 →</div>
                </div>
              </div>
            </div>

            <!-- 自己头像 -->
            <img
              v-if="m.dir === 'out'"
              :src="msgAvatar(m).src"
              loading="lazy"
              decoding="async"
              style="width:57.2px;height:57.2px;flex:0 0 57.2px;border-radius:3px"
              :style="{ imageRendering: msgAvatar(m).px }"
            >
            </div>
          </template>
        </div>

        <!-- 一键回到底部悬浮按钮 -->
        <div
          v-if="showJumpBottom"
          class="cursorable"
          title="回到底部 (快捷键 End)"
          style="position:absolute;right:18px;bottom:170px;z-index:55;padding:4px 12px;background:rgba(78,77,71,.9);color:#F5F2EB;border-radius:999px;font-size:20px;box-shadow:0 2px 8px rgba(40,28,4,.28)"
          @click="scrollToBottom"
        >↓ 回到底部</div>

        <!-- 消息右键菜单（无表情回应） -->
        <div
          v-if="ctxMenu"
          class="ctx-menu"
          :style="{ left: ctxMenu.x + 'px', top: ctxMenu.y + 'px' }"
          @click.stop
        >
          <div v-if="ctxMenu.msg.message_id" class="ctx-item" @click="ctxReply(ctxMenu.msg)">引用回复</div>
          <div
            v-if="currentConv?.type === 'group' && ctxMenu.msg.dir === 'in' && ctxMenu.msg.from"
            class="ctx-item"
            @click="ctxAt(ctxMenu.msg)"
          >@TA</div>
          <div
            v-if="currentAccountObj?.kind === 'qq' && ctxMenu.msg.dir === 'in'"
            class="ctx-item"
            @click="ctxPoke(ctxMenu.msg)"
          >戳一戳</div>
          <div v-if="ctxMenu.imgSrc" class="ctx-item" @click="ctxCopyImg(ctxMenu.imgSrc)">复制图片</div>
          <div v-if="ctxMenu.imgSrc" class="ctx-item" @click="ctxOpenImg(ctxMenu.imgSrc)">查看大图</div>
          <div class="ctx-item" @click="ctxCopy(ctxMenu.msg)">复制文字</div>
          <div
            v-if="ctxMenu.msg.dir === 'out' && ctxMenu.msg.message_id && !ctxMenu.msg.recalled && currentAccountObj?.kind === 'qq'"
            class="ctx-item danger"
            @click="ctxRecall(ctxMenu.msg)"
          >撤回消息</div>
        </div>

        <!-- 右侧详情抽屉（⋯） -->
        <div
          v-if="drawerOpen && currentConv"
          class="no-scrollbar"
          style="position:absolute;right:0;top:44.2px;bottom:156px;width:300px;background:#EFECE5;border-left:2px solid #cfc8bc;z-index:60;display:flex;flex-direction:column;box-shadow:-4px 0 12px rgba(40,28,4,.15)"
          @click.stop
        >
          <div style="display:flex;border-bottom:1px solid #cfc8bc;padding:4px 8px;gap:4px">
            <div class="ctab" :class="{ on: drawerTab === 'info' }" style="font-size:19px;padding:4px 8px" @click="drawerTab = 'info'">概览</div>
            <div v-if="currentConv.type === 'group'" class="ctab" :class="{ on: drawerTab === 'notices' }" style="font-size:19px;padding:4px 8px" @click="drawerTab = 'notices'; loadNotices()">公告</div>
            <div v-if="currentConv.type === 'group'" class="ctab" :class="{ on: drawerTab === 'members' }" style="font-size:19px;padding:4px 8px" @click="drawerTab = 'members'">成员</div>
          </div>

          <div class="no-scrollbar selectable" style="flex:1;overflow-y:auto;padding:10px">
            <!-- 概览 -->
            <div v-if="drawerTab === 'info'" style="display:flex;flex-direction:column;gap:8px">
              <div style="font-size:21px;color:#3b3832">{{ currentConv.name }}</div>
              <div style="font-size:18px;color:#8c8377">号码：{{ currentConv.number }}　权限：{{ currentConv.permission }}</div>

              <div v-if="strangerInfo && currentConv.type === 'contact'" style="padding:8px;background:#F6F3EC;border:1px solid #d6cfc2;font-size:18px;color:#4E4D47">
                <div>昵称：{{ strangerInfo.nickname || strangerInfo.nick || '-' }}</div>
                <div v-if="strangerInfo.sex">性别：{{ strangerInfo.sex }}</div>
                <div v-if="strangerInfo.age">年龄：{{ strangerInfo.age }}</div>
              </div>

              <div class="cbtn" style="background:#4E4D47" @click="togglePin(currentConv.number)">
                {{ state.pinned[currentConv.number] ? '取消置顶' : '置顶会话' }}
              </div>
              <div class="cbtn" style="background:#7A8B99" @click="syncConvHistory(currentConv.number, 20)">补拉最近 20 条历史</div>
              <div class="cbtn" style="background:#8A7E72" @click="onEditConvPermission">修改会话权限</div>
              <div
                v-if="currentConv.type === 'contact' && currentAccountObj?.kind === 'qq'"
                class="cbtn"
                style="background:#B2A38A"
                @click="pokeUser(currentConv.number)"
              >戳一戳对方</div>
              <div
                v-if="currentConv.type === 'contact' && currentAccountObj?.kind === 'qq'"
                class="cbtn"
                style="background:#6D8C7D"
                @click="openFriendQzone(currentConv.number)"
              >看 TA 的空间</div>
              <div
                v-if="currentConv.type === 'group' && currentAccountObj?.kind === 'qq'"
                class="cbtn"
                style="background:#BE3A2B;margin-top:8px"
                @click="onLeaveGroup"
              >退出该群</div>
            </div>

            <!-- 群公告 -->
            <div v-else-if="drawerTab === 'notices'" style="display:flex;flex-direction:column;gap:8px">
              <textarea v-model="newNoticeText" class="pixel-input" rows="2" placeholder="发布新群公告（需管理员）…" style="width:100%;font-size:18px"></textarea>
              <div class="cbtn" style="background:#4FA45B" @click="onPublishNotice">发布公告</div>
              <div v-if="!groupNotices.length" style="font-size:19px;color:#9c9486;padding:8px 0">暂无群公告</div>
              <div
                v-for="(n, i) in groupNotices"
                :key="n.notice_id || n.id || i"
                style="padding:8px;background:#F6F3EC;border:1px solid #d6cfc2;font-size:18px;color:#3b3832"
              >
                <div style="white-space:pre-wrap;word-break:break-word">{{ n.message?.text || n.content || n.text || '' }}</div>
                <div style="display:flex;justify-content:flex-end;margin-top:4px">
                  <span class="cursorable" style="color:#BE3A2B;font-size:17px" @click="onDelNotice(n)">删除</span>
                </div>
              </div>
            </div>

            <!-- 群成员 -->
            <div v-else style="display:flex;flex-direction:column;gap:6px">
              <input v-model="memberFilter" class="pixel-input" placeholder="搜索群成员…" style="width:100%;font-size:18px">
              <div style="font-size:17px;color:#8c8377">共 {{ groupMembers.length }} 人</div>
              <div
                v-for="mb in filteredMembers"
                :key="String(mb.user_id)"
                style="display:flex;align-items:center;gap:6px;padding:4px 0;border-bottom:1px solid #e0dad0;font-size:18px"
              >
                <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#3b3832">
                  {{ mb.card || mb.nickname || mb.user_id }}
                </span>
                <span class="cursorable" style="color:#6D8C7D;font-size:17px" @click="draft += `@[${mb.user_id}] `; drawerOpen = false; focusTyper()">@</span>
                <span class="cursorable" style="color:#8A7E72;font-size:17px" @click="pokeUser(String(mb.user_id), currentConv.number)">戳</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 输入区 -->
        <div
          id="composer"
          style="position:absolute;left:0;right:0;bottom:0;height:156px;background:#F5F2EB;border-top:1px solid #cfc8bc"
          @mousedown="focusTyper"
        >
          <!-- 引用提示条 -->
          <div
            v-if="state.replyTarget"
            style="position:absolute;left:16px;right:16px;top:-34px;height:30px;padding:0 10px;background:#EFECE5;border:1px solid #cfc8bc;border-radius:4px 4px 0 0;display:flex;align-items:center;gap:8px;font-size:19px;color:#6b665c"
          >
            <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
              回复 {{ state.replyTarget.from_name || '消息' }}：{{ state.replyTarget.text }}
            </span>
            <span class="cursorable" style="color:#BE3A2B;font-size:21px" @click.stop="state.replyTarget = null">×</span>
          </div>

          <!-- @ 候选浮层 -->
          <div
            v-if="atQuery !== null && atCandidates.length"
            style="position:absolute;left:20px;bottom:160px;width:280px;max-height:220px;overflow-y:auto;background:#F6F3EC;border:2px solid #6A665D;box-shadow:3px 4px 8px rgba(40,28,4,.25);z-index:110"
          >
            <div
              v-for="mb in atCandidates"
              :key="String(mb.user_id)"
              class="ctx-item"
              style="font-size:20px;padding:5px 12px"
              @mousedown.prevent="insertAtMember(mb)"
            >
              {{ mb.card || mb.nickname || mb.user_id }}
              <span style="color:#9c9486;font-size:17px;margin-left:4px">{{ mb.user_id }}</span>
            </div>
          </div>

          <div
            v-if="!draft"
            style="position:absolute;left:20.8px;top:24px;font-size:27px;color:#B7B0A4;pointer-events:none"
          >
            {{ aiStatus || '输入消息（Enter 发送，Shift+Enter 换行，Tab 续写，可拖入图片/视频/文件）' }}
          </div>
          <textarea
            id="typer"
            ref="typerRef"
            v-model="draft"
            maxlength="2000"
            rows="2"
            style="position:absolute;left:20.8px;top:18px;right:20.8px;height:80px;border:0;outline:0;background:transparent;font-family:inherit;font-size:30px;line-height:34px;color:#3a3833;resize:none"
            @input="onDraftInput"
            @keydown="onTyperKeydown"
            @paste="onPaste"
          ></textarea>

          <div style="position:absolute;left:15.6px;right:230px;bottom:24px;height:12px;background:#E3DED4;border-radius:2px;overflow:hidden">
            <div :style="{ height: '100%', width: progWidth, background: '#A49683' }"></div>
          </div>

          <div
            class="cursorable"
            title="发送（Enter）"
            style="position:absolute;right:126px;bottom:14px;height:31px;padding:0 14px;background:#4E4D47;color:#F5F2EB;border-radius:4px;font-size:21px;display:flex;align-items:center;justify-content:center"
            @mousedown.prevent
            @click.stop="onSend"
          >发送</div>

          <div
            class="cursorable"
            title="退格（Backspace）"
            style="position:absolute;right:15.6px;bottom:14px;padding:3px 6px;background:#B2A38A;border-radius:4px"
            @mousedown.prevent.stop="onBackspaceBtn"
          >
            <img :src="'./spr/back.png'" style="width:98.8px;height:26px;image-rendering:pixelated;display:block">
          </div>
        </div>
      </div>
    </div>
  </WindowFrame>
</template>
