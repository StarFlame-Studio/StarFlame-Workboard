<template>
  <div class="notice-reply">
    <div class="notice-reply__head">
      <v-icon color="primary" size="16">mdi-reply-outline</v-icon>
      <span class="notice-reply__title">回复老师</span>
      <v-chip v-if="list.length" class="ml-1" size="x-small" variant="tonal">{{ list.length }} 条回复</v-chip>
    </div>

    <div v-if="list.length" class="notice-reply__list">
      <div v-for="item in list" :key="item.id" class="notice-reply__item">
        <div class="notice-reply__meta">
          <strong>{{ item.authorName || '匿名' }}</strong>
          <span>{{ formatReplyTime(item.createdAt) }}</span>
        </div>
        <div class="notice-reply__text">{{ item.content }}</div>
      </div>
    </div>

    <v-textarea
      v-model="draft"
      auto-grow
      class="notice-reply__input"
      counter="200"
      density="compact"
      hide-details
      maxlength="200"
      placeholder="输入想对老师说的话…"
      rows="2"
      variant="outlined"
      @keydown.ctrl.enter.prevent="submit"
      @keydown.meta.enter.prevent="submit"
    />
    <div class="notice-reply__row">
      <v-text-field
        v-model="name"
        class="notice-reply__name"
        density="compact"
        hide-details
        maxlength="20"
        placeholder="署名（选填）"
        variant="outlined"
      />
      <span v-if="error" class="notice-reply__error">{{ error }}</span>
      <v-spacer />
      <v-btn
        color="primary"
        :disabled="!canSend"
        :loading="sending"
        prepend-icon="mdi-send"
        variant="elevated"
        @click="submit"
      >
        发送回复
      </v-btn>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { NoticeReplyItem } from '@starflame/shared'
import { formatReplyTime, sendNoticeReply } from '@/lib/noticeReply'

const props = defineProps<{ noticeId: string; replies?: NoticeReplyItem[] }>()
const emit = defineEmits<{ replied: [item: NoticeReplyItem, replyCount: number] }>()

const draft = ref('')
const name = ref('')
const sending = ref(false)
const error = ref('')
const extra = ref<NoticeReplyItem[]>([])

const list = computed(() => [...(props.replies ?? []), ...extra.value])
const canSend = computed(() => draft.value.trim().length > 0 && !sending.value)

async function submit(): Promise<void> {
  if (!canSend.value) return
  sending.value = true
  error.value = ''
  try {
    const result = await sendNoticeReply(props.noticeId, {
      content: draft.value.trim(),
      authorName: name.value.trim() || undefined,
    })
    extra.value = [...extra.value, result.reply]
    draft.value = ''
    emit('replied', result.reply, result.replyCount)
  } catch (err) {
    error.value = err instanceof Error ? err.message : '发送失败，请稍后重试'
  } finally {
    sending.value = false
  }
}
</script>

<style scoped>
.notice-reply {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px dashed var(--border-soft, rgba(128, 128, 128, 0.28));
}

.notice-reply__head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
}

.notice-reply__title {
  font-size: var(--fs-md);
  font-weight: 700;
  color: var(--text-1, inherit);
}

.notice-reply__list {
  margin-bottom: 10px;
  max-height: 168px;
  overflow: auto;
}

.notice-reply__item {
  padding: 8px 10px;
  margin-bottom: 6px;
  border-radius: 10px;
  background: rgba(128, 128, 128, 0.08);
}

.notice-reply__meta {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: var(--fs-xs);
  color: var(--text-3, rgba(128, 128, 128, 0.9));
  margin-bottom: 2px;
}

.notice-reply__text {
  font-size: var(--fs-md);
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}

.notice-reply__row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
}

.notice-reply__name {
  max-width: 150px;
}

.notice-reply__error {
  font-size: var(--fs-xs);
  color: rgb(var(--v-theme-error));
}
</style>
