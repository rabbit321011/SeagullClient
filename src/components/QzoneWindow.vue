<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import type { QzonePost } from '../api/types';
import { accountDisplayName, currentAccountObj, state } from '../stores/appStore';
import {
  changeQzoneRight,
  loadQzoneDetail,
  loadQzoneList,
  publishQzonePost,
  qzoneState,
  removeQzonePost,
} from '../stores/qzoneStore';
import WindowFrame from './WindowFrame.vue';

defineProps<{ scale: number; stageW: number; stageH: number; zIndex: number }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'focus'): void }>();

const uinInput = ref(qzoneState.targetUin || '');
watch(() => qzoneState.targetUin, (v) => {
  if (uinInput.value !== v) uinInput.value = v;
});
const showComposer = ref(false);
const postText = ref('');
const postImages = ref<string[]>([]);
const postRight = ref(1);
const posting = ref(false);
const imgInputRef = ref<HTMLInputElement | null>(null);

const RIGHT_OPTIONS = [
  { value: 1, label: '所有人可见' },
  { value: 4, label: '仅好友可见' },
  { value: 64, label: '仅自己可见' },
];

function extractPics(p: QzonePost): string[] {
  const arr = p.images || p.pics || p.pic || [];
  if (!Array.isArray(arr)) return [];
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item === 'string' && item) out.push(item);
    else if (item && typeof item === 'object') {
      const u = item.url1 || item.url2 || item.url3 || item.url || item.smallurl;
      if (u) out.push(u);
    }
  }
  return out;
}

function formatTime(p: QzonePost): string {
  if (p.createTime) return String(p.createTime);
  const raw = p.time || p.created_time;
  if (raw) {
    const ts = raw > 1e12 ? raw : raw * 1000;
    return new Date(ts).toLocaleString();
  }
  return '';
}

function formatCommentText(s: unknown): string {
  return String(s || '').replace(/@\{[^}]*nick:([^,}]+)[^}]*\}/g, '@$1 ');
}

function postCommentCount(p: QzonePost): number {
  return Number(p.comment_num ?? p.cmtnum ?? 0);
}

function postRightVal(p: QzonePost): number {
  if (typeof p.ugc_right === 'number') return p.ugc_right;
  return p.is_private ? 64 : 1;
}

function postAuthor(p: QzonePost): string {
  if (p.name || p.nickname) return String(p.name || p.nickname);
  if (qzoneState.targetUin) return qzoneState.targetUin;
  return accountDisplayName(currentAccountObj.value) || state.activeAccount;
}

function isOwnPost(p: QzonePost): boolean {
  if (!qzoneState.targetUin) return true;
  return String(p.uin || '') === state.activeAccount;
}

function onPickImages(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = input.files;
  if (!files) return;
  const remain = 9 - postImages.value.length;
  for (let i = 0; i < Math.min(files.length, remain); i++) {
    const fr = new FileReader();
    fr.onload = () => {
      const du = String(fr.result);
      const b64 = du.slice(du.indexOf(',') + 1);
      postImages.value.push('base64://' + b64);
    };
    fr.readAsDataURL(files[i]);
  }
  input.value = '';
}

function previewImgSrc(s: string): string {
  if (s.startsWith('base64://')) return 'data:image/jpeg;base64,' + s.slice('base64://'.length);
  return s;
}

async function onPublish() {
  if (!postText.value.trim() || posting.value) return;
  posting.value = true;
  const ok = await publishQzonePost(postText.value, postImages.value, postRight.value);
  posting.value = false;
  if (ok) {
    postText.value = '';
    postImages.value = [];
    showComposer.value = false;
  }
}

function detailComments(): Array<Record<string, unknown>> {
  const d = qzoneState.detail;
  if (!d) return [];
  for (const k of ['comments', 'commentlist', 'list']) {
    if (Array.isArray(d[k])) return d[k] as Array<Record<string, unknown>>;
  }
  return [];
}

watch(() => state.activeAccount, () => {
  if (state.activeWindow === 'qzone') loadQzoneList('');
});

onMounted(() => {
  if (!qzoneState.loading) loadQzoneList();
});
</script>

<template>
  <WindowFrame
    title="新鲜事 · QQ空间"
    icon="./spr/News.png"
    :width="820"
    :height="660"
    :init-left="268"
    :init-top="140"
    :z-index="zIndex"
    :scale="scale"
    :stage-w="stageW"
    :stage-h="stageH"
    :account="currentAccountObj"
    @close="emit('close')"
    @focus="emit('focus')"
  >
    <div style="position:absolute;left:18.2px;top:49.4px;width:778.4px;height:595px;display:flex;flex-direction:column;background:#F5F2EB">
      <!-- 顶部工具条 -->
      <div style="display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #cfc8bc;flex-shrink:0">
        <div class="cbtn" style="background:#4E4D47" @click="uinInput = ''; loadQzoneList('')">我的说说</div>
        <input
          v-model="uinInput"
          class="pixel-input"
          placeholder="输入好友 QQ 号看空间…"
          style="width:230px;font-size:19px"
          @keydown.enter="loadQzoneList(uinInput)"
        >
        <div class="cbtn" style="background:#B2A38A" @click="loadQzoneList(uinInput)">查看</div>
        <div class="cbtn" style="background:#7A8B99" @click="loadQzoneList()">刷新</div>
        <div class="cbtn" style="background:#4FA45B;margin-left:auto" @click="showComposer = !showComposer">
          {{ showComposer ? '收起发表' : '+ 发说说' }}
        </div>
      </div>

      <!-- 发说说折叠区 -->
      <div v-if="showComposer" style="padding:10px 12px;background:#EFECE5;border-bottom:1px solid #cfc8bc;flex-shrink:0">
        <textarea
          v-model="postText"
          class="pixel-input"
          rows="3"
          placeholder="写点新鲜事…"
          style="width:100%;resize:none;font-size:21px;line-height:1.35"
        ></textarea>
        <div v-if="postImages.length" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
          <div v-for="(img, i) in postImages" :key="i" style="position:relative">
            <img :src="previewImgSrc(img)" style="width:64px;height:64px;object-fit:cover;border-radius:3px;border:1px solid #cfc8bc">
            <span
              class="cursorable"
              style="position:absolute;right:-4px;top:-4px;width:18px;height:18px;border-radius:50%;background:#BE3A2B;color:#fff;font-size:14px;display:flex;align-items:center;justify-content:center"
              @click="postImages.splice(i, 1)"
            >×</span>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;margin-top:8px">
          <input ref="imgInputRef" type="file" accept="image/*" multiple style="display:none" @change="onPickImages">
          <div class="cbtn" style="background:#7A8B99" @click="imgInputRef?.click()">+ 配图 ({{ postImages.length }}/9)</div>
          <select v-model.number="postRight" class="pixel-input" style="font-size:19px">
            <option v-for="o in RIGHT_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
          <div class="cbtn" style="background:#4FA45B;margin-left:auto" @click="onPublish">
            {{ posting ? '发布中…' : '发布说说' }}
          </div>
        </div>
      </div>

      <!-- 说说列表 -->
      <div class="no-scrollbar selectable" style="flex:1;overflow-y:auto;padding:12px">
        <div v-if="qzoneState.loading && !qzoneState.posts.length" style="padding:30px;text-align:center;font-size:24px;color:#8c8377">正在加载说说…</div>
        <div v-else-if="qzoneState.error" style="padding:24px;text-align:center;font-size:22px;color:#BE3A2B">
          <div>{{ qzoneState.error }}</div>
          <div class="cbtn" style="background:#B2A38A;margin-top:12px" @click="loadQzoneList()">重试加载</div>
        </div>
        <div v-else-if="!qzoneState.posts.length" style="padding:36px;text-align:center;font-size:24px;color:#9c9486">
          暂无说说动态
        </div>

        <div
          v-for="p in qzoneState.posts"
          :key="p.tid"
          style="padding:12px 14px;margin-bottom:12px;background:#FBF9F5;border:1px solid #d6cfc2;border-radius:6px"
        >
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
            <span style="font-size:23px;color:#3b3832">{{ postAuthor(p) }}</span>
            <span style="font-size:18px;color:#9c9486">{{ formatTime(p) }}</span>
            <span v-if="p.is_private" class="cbadge" style="background:#8C8880;margin-left:0">仅自己</span>
            <div style="margin-left:auto;display:flex;gap:6px;align-items:center">
              <select
                v-if="isOwnPost(p)"
                class="pixel-input"
                style="font-size:16px;padding:2px 4px"
                :value="postRightVal(p)"
                @change="changeQzoneRight(p.tid, Number(($event.target as HTMLSelectElement).value))"
              >
                <option v-for="o in RIGHT_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
              </select>
              <div class="cbtn" style="background:#B2A38A;font-size:17px;padding:3px 8px" @click="loadQzoneDetail(p.tid, p.uin)">
                评论{{ postCommentCount(p) ? ` (${postCommentCount(p)})` : '' }}
              </div>
              <div
                v-if="isOwnPost(p)"
                class="cbtn"
                style="background:#BE3A2B;font-size:17px;padding:3px 8px"
                @click="removeQzonePost(p.tid)"
              >删</div>
            </div>
          </div>

          <div style="font-size:24px;color:#3a3833;white-space:pre-wrap;word-break:break-word;line-height:1.4">
            {{ p.content || '' }}
          </div>

          <div v-if="extractPics(p).length" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
            <img
              v-for="(src, idx) in extractPics(p)"
              :key="idx"
              :src="src"
              loading="lazy"
              style="height:110px;width:auto;max-width:200px;object-fit:cover;border-radius:4px;cursor:pointer"
              @dblclick="state.viewerSrc = src"
            >
          </div>

          <!-- 展开评论区（含楼中楼回复） -->
          <div
            v-if="qzoneState.detailTid === p.tid"
            style="margin-top:10px;padding-top:8px;border-top:1px dashed #cfc8bc"
          >
            <div v-if="qzoneState.detailLoading" style="font-size:19px;color:#8c8377">加载评论中…</div>
            <div v-else-if="!detailComments().length" style="font-size:19px;color:#9c9486">暂无评论</div>
            <div
              v-for="(cm, ci) in detailComments()"
              :key="ci"
              style="font-size:20px;color:#4E4D47;padding:4px 0"
            >
              <div>
                <span style="color:#6D8C7D">{{ cm.name || cm.nickname || cm.uin || '用户' }}：</span>
                <span>{{ formatCommentText(cm.content) }}</span>
              </div>
              <div
                v-for="(rp, ri) in (Array.isArray(cm.replies) ? (cm.replies as Array<Record<string, unknown>>) : [])"
                :key="ri"
                style="padding-left:18px;font-size:19px;color:#6b665c;margin-top:2px"
              >
                <span style="color:#7A8B99">{{ rp.name || rp.uin || '用户' }}：</span>
                <span>{{ formatCommentText(rp.content) }}</span>
              </div>
            </div>
          </div>
        </div>

        <div v-if="qzoneState.posts.length && qzoneState.posts.length < qzoneState.total" style="text-align:center;padding:8px 0">
          <div class="cbtn" style="background:#B2A38A" @click="loadQzoneList(undefined, true)">
            {{ qzoneState.loading ? '加载中…' : `加载更多 (${qzoneState.posts.length}/${qzoneState.total})` }}
          </div>
        </div>
      </div>
    </div>
  </WindowFrame>
</template>
