import { reactive } from 'vue';
import { rpc } from '../api/rpc';
import type { QzonePost } from '../api/types';
import { showToast, state } from './appStore';

export const qzoneState = reactive({
  targetUin: '',
  posts: [] as QzonePost[],
  total: 0,
  pos: 0,
  loading: false,
  error: '',
  detail: null as Record<string, unknown> | null,
  detailTid: '',
  detailLoading: false,
});

function extractList(data: unknown): { list: QzonePost[]; total: number } {
  if (Array.isArray(data)) return { list: data as QzonePost[], total: data.length };
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    const total = typeof obj.total === 'number' ? obj.total : 0;
    for (const k of ['msglist', 'list', 'posts', 'messages', 'data']) {
      if (Array.isArray(obj[k])) return { list: obj[k] as QzonePost[], total: total || (obj[k] as unknown[]).length };
    }
  }
  return { list: [], total: 0 };
}

export async function loadQzoneList(targetUin?: string, append = false): Promise<void> {
  if (!state.activeAccount) return;
  if (targetUin !== undefined) qzoneState.targetUin = targetUin.trim();
  const nextPos = append ? qzoneState.posts.length : 0;
  qzoneState.loading = true;
  qzoneState.error = '';
  try {
    const p: Record<string, unknown> = { account: state.activeAccount, pos: nextPos, num: 20 };
    if (qzoneState.targetUin) p.target_uin = Number(qzoneState.targetUin);
    const data = await rpc('get_qzone_msg_list', p);
    const { list, total } = extractList(data);
    qzoneState.total = total;
    qzoneState.pos = nextPos + list.length;
    qzoneState.posts = append ? [...qzoneState.posts, ...list] : list;
  } catch (e) {
    qzoneState.error = e instanceof Error ? e.message : String(e);
    if (!append) qzoneState.posts = [];
  } finally {
    qzoneState.loading = false;
  }
}

export async function loadQzoneDetail(tid: string, uin?: string | number): Promise<void> {
  if (!state.activeAccount || !tid) return;
  qzoneState.detailTid = tid;
  qzoneState.detailLoading = true;
  try {
    const p: Record<string, unknown> = { account: state.activeAccount, tid, pos: 0, num: 20 };
    if (uin) p.target_uin = Number(uin);
    else if (qzoneState.targetUin) p.target_uin = Number(qzoneState.targetUin);
    const data = await rpc<Record<string, unknown>>('get_qzone_msg_detail', p);
    qzoneState.detail = data || {};
  } catch (e) {
    showToast('加载评论详情失败：' + (e instanceof Error ? e.message : String(e)));
  } finally {
    qzoneState.detailLoading = false;
  }
}

export async function publishQzonePost(content: string, images: string[], ugcRight: number): Promise<boolean> {
  if (!content.trim()) return false;
  try {
    await rpc('send_qzone_msg', {
      account: state.activeAccount,
      content: content.trim(),
      images,
      ugc_right: ugcRight,
    });
    showToast('说说已发布');
    await loadQzoneList('');
    return true;
  } catch (e) {
    showToast('发布失败：' + (e instanceof Error ? e.message : String(e)));
    return false;
  }
}

export async function removeQzonePost(tid: string): Promise<void> {
  try {
    await rpc('delete_qzone_msg', { account: state.activeAccount, tid });
    qzoneState.posts = qzoneState.posts.filter((p) => p.tid !== tid);
    if (qzoneState.detailTid === tid) {
      qzoneState.detail = null;
      qzoneState.detailTid = '';
    }
    showToast('说说已删除');
  } catch (e) {
    showToast('删除失败：' + (e instanceof Error ? e.message : String(e)));
  }
}

export async function changeQzoneRight(tid: string, ugcRight: number): Promise<void> {
  try {
    await rpc('set_qzone_msg_right', { account: state.activeAccount, tid, ugc_right: ugcRight });
    const post = qzoneState.posts.find((p) => p.tid === tid);
    if (post) post.ugc_right = ugcRight;
    showToast('可见权限已修改');
  } catch (e) {
    showToast('修改权限失败：' + (e instanceof Error ? e.message : String(e)));
  }
}
