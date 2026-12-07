<template>
  <!-- 整屏通知：Teleport 到 body，脱离应用窗口布局，铺满整块一体机大屏 -->
  <Teleport to="body">
    <div
      v-if="notice && fullscreen"
      class="notice-screen"
      :class="[isDark ? 'is-dark' : 'is-light', notice.level === 'urgent' ? 'is-urgent' : 'is-info']"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="notice-screen-title"
    >
      <div class="notice-screen__card">
        <div class="notice-screen__head">
          <span class="notice-screen__badge">
            <svg v-if="notice.level === 'urgent'" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <path d="M8.8 2.9h6.4l5.9 5.9v6.4l-5.9 5.9H8.8L2.9 15.2V8.8l5.9-5.9z" />
              <path d="M12 7.4v5.6" />
              <path d="M12 16.3h.01" />
            </svg>
            <svg v-else viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4.5 9.4v5.2h3.1l6.9 4.2V5.2L7.6 9.4H4.5z" />
              <path d="M17.4 8.7a4.6 4.6 0 0 1 0 6.6" />
            </svg>
            <span>{{ notice.level === 'urgent' ? '加急通知' : '通知' }}</span>
          </span>
          <span v-if="queueTotal > 1" class="notice-screen__queue">还有 {{ queueTotal - 1 }} 条待读</span>
        </div>

        <h1 id="notice-screen-title" class="notice-screen__title">{{ notice.title || '新通知' }}</h1>
        <div class="notice-screen__body">{{ notice.content || '（无正文）' }}</div>

        <div class="notice-screen__reply">
          <div class="notice-screen__reply-head">
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 7L4 12l5 5" />
              <path d="M4 12h9a6 6 0 0 1 6 6v1" />
            </svg>
            <span>回复老师</span>
            <span v-if="replies.length" class="notice-screen__reply-badge">已回复 {{ replies.length }} 条</span>
          </div>

          <div v-if="replies.length" class="notice-screen__reply-list">
            <div v-for="item in replies" :key="item.id" class="notice-screen__reply-item">
              <span class="notice-screen__reply-meta">{{ item.authorName || '匿名' }} · {{ formatReplyTime(item.createdAt) }}</span>
              <span class="notice-screen__reply-text">{{ item.content }}</span>
            </div>
          </div>

          <textarea
            v-model="replyDraft"
            class="notice-screen__reply-input"
            maxlength="200"
            placeholder="输入想对老师说的话…（Ctrl + Enter 发送）"
            rows="2"
            @keydown.ctrl.enter.prevent="submitReply"
            @keydown.meta.enter.prevent="submitReply"
          />
          <div class="notice-screen__reply-row">
            <input v-model="replyName" class="notice-screen__reply-name" maxlength="20" placeholder="署名（选填）" />
            <span class="notice-screen__reply-count">{{ replyDraft.length }}/200</span>
            <span v-if="replyError" class="notice-screen__reply-error">{{ replyError }}</span>
            <span v-else-if="replyHint" class="notice-screen__reply-hint">{{ replyHint }}</span>
            <button
              type="button"
              class="notice-screen__reply-send"
              :disabled="!canReply || replySending"
              @click="submitReply"
            >
              <span v-if="replySending" class="notice-screen__spinner" aria-hidden="true" />
              <svg v-else viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M4.5 11.6l14.8-6.4-6.4 14.8-2.1-6.3-6.3-2.1z" />
              </svg>
              {{ replySending ? '发送中…' : '发送回复' }}
            </button>
          </div>
        </div>

        <div class="notice-screen__divider" />

        <div class="notice-screen__foot">
          <span class="notice-screen__meta">发布于 {{ publishText }}</span>
          <span class="notice-screen__brand"><span class="notice-screen__brandbadge"><img class="notice-screen__brandmark" :src="logoUrl" alt="" /></span>星焰作业板</span>
        </div>

        <div class="notice-screen__actions">
          <button type="button" class="notice-screen__action" :disabled="marking" @click="$emit('read')">
            <span v-if="marking" class="notice-screen__spinner" aria-hidden="true" />
            <svg v-else viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4.5 12.6l4.6 4.6L19.5 6.8" />
            </svg>
            {{ marking ? '提交中…' : '我已阅读' }}
          </button>
          <span class="notice-screen__hint">本屏需点击「我已阅读」才会关闭</span>
        </div>
      </div>
    </div>
  </Teleport>

  <v-dialog v-if="!fullscreen" :model-value="Boolean(notice)" max-width="640" persistent scrollable>
    <v-card v-if="notice" class="rounded-xl read-dialog">
      <v-card-title class="d-flex align-center">
        <v-icon class="mr-2" :color="notice.level === 'urgent' ? 'error' : 'primary'">
          {{ notice.level === 'urgent' ? 'mdi-alert' : 'mdi-bullhorn-outline' }}
        </v-icon>
        <span class="text-h6">收到新通知</span>
        <v-chip class="ml-2" :color="notice.level === 'urgent' ? 'error' : 'primary'" size="small" variant="tonal">
          {{ notice.level === 'urgent' ? '加急' : '通知' }}
        </v-chip>
        <v-spacer />
        <v-chip v-if="queueTotal > 1" size="small" variant="text">还有 {{ queueTotal - 1 }} 条待读</v-chip>
      </v-card-title>
      <v-divider />
      <v-card-text class="pa-6">
        <div class="read-title">{{ notice.title || '新通知' }}</div>
        <div class="read-body">{{ notice.content || '（无正文）' }}</div>
        <div class="read-meta">发布于 {{ publishText }}</div>
        <div class="read-meta">本窗口需点击「我已阅读」才会关闭</div>
        <notice-reply-form :notice-id="notice.id" :replies="replies" @replied="onReplied" />
      </v-card-text>
      <v-divider />
      <v-card-actions class="pa-4">
        <v-spacer />
        <v-btn
          color="primary"
          :loading="marking"
          prepend-icon="mdi-check"
          size="large"
          variant="elevated"
          @click="$emit('read')"
        >
          我已阅读
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { NoticeItem, NoticeReplyItem } from '@starflame/shared'
import vuetify from '@/plugins/vuetify'
import logoUrl from '@/assets/logo.svg'
import NoticeReplyForm from '@/components/NoticeReplyForm.vue'
import { fetchNoticeReplies, formatReplyTime, sendNoticeReply } from '@/lib/noticeReply'

const props = defineProps<{ notice: NoticeItem | null; queueTotal: number; marking?: boolean }>()
const emit = defineEmits<{ read: []; replied: [item: NoticeReplyItem, replyCount: number] }>()

// ---- 文字回复：一体机可直接回复老师发的通知 ----
const replyDraft = ref('')
const replyName = ref('')
const replySending = ref(false)
const replyError = ref('')
const replyHint = ref('')
/** 服务端拉取的全部回复；null 表示还没拉到（先用本地缓存） */
const remoteReplies = ref<NoticeReplyItem[] | null>(null)
/** 本次会话刚发出的回复（立即显示在列表里） */
const localReplies = ref<NoticeReplyItem[]>([])

const replies = computed<NoticeReplyItem[]>(() => {
  const base = remoteReplies.value ?? props.notice?.myReplies ?? []
  const seen = new Set(base.map((item) => item.id))
  return [...base, ...localReplies.value.filter((item) => !seen.has(item.id))]
})
const canReply = computed(() => replyDraft.value.trim().length > 0 && !replySending.value)

function pushLocalReply(item: NoticeReplyItem): void {
  localReplies.value = [...localReplies.value, item]
}

// 换到另一条通知时重置输入并拉一次服务端回复，刷新页面后也能看到历史回复
watch(
  () => props.notice?.id,
  (id) => {
    replyDraft.value = ''
    replyName.value = ''
    replyError.value = ''
    replyHint.value = ''
    remoteReplies.value = null
    localReplies.value = []
    if (!id) return
    fetchNoticeReplies(id)
      .then((result) => {
        if (props.notice?.id !== id) return
        remoteReplies.value = result.items
      })
      .catch(() => undefined)
  },
  { immediate: true },
)

async function submitReply(): Promise<void> {
  const notice = props.notice
  if (!notice || !canReply.value) return
  replySending.value = true
  replyError.value = ''
  replyHint.value = ''
  try {
    const result = await sendNoticeReply(notice.id, {
      content: replyDraft.value.trim(),
      authorName: replyName.value.trim() || undefined,
    })
    pushLocalReply(result.reply)
    replyDraft.value = ''
    replyHint.value = '已发送，老师可以看到你的回复'
    emit('replied', result.reply, result.replyCount)
  } catch (error) {
    replyError.value = error instanceof Error ? error.message : '发送失败，请稍后重试'
  } finally {
    replySending.value = false
  }
}

function onReplied(item: NoticeReplyItem, replyCount: number): void {
  pushLocalReply(item)
  emit('replied', item, replyCount)
}

/** 老师勾选「整屏展示」的通知：读确认时覆盖整块大屏，而不是只铺满应用窗口 */
const fullscreen = computed(() => props.notice?.fullscreen === true)

/**
 * 整屏通知被 teleport 到 body，脱离了 .v-theme--dark 的 DOM 作用域，
 * 全局设计令牌不生效，所以这里直接读 Vuetify 的当前主题给根节点挂 is-light / is-dark，
 * 配色全部在 .notice-screen 上以局部变量定义，亮暗都跟作业板对齐。
 */
const isDark = computed(() => vuetify.theme.global.name.value !== 'light')

const publishText = computed(() => {
  const value = props.notice?.publishAt
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  const pad = (n: number) => String(n).padStart(2, '0')
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
})
</script>

<style scoped>
.read-title {
  font-size: var(--fs-display);
  font-weight: 700;
  line-height: 1.4;
  margin-bottom: 12px;
}

.read-body {
  font-size: var(--fs-xl);
  line-height: 1.7;
  white-space: pre-wrap;
  color: var(--text-2);
}

.read-meta {
  margin-top: 12px;
  font-size: var(--fs-sm);
  color: var(--text-3);
}

/* ------------------------------------------------------------------
   整屏通知：品牌暖色体系（与作业板卡片 / 令牌一致）
   配色以局部变量承载，亮暗两套 + 加急一套，Teleport 出去也能自洽
   ------------------------------------------------------------------ */
.notice-screen {
  position: fixed;
  inset: 0;
  z-index: 5000;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: auto;
  padding: clamp(24px, 4vw, 96px);
  font-family: 'Noto Sans CJK SC', 'Noto Sans SC', -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  -webkit-font-smoothing: antialiased;
  animation: notice-screen-in 0.36s cubic-bezier(0.4, 0, 0.2, 1) both;
}

@keyframes notice-screen-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

.notice-screen.is-light {
  --n-bg: #f7f4f0;
  --n-glow-1: rgba(255, 138, 31, 0.16);
  --n-glow-2: rgba(244, 81, 30, 0.1);
  --n-card: #ffffff;
  --n-border: #efeae4;
  --n-line: #efeae4;
  --n-text-1: #1f1b18;
  --n-text-2: #4a423c;
  --n-text-3: #8a8078;
  --n-accent: linear-gradient(100deg, #ff8a1f 0%, #f4511e 100%);
  --n-accent-solid: #f4511e;
  --n-badge-bg: rgba(255, 138, 31, 0.12);
  --n-badge-fg: #c2410c;
  --n-reply-bg: #fbf7f2;
  --n-shadow: 0 28px 70px rgba(90, 55, 25, 0.16), 0 2px 10px rgba(90, 55, 25, 0.06);
  background:
    radial-gradient(1100px 640px at 50% -12%, var(--n-glow-1), transparent 62%),
    radial-gradient(900px 620px at 100% 112%, var(--n-glow-2), transparent 60%),
    var(--n-bg);
}

.notice-screen.is-dark {
  --n-bg: #100e0c;
  --n-glow-1: rgba(255, 138, 31, 0.11);
  --n-glow-2: rgba(244, 81, 30, 0.08);
  --n-card: #211c17;
  --n-border: #3d332a;
  --n-line: #322a22;
  --n-text-1: #f6f1ea;
  --n-text-2: #d8cfc4;
  --n-text-3: #9b8f83;
  --n-accent: linear-gradient(100deg, #ff8a1f 0%, #f4511e 100%);
  --n-accent-solid: #f4511e;
  --n-badge-bg: rgba(255, 138, 31, 0.16);
  --n-badge-fg: #ffb066;
  --n-reply-bg: #191512;
  --n-shadow: 0 28px 80px rgba(0, 0, 0, 0.62), 0 2px 10px rgba(0, 0, 0, 0.45);
  background:
    radial-gradient(1100px 640px at 50% -12%, var(--n-glow-1), transparent 62%),
    radial-gradient(900px 620px at 100% 112%, var(--n-glow-2), transparent 60%),
    var(--n-bg);
}

.notice-screen.is-urgent {
  --n-accent: linear-gradient(100deg, #ff6b6f 0%, #e5484d 100%);
  --n-accent-solid: #e5484d;
  --n-badge-bg: rgba(229, 72, 77, 0.13);
  --n-badge-fg: #c02a2f;
}

.notice-screen.is-dark.is-urgent {
  --n-badge-bg: rgba(255, 107, 111, 0.16);
  --n-badge-fg: #ff9a9d;
}

.notice-screen__card {
  position: relative;
  width: min(1280px, 100%);
  padding: clamp(38px, 3.6vw, 72px) clamp(34px, 4.2vw, 84px) clamp(32px, 3.1vw, 58px);
  border: 1px solid var(--n-border);
  border-radius: var(--r-xl, 28px);
  background: var(--n-card);
  box-shadow: var(--n-shadow);
  overflow: hidden;
  text-align: left;
}

/* 顶部品牌渐变条 */
.notice-screen__card::before {
  content: '';
  position: absolute;
  inset: 0 0 auto 0;
  height: 5px;
  background: var(--n-accent);
}

/* 右上角一层极淡的品牌光，避免纯色卡片在大屏上发闷 */
.notice-screen__card::after {
  content: '';
  position: absolute;
  top: -40%;
  right: -10%;
  width: 46%;
  height: 120%;
  background: radial-gradient(closest-side, var(--n-glow-1), transparent 70%);
  pointer-events: none;
}

.notice-screen__head {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.notice-screen__badge {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 9px 20px;
  border-radius: 999px;
  background: var(--n-badge-bg);
  color: var(--n-badge-fg);
  font-size: clamp(14px, 1.15vw, 19px);
  font-weight: 700;
  letter-spacing: 0.06em;
}

.notice-screen__badge svg {
  width: 1.2em;
  height: 1.2em;
}

.notice-screen__queue {
  padding: 7px 16px;
  border: 1px solid var(--n-border);
  border-radius: 999px;
  font-size: clamp(13px, 1vw, 16px);
  color: var(--n-text-3);
}

.notice-screen__title {
  position: relative;
  margin: clamp(20px, 2.2vw, 34px) 0 0;
  font-family: 'Noto Serif CJK SC', 'Noto Serif SC', Georgia, 'Songti SC', serif;
  font-size: clamp(36px, 3.9vw, 68px);
  font-weight: 700;
  line-height: 1.22;
  letter-spacing: 0.01em;
  color: var(--n-text-1);
}

.notice-screen__body {
  position: relative;
  margin-top: clamp(14px, 1.6vw, 24px);
  max-width: 66ch;
  font-size: clamp(19px, 1.6vw, 29px);
  line-height: 1.8;
  white-space: pre-wrap;
  color: var(--n-text-2);
}

.notice-screen__reply {
  position: relative;
  margin-top: clamp(18px, 1.8vw, 26px);
  padding: clamp(13px, 1.4vw, 19px) clamp(15px, 1.6vw, 21px);
  border: 1px solid var(--n-line);
  border-radius: calc(var(--r-xl, 28px) * 0.5);
  background: var(--n-reply-bg);
}

.notice-screen__reply-head {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: clamp(13px, 1.05vw, 16px);
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--n-text-2);
}

.notice-screen__reply-head svg {
  width: 1.2em;
  height: 1.2em;
  color: var(--n-badge-fg);
}

.notice-screen__reply-badge {
  margin-left: auto;
  padding: 2px 11px;
  border-radius: 999px;
  background: var(--n-badge-bg);
  color: var(--n-badge-fg);
  font-size: 0.82em;
  font-weight: 600;
  letter-spacing: 0;
}

.notice-screen__reply-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 10px;
  max-height: 190px;
  overflow: auto;
}

.notice-screen__reply-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 12px;
  border-radius: 12px;
  background: color-mix(in oklch, var(--n-text-1), transparent 94%);
}

.notice-screen__reply-meta {
  font-size: 0.78em;
  color: var(--n-text-3);
}

.notice-screen__reply-text {
  font-size: clamp(15px, 1.15vw, 19px);
  line-height: 1.6;
  color: var(--n-text-2);
  white-space: pre-wrap;
  word-break: break-word;
}

.notice-screen__reply-input {
  box-sizing: border-box;
  width: 100%;
  min-height: 62px;
  margin-top: 10px;
  padding: 10px 14px;
  border: 1px solid var(--n-line);
  border-radius: 12px;
  background: var(--n-card);
  color: var(--n-text-1);
  font-family: inherit;
  font-size: clamp(15px, 1.15vw, 19px);
  line-height: 1.6;
  resize: vertical;
  outline: none;
  transition: border-color 0.18s ease, box-shadow 0.18s ease;
}

.notice-screen__reply-input::placeholder,
.notice-screen__reply-name::placeholder {
  color: var(--n-text-3);
}

.notice-screen__reply-input:focus,
.notice-screen__reply-name:focus {
  border-color: var(--n-accent-solid);
  box-shadow: 0 0 0 3px color-mix(in oklch, var(--n-accent-solid), transparent 82%);
}

.notice-screen__reply-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-top: 9px;
}

.notice-screen__reply-name {
  box-sizing: border-box;
  width: clamp(104px, 9vw, 148px);
  padding: 8px 12px;
  border: 1px solid var(--n-line);
  border-radius: 10px;
  background: var(--n-card);
  color: var(--n-text-1);
  font-family: inherit;
  font-size: clamp(13px, 1vw, 15px);
  outline: none;
  transition: border-color 0.18s ease, box-shadow 0.18s ease;
}

.notice-screen__reply-count,
.notice-screen__reply-hint,
.notice-screen__reply-error {
  font-size: clamp(12px, 0.95vw, 14px);
  font-variant-numeric: tabular-nums;
}

.notice-screen__reply-count {
  color: var(--n-text-3);
}

.notice-screen__reply-hint {
  color: var(--n-badge-fg);
}

.notice-screen__reply-error {
  color: #e5484d;
}

.notice-screen__reply-send {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-left: auto;
  height: clamp(38px, 2.9vw, 46px);
  padding: 0 clamp(15px, 1.3vw, 21px);
  border: 0;
  border-radius: 999px;
  background: var(--n-accent);
  color: #fff;
  font-family: inherit;
  font-size: clamp(13px, 1.05vw, 16px);
  font-weight: 700;
  letter-spacing: 0.04em;
  cursor: pointer;
  box-shadow: 0 8px 18px rgba(244, 81, 30, 0.26);
  transition: filter 0.18s ease, transform 0.2s ease, opacity 0.18s ease;
}

.notice-screen__reply-send:hover:not(:disabled) {
  filter: brightness(1.06);
}

.notice-screen__reply-send:active:not(:disabled) {
  transform: scale(0.97);
}

.notice-screen__reply-send:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.notice-screen__reply-send svg {
  width: 1.1em;
  height: 1.1em;
}

.notice-screen__divider {
  position: relative;
  height: 1px;
  margin: clamp(24px, 2.6vw, 40px) 0 clamp(18px, 2vw, 24px);
  background: var(--n-line);
}

.notice-screen__foot {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 24px;
  font-size: clamp(13px, 1.05vw, 16px);
  color: var(--n-text-3);
}

.notice-screen__brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-weight: 600;
  letter-spacing: 0.14em;
  color: var(--n-text-2);
}

.notice-screen__brandbadge {
  box-sizing: border-box;
  display: inline-grid;
  place-items: center;
  width: clamp(26px, 1.9vw, 34px);
  height: clamp(26px, 1.9vw, 34px);
  padding: 2px;
  border: 1px solid rgba(255, 138, 61, 0.32);
  border-radius: 10px;
  background: radial-gradient(circle at 30% 20%, rgba(255, 165, 58, 0.3), rgba(244, 81, 30, 0.12));
  box-shadow: 0 4px 14px rgba(244, 81, 30, 0.24), inset 0 1px 0 rgba(255, 233, 220, 0.18);
}

.notice-screen__brandmark {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 8px;
  object-fit: contain;
}

.notice-screen__actions {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: clamp(14px, 1.8vw, 26px);
  margin-top: clamp(22px, 2.4vw, 34px);
}

.notice-screen__action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  min-width: clamp(210px, 16vw, 270px);
  height: clamp(54px, 4.4vw, 68px);
  padding: 0 clamp(28px, 2.4vw, 40px);
  border: 0;
  border-radius: 999px;
  background: var(--n-accent);
  color: #fff;
  font-family: inherit;
  font-size: clamp(17px, 1.3vw, 21px);
  font-weight: 700;
  letter-spacing: 0.08em;
  cursor: pointer;
  box-shadow: 0 14px 30px rgba(244, 81, 30, 0.32);
  transition:
    transform 0.28s cubic-bezier(0.34, 1.56, 0.64, 1),
    filter 0.18s ease,
    box-shadow 0.18s ease;
}

.notice-screen__action:hover:not(:disabled) {
  filter: brightness(1.06);
  box-shadow: 0 18px 38px rgba(244, 81, 30, 0.38);
}

.notice-screen__action:active:not(:disabled) {
  transform: scale(0.96);
}

.notice-screen__action:disabled {
  cursor: progress;
  filter: grayscale(0.2);
  opacity: 0.85;
}

.notice-screen__action:focus-visible {
  outline: 3px solid color-mix(in oklch, var(--n-accent-solid), transparent 45%);
  outline-offset: 3px;
}

.notice-screen__action svg {
  width: 1.25em;
  height: 1.25em;
}

.notice-screen__spinner {
  width: 1.1em;
  height: 1.1em;
  border: 2px solid rgba(255, 255, 255, 0.42);
  border-top-color: #fff;
  border-radius: 50%;
  animation: notice-spin 0.8s linear infinite;
}

@keyframes notice-spin {
  to { transform: rotate(360deg); }
}

.notice-screen__hint {
  font-size: clamp(12px, 1vw, 15px);
  color: var(--n-text-3);
}

@media (max-width: 600px) {
  .read-dialog :deep(.v-card-text) { padding: 16px !important; }
  .read-title { font-size: var(--fs-2xl); }
  .read-body { font-size: var(--fs-base); }
}
</style>
