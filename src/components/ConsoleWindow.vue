<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { formatDsStats } from '../api/ds';
import { rpc } from '../api/rpc';
import type { AccountItem } from '../api/types';
import { sendSystemNotification } from '../composables/useNotify';
import {
  accountDisplayName,
  bulkAction,
  isAccountEnabled,
  isAccountHidden,
  loadAccounts,
  loadClients,
  loadRequests,
  rebuildAccountCache,
  removeAccountLocally,
  restoreHiddenAccounts,
  saveSettings,
  showToast,
  state,
  switchAccount,
  updatePermission,
  updateProfilePicture,
} from '../stores/appStore';
import WindowFrame from './WindowFrame.vue';

defineProps<{ scale: number; stageW: number; stageH: number; zIndex: number }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'focus'): void }>();

const tab = ref<'accounts' | 'requests' | 'ai'>('accounts');
const refreshing = ref(false);
const rebuildingCache = ref(false);

// 虚拟账号表单
const showVirt = ref(false);
const virtName = ref('');
const virtAlias = ref('');

// 扫码登录状态
const selectedClient = ref('auto');
const signinId = ref('');
const signinState = ref('');
const signinMsg = ref('');
const signinQr = ref('');
const showSigninBox = ref(false);
let signinTimer: number | null = null;

// 头像上传
const avatarTarget = ref('');
const avatarInputRef = ref<HTMLInputElement | null>(null);

// AI 配置
const dsKey = ref(state.settings.ds?.key || '');
const dsModel = ref(state.settings.ds?.model || 'deepseek-chat');
const dsEffort = ref<'off' | 'low' | 'high'>(state.settings.ds?.effort || 'low');
const dsSaved = ref(false);
const notifyEnabled = computed(() => state.settings.notify !== false);
const visibleAccounts = computed(() => state.accounts.filter((a) => !isAccountHidden(a.number)));
const hiddenCount = computed(() => state.accounts.filter((a) => isAccountHidden(a.number)).length);

function toggleNotify() {
  state.settings.notify = !notifyEnabled.value;
  saveSettings();
  showToast(state.settings.notify ? '已开启新消息系统弹窗' : '已关闭新消息系统弹窗');
}

async function testNotify() {
  const ok = await sendSystemNotification('SeagullClient 通知测试', '收到新消息时会这样提醒你（点击可唤起窗口）');
  if (!ok) showToast('未能弹出系统通知，请检查系统通知权限');
}

const signinClients = computed(() => state.clients.filter((c) => c.supports_signin));
const clientHint = computed(() =>
  state.clients.length ? '已启用协议端：' + state.clients.map((c) => c.label || c.name).join('、') : '',
);
const dsStatsText = computed(() => formatDsStats(state.settings.dsStats));

const STATE_BADGE: Record<string, { text: string; bg: string }> = {
  online: { text: '在线', bg: '#4FA45B' },
  offline: { text: '离线', bg: '#8C8880' },
  need_login: { text: '需登录', bg: '#D97706' },
  rate_limited: { text: '限流', bg: '#C2453F' },
  disabled: { text: '禁用', bg: '#6B665C' },
};

async function onRefreshAccounts() {
  refreshing.value = true;
  await Promise.all([loadAccounts(false), loadClients()]);
  refreshing.value = false;
}

async function onRebuildCache() {
  if (rebuildingCache.value || !state.activeAccount) return;
  rebuildingCache.value = true;
  try {
    await rebuildAccountCache(state.activeAccount);
  } catch (e) {
    showToast('重建缓存失败：' + (e instanceof Error ? e.message : String(e)));
  } finally {
    rebuildingCache.value = false;
  }
}

async function onCreateVirtual() {
  try {
    await rpc('create_virtual_account', { name: virtName.value.trim(), alias: virtAlias.value.trim() });
    virtName.value = '';
    virtAlias.value = '';
    showVirt.value = false;
    await loadAccounts(false);
    showToast('虚拟账号已创建');
  } catch (e) {
    showToast('创建失败：' + (e instanceof Error ? e.message : String(e)));
  }
}

function stopSigninTimer() {
  if (signinTimer !== null) {
    clearInterval(signinTimer);
    signinTimer = null;
  }
}

async function pollSignin() {
  if (!signinId.value) return;
  try {
    const r = await rpc<{ state: string; qq_number?: string; detail?: string; qrcode?: string }>('signin_poll', {
      signin_id: signinId.value,
    });
    signinState.value = r.state;
    if (r.state === 'ok') {
      stopSigninTimer();
      signinId.value = '';
      signinQr.value = '';
      signinMsg.value = '登录成功：' + (r.qq_number || '');
      await loadAccounts(false);
      return;
    }
    if (r.state === 'waiting') {
      if (r.qrcode) signinQr.value = r.qrcode;
      return;
    }
    stopSigninTimer();
    signinId.value = '';
    signinQr.value = '';
    signinMsg.value = `登录结束：${r.state}${r.detail ? `（${r.detail}）` : ''}`;
  } catch (e) {
    stopSigninTimer();
    signinId.value = '';
    signinMsg.value = '查询失败：' + (e instanceof Error ? e.message : String(e));
  }
}

async function startSignin() {
  showSigninBox.value = true;
  if (signinId.value) { signinMsg.value = '已有登录在进行中'; return; }
  if (state.clients.length && !signinClients.value.length) {
    signinState.value = 'error';
    signinMsg.value = '当前仅启用自动发现客户端（如 NeroNet），请直接在本机登录桌面 QQ 后点「刷新账号」。';
    return;
  }
  signinState.value = 'starting';
  signinMsg.value = '正在启动实例并获取二维码（首次可能需数十秒）…';
  try {
    const r = await rpc<{ QRcode: string; signin_id: string; client?: string }>('signin', {
      client: selectedClient.value || 'auto',
    });
    signinId.value = r.signin_id;
    signinState.value = 'waiting';
    signinQr.value = r.QRcode;
    signinMsg.value = `请用手机 QQ 扫码登录${r.client ? ` [${r.client}]` : ''}`;
    stopSigninTimer();
    signinTimer = window.setInterval(pollSignin, 2000);
  } catch (e) {
    signinState.value = 'error';
    signinMsg.value = '登录启动失败：' + (e instanceof Error ? e.message : String(e));
  }
}

async function cancelSignin() {
  const id = signinId.value;
  stopSigninTimer();
  signinId.value = '';
  signinQr.value = '';
  signinState.value = 'killed';
  signinMsg.value = '已取消登录';
  if (id) {
    await rpc('kill_signin', { signin_id: id }).catch(() => {});
  }
}

function onRenameAccount(a: AccountItem) {
  const next = prompt(`设置账号 ${a.number} 的显示昵称（留空恢复默认）：`, accountDisplayName(a));
  if (next === null) return;
  if (!state.settings.aliases) state.settings.aliases = {};
  if (next.trim()) state.settings.aliases[a.number] = next.trim();
  else delete state.settings.aliases[a.number];
  saveSettings();
}

function onPickAvatar(num: string) {
  avatarTarget.value = num;
  avatarInputRef.value?.click();
}

function onAvatarChosen(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || !avatarTarget.value) return;
  const acc = avatarTarget.value;
  const fr = new FileReader();
  fr.onload = () => {
    updateProfilePicture(acc, String(fr.result)).catch((err) =>
      showToast('换头像失败：' + (err instanceof Error ? err.message : String(err))),
    );
  };
  fr.readAsDataURL(file);
}

async function onSetDefaultPerm(a: AccountItem) {
  const raw = prompt(`设置账号 ${a.number} 的默认会话权限（整数，必须低于当前终端权限）：`, '0');
  if (raw === null) return;
  const n = Number(raw.trim());
  if (!Number.isInteger(n)) { showToast('请输入整数'); return; }
  try {
    await updatePermission(a.number, n);
  } catch (e) {
    showToast('设置权限失败：' + (e instanceof Error ? e.message : String(e)));
  }
}

function onToggleAccount(a: AccountItem) {
  if (!state.settings.off) state.settings.off = {};
  const turningOff = isAccountEnabled(a.number);
  if (turningOff) state.settings.off[a.number] = true;
  else delete state.settings.off[a.number];
  saveSettings();
  if (turningOff && state.activeAccount === a.number) {
    const next = state.accounts.find((x) => isAccountEnabled(x.number));
    if (next) switchAccount(next.number);
  }
}

function onDeleteAccount(a: AccountItem) {
  if (!confirm(`仅从本客户端移出账号 ${a.number}？（不会删除 SuperSeagullSystem 中的账号和聊天记录，随时可恢复）`)) return;
  removeAccountLocally(a.number);
}

async function onHandleRequest(id: number, approve: boolean) {
  const p: Record<string, unknown> = { id, approve };
  if (!approve) {
    const reason = prompt('拒绝理由（可留空）：', '');
    if (reason === null) return;
    if (reason.trim()) p.reason = reason.trim();
  }
  try {
    await rpc('handle_request', p);
    await loadRequests();
    showToast(approve ? '已同意申请' : '已拒绝申请');
  } catch (e) {
    showToast('审批失败：' + (e instanceof Error ? e.message : String(e)));
  }
}

function saveDs() {
  state.settings.ds = {
    key: dsKey.value.trim(),
    model: dsModel.value.trim() || 'deepseek-chat',
    effort: dsEffort.value,
  };
  saveSettings();
  dsSaved.value = true;
  window.setTimeout(() => { dsSaved.value = false; }, 1200);
}

onMounted(() => {
  loadClients();
  loadRequests();
});
onUnmounted(stopSigninTimer);
</script>

<template>
  <WindowFrame
    title="控制台"
    icon="./spr/SettingTitle.png"
    :width="820"
    :height="630"
    :init-left="268"
    :init-top="145"
    :z-index="zIndex"
    :scale="scale"
    :stage-w="stageW"
    :stage-h="stageH"
    @close="emit('close')"
    @focus="emit('focus')"
  >
    <div style="position:absolute;left:18.2px;top:49.4px;width:778.4px;height:565px;display:flex;flex-direction:column;background:#F5F2EB">
      <!-- 标签页 -->
      <div style="display:flex;border-bottom:1px solid #cfc8bc;padding:0 10px;gap:6px;flex-shrink:0">
        <div class="ctab" :class="{ on: tab === 'accounts' }" @click="tab = 'accounts'">账号管理</div>
        <div class="ctab" :class="{ on: tab === 'requests' }" @click="tab = 'requests'; loadRequests()">
          好友/加群审批{{ state.requests.length ? ` (${state.requests.length})` : '' }}
        </div>
        <div class="ctab" :class="{ on: tab === 'ai' }" @click="tab = 'ai'">AI 续写设置</div>
      </div>

      <div class="no-scrollbar" style="flex:1;overflow-y:auto;padding:12px">
        <!-- Tab 1: 账号管理 -->
        <div v-if="tab === 'accounts'">
          <div style="display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding-bottom:10px">
            <div class="cbtn" style="background:#B2A38A" @click="onRefreshAccounts">
              {{ refreshing ? '刷新中…' : '刷新账号' }}
            </div>
            <div class="cbtn" style="background:#8D7E6A" title="清空当前账号本地消息缓存并从服务端全量重新同步" @click="onRebuildCache">
              {{ rebuildingCache ? '重建中…' : '重建缓存' }}
            </div>
            <select v-if="signinClients.length" v-model="selectedClient" class="pixel-input" style="font-size:19px">
              <option value="auto">自动选择协议端</option>
              <option v-for="c in signinClients" :key="c.name" :value="c.name">{{ c.label || c.name }}</option>
            </select>
            <div class="cbtn" style="background:#4FA45B" @click="startSignin">+ 扫码登录 QQ</div>
            <div class="cbtn" style="background:#6D8C7D" @click="showVirt = !showVirt">+ 新建虚拟账号</div>
            <div
              class="cbtn"
              style="margin-left:auto"
              :style="{ background: notifyEnabled ? '#4FA45B' : '#9c9486' }"
              @click="toggleNotify"
            >消息弹窗：{{ notifyEnabled ? '开' : '关' }}</div>
            <div class="cbtn" style="background:#7A8B99" @click="testNotify">测试弹窗</div>
          </div>

          <div v-if="clientHint" style="font-size:19px;color:#8c8377;padding-bottom:8px">{{ clientHint }}</div>

          <!-- 虚拟账号表单 -->
          <div v-if="showVirt" style="padding:8px 10px;margin-bottom:10px;background:#EFECE5;border:1px solid #d6cfc2;display:flex;gap:8px">
            <input v-model="virtName" class="pixel-input" placeholder="标识名 (英文/数字)" style="flex:1">
            <input v-model="virtAlias" class="pixel-input" placeholder="显示昵称" style="flex:1">
            <div class="cbtn" style="background:#4FA45B" @click="onCreateVirtual">创建</div>
          </div>

          <!-- 扫码框 -->
          <div v-if="showSigninBox" style="padding:10px;margin-bottom:10px;background:#EFECE5;border:1px solid #d6cfc2">
            <div style="font-size:21px;color:#3b3832;margin-bottom:4px">状态：{{ signinState }}</div>
            <div style="font-size:19px;color:#6b665c;margin-bottom:8px">{{ signinMsg }}</div>
            <img v-if="signinQr" :src="signinQr" style="width:220px;height:220px;image-rendering:auto;background:#fff;margin-bottom:10px;display:block">
            <div style="display:flex;gap:8px">
              <div class="cbtn" style="background:#B2A38A" @click="pollSignin">刷新二维码</div>
              <div class="cbtn" style="background:#8c8377" @click="cancelSignin">取消登录</div>
              <div class="cbtn" style="background:#BE3A2B" @click="cancelSignin().then(startSignin)">重新获取</div>
            </div>
          </div>

          <!-- 账号列表 -->
          <div v-if="!visibleAccounts.length" style="padding:20px;font-size:22px;color:#9c9486">没有显示的账号</div>
          <div
            v-for="a in visibleAccounts"
            :key="a.number"
            style="min-height:66px;border-bottom:1px solid #d6cfc2;display:flex;align-items:center;flex-wrap:wrap;padding:8px 4px;gap:6px"
          >
            <div
              style="flex:1;min-width:210px;font-size:23px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
              :style="{ color: isAccountEnabled(a.number) ? '#3b3832' : '#9c9486' }"
            >
              {{ accountDisplayName(a) || ('账号 ' + a.number) }}
              <span v-if="accountDisplayName(a)" style="color:#9c9486;font-size:19px;margin-left:4px">{{ a.number }}</span>
              <span class="cbadge" :style="{ background: a.kind === 'virtual' ? '#6D8C7D' : '#7A8B99' }">
                {{ a.kind === 'virtual' ? '虚拟' : 'QQ' }}
              </span>
              <span class="cbadge" :style="{ background: (STATE_BADGE[a.state] || STATE_BADGE.offline).bg }">
                {{ (STATE_BADGE[a.state] || { text: a.state }).text }}
              </span>
            </div>
            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
              <div class="cbtn" style="background:#6D8C7D" @click="onRenameAccount(a)">改名</div>
              <div class="cbtn" style="background:#7A8B99" @click="onPickAvatar(a.number)">换头像</div>
              <div class="cbtn" style="background:#8A7E72" @click="onSetDefaultPerm(a)">权限</div>
              <div class="cbtn" style="background:#9E8F78" @click="bulkAction(a.number, 'mutegroups')">群全免打扰</div>
              <div class="cbtn" style="background:#B2A38A" @click="bulkAction(a.number, 'mute')">全免打扰</div>
              <div class="cbtn" style="background:#8c8377" @click="bulkAction(a.number, 'close')">全关聊天</div>
              <div
                class="cbtn"
                :style="{ background: isAccountEnabled(a.number) ? '#4FA45B' : '#9c9486' }"
                @click="onToggleAccount(a)"
              >{{ isAccountEnabled(a.number) ? '开' : '关' }}</div>
              <div class="cbtn" style="background:#BE3A2B" title="仅从本客户端移出，不删除数据层账号" @click="onDeleteAccount(a)">移出</div>
            </div>
          </div>
          <div v-if="hiddenCount > 0" style="padding:10px 4px 2px;display:flex;align-items:center;gap:10px">
            <span style="font-size:19px;color:#8c8377">已从本端移出 {{ hiddenCount }} 个账号</span>
            <div class="cbtn" style="background:#B2A38A;font-size:18px;padding:3px 10px" @click="restoreHiddenAccounts">恢复显示</div>
          </div>
          <input ref="avatarInputRef" type="file" accept="image/*" style="display:none" @change="onAvatarChosen">
        </div>

        <!-- Tab 2: 好友/加群审批 -->
        <div v-else-if="tab === 'requests'">
          <div style="display:flex;align-items:center;gap:8px;padding-bottom:10px">
            <div style="font-size:22px;color:#6b665c;flex:1">待处理的好友 / 加群申请</div>
            <div class="cbtn" style="background:#B2A38A" @click="loadRequests">刷新申请</div>
          </div>
          <div v-if="!state.requests.length" style="padding:28px;text-align:center;font-size:22px;color:#9c9486">
            暂无待处理申请
          </div>
          <div
            v-for="r in state.requests"
            :key="r.id"
            style="padding:10px;border-bottom:1px solid #d6cfc2;display:flex;align-items:center;gap:10px"
          >
            <div style="flex:1;min-width:0">
              <div style="font-size:22px;color:#3b3832">
                [{{ r.request_type === 'group' ? (r.sub_type === 'invite' ? '邀请入群' : '加群申请') : '好友申请' }}]
                {{ r.request_type === 'group' ? `用户 ${r.user_id} → 群 ${r.group_id}` : `用户 ${r.user_id}` }}
                <span style="font-size:18px;color:#9c9486;margin-left:8px">账号 {{ r.account }}</span>
              </div>
              <div v-if="r.comment" style="font-size:19px;color:#6b665c;margin-top:3px">附言：{{ r.comment }}</div>
            </div>
            <div class="cbtn" style="background:#4FA45B" @click="onHandleRequest(r.id, true)">同意</div>
            <div class="cbtn" style="background:#BE3A2B" @click="onHandleRequest(r.id, false)">拒绝</div>
          </div>
        </div>

        <!-- Tab 3: AI 续写设置 -->
        <div v-else>
          <div style="display:flex;align-items:center;gap:8px;padding-bottom:12px">
            <div style="font-size:21px;color:#6b665c;white-space:nowrap">DeepSeek Key</div>
            <input v-model="dsKey" type="password" class="pixel-input" style="flex:1;min-width:0">
            <div style="font-size:21px;color:#6b665c;white-space:nowrap">模型</div>
            <input v-model="dsModel" class="pixel-input" style="width:190px">
            <div class="cbtn" style="background:#4FA45B" @click="saveDs">{{ dsSaved ? '已保存' : '保存' }}</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;padding-bottom:12px">
            <div style="font-size:21px;color:#6b665c;white-space:nowrap">思考强度</div>
            <div
              v-for="k in (['off', 'low', 'high'] as const)"
              :key="k"
              class="cbtn"
              :style="{ background: dsEffort === k ? '#4FA45B' : '#B2A38A' }"
              @click="dsEffort = k; saveDs()"
            >{{ k }}</div>
          </div>
          <div style="font-size:20px;color:#6b665c">{{ dsStatsText }}</div>
        </div>
      </div>
    </div>
  </WindowFrame>
</template>
