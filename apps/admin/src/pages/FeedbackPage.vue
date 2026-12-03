<template>
  <div>
    <v-card class="pa-4" variant="flat">
      <div class="list-toolbar">
        <div class="text-subtitle-1 font-weight-bold">
          帮助与反馈
          <v-chip v-if="pending > 0" class="ml-2" color="warning" size="small" variant="tonal">
            {{ pending }} 条待处理
          </v-chip>
        </div>
        <v-spacer />
        <v-btn icon="mdi-refresh" variant="text" @click="load" />
      </div>

      <div class="feedback-toolbar">
        <v-select
          v-model="statusFilter"
          density="compact"
          hide-details
          :items="STATUS_OPTIONS"
          label="状态"
          style="max-width: 150px"
          variant="outlined"
          @update:model-value="load(1)"
        />
        <v-select
          v-model="categoryFilter"
          density="compact"
          hide-details
          :items="CATEGORY_OPTIONS"
          label="类型"
          style="max-width: 150px"
          variant="outlined"
          @update:model-value="load(1)"
        />
        <v-text-field
          v-model="keyword"
          clearable
          density="compact"
          hide-details
          label="搜索内容/联系/设备/班级"
          prepend-inner-icon="mdi-magnify"
          style="max-width: 320px"
          variant="outlined"
          @keyup.enter="load(1)"
          @click:clear="load(1)"
        />
      </div>

      <v-data-table
        :headers="headers"
        :items="items"
        :items-per-page="pageSize"
        :loading="loading"
        item-value="id"
        @click:row="openDetail"
      >
        <template #loading>
          <SfTableSkeleton :cols="headers.length" :rows="8" />
        </template>
        <template #item.createdAt="{ item }">{{ formatTime(item.createdAt) }}</template>
        <template #item.status="{ item }">
          <v-chip :color="statusColor(item.status)" size="small" variant="tonal">
            {{ FEEDBACK_STATUS_LABELS[item.status] }}
          </v-chip>
        </template>
        <template #item.category="{ item }">
          <span class="text-caption">{{ FEEDBACK_CATEGORY_LABELS[item.category] }}</span>
        </template>
        <template #item.content="{ item }">
          <div class="content-cell">{{ item.content }}</div>
          <div v-if="item.page || item.appVersion" class="cell-sub">
            {{ item.page || '—' }} · v{{ item.appVersion || '?' }}
          </div>
        </template>
        <template #item.authorName="{ item }">
          <div>{{ item.authorName || '—' }}</div>
          <div v-if="item.className" class="cell-sub">{{ item.className }}</div>
        </template>
        <template #item.hasLogs="{ item }">
          <v-chip v-if="item.hasLogs" color="info" size="x-small" variant="tonal">含日志</v-chip>
          <span v-else class="text-caption text-medium-emphasis">—</span>
        </template>
        <template #no-data>
          <div class="py-8 text-medium-emphasis">没有符合条件的反馈</div>
        </template>
      </v-data-table>

      <div class="d-flex align-center ga-2 mt-3">
        <span class="text-caption text-medium-emphasis">共 {{ total }} 条</span>
        <v-spacer />
        <v-btn :disabled="page <= 1" size="small" variant="text" @click="load(page - 1)">上一页</v-btn>
        <span class="text-caption">第 {{ page }} 页</span>
        <v-btn :disabled="page * pageSize >= total" size="small" variant="text" @click="load(page + 1)">下一页</v-btn>
      </div>
    </v-card>

    <!-- 详情 + 回复 -->
    <v-dialog v-model="dialog" max-width="680" scrollable>
      <v-card v-if="current">
        <v-card-title class="d-flex align-center ga-2">
          反馈详情
          <v-chip :color="statusColor(current.status)" size="small" variant="tonal">
            {{ FEEDBACK_STATUS_LABELS[current.status] }}
          </v-chip>
        </v-card-title>
        <v-card-text>
          <div class="detail-meta">
            <span>{{ FEEDBACK_CATEGORY_LABELS[current.category] }}</span>
            <span>{{ formatTime(current.createdAt) }}</span>
            <span>页面 {{ current.page || '—' }}</span>
            <span>版本 v{{ current.appVersion || '?' }}</span>
          </div>
          <div class="detail-meta">
            <span>提交者 {{ current.authorName || '—' }}</span>
            <span>班级 {{ current.className || '—' }}</span>
            <span v-if="current.contact">联系方式 {{ current.contact }}</span>
          </div>
          <p class="detail-content">{{ current.content }}</p>
          <div v-if="current.hasLogs" class="detail-logs">
            <div class="d-flex align-center ga-2">
              <v-icon icon="mdi-text-box-search-outline" size="16" />
              <span class="text-subtitle-2">诊断日志</span>
              <v-spacer />
              <v-btn :loading="loadingLogs" size="x-small" variant="text" @click="toggleLogs">
                {{ logsOpen ? '收起' : '查看' }}
              </v-btn>
              <v-btn :disabled="!logsText" size="x-small" variant="text" @click="copyLogs">复制</v-btn>
            </div>
            <pre v-if="logsOpen && logsText" class="logs-pre">{{ logsText }}</pre>
            <div v-else-if="logsOpen && loadingLogs" class="text-caption text-medium-emphasis">正在读取…</div>
          </div>
          <v-divider class="my-4" />
          <div class="text-subtitle-2 mb-2">回复</div>
          <div v-if="current.reply" class="detail-reply">
            <p class="mb-1">{{ current.reply }}</p>
            <span class="cell-sub">
              {{ current.repliedByName || '管理员' }} · {{ current.repliedAt ? formatTime(current.repliedAt) : '' }}
            </span>
          </div>
          <v-textarea
            v-model="reply"
            auto-grow
            class="mt-2"
            counter="2000"
            label="回复内容（提交后前端「我的反馈」可见）"
            maxlength="2000"
            rows="3"
            variant="outlined"
          />
          <v-alert v-if="error" class="mt-2" density="compact" type="error" variant="tonal">{{ error }}</v-alert>
        </v-card-text>
        <v-card-actions>
          <v-select
            v-model="statusDraft"
            density="compact"
            hide-details
            :items="STATUS_OPTIONS"
            label="状态"
            style="max-width: 140px"
            variant="outlined"
          />
          <v-spacer />
          <v-btn :loading="saving" variant="text" @click="saveStatus">只改状态</v-btn>
          <v-btn
            color="primary"
            :disabled="reply.trim().length === 0"
            :loading="saving"
            variant="flat"
            @click="sendReply"
          >
            提交回复
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-snackbar v-model="snack.show" :color="snack.color" timeout="2400">{{ snack.text }}</v-snackbar>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import {
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_STATUS_LABELS,
  type FeedbackCategory,
  type FeedbackStatus,
} from '@starflame/shared'
import { getData, patchData, postData } from '@/lib/api'
import SfTableSkeleton from '@/components/skeleton/SfTableSkeleton.vue'

interface AdminFeedbackRow {
  id: string
  classId: string | null
  className: string | null
  source: string
  category: FeedbackCategory
  content: string
  contact: string | null
  page: string | null
  appVersion: string | null
  hasLogs?: boolean
  logs?: string | null
  authorName: string | null
  status: FeedbackStatus
  reply: string | null
  repliedByName: string | null
  repliedAt: string | null
  createdAt: string
  updatedAt: string
}

type ListResp = { items: AdminFeedbackRow[]; total: number; pending: number; page: number; pageSize: number }

const STATUS_OPTIONS = [
  { title: '全部状态', value: '' },
  ...(Object.keys(FEEDBACK_STATUS_LABELS) as FeedbackStatus[]).map((value) => ({
    value,
    title: FEEDBACK_STATUS_LABELS[value],
  })),
]
const CATEGORY_OPTIONS = [
  { title: '全部类型', value: '' },
  ...(Object.keys(FEEDBACK_CATEGORY_LABELS) as FeedbackCategory[]).map((value) => ({
    value,
    title: FEEDBACK_CATEGORY_LABELS[value],
  })),
]

const headers = [
  { title: '时间', key: 'createdAt', width: 140 },
  { title: '状态', key: 'status', width: 100 },
  { title: '类型', key: 'category', width: 100 },
  { title: '内容', key: 'content', sortable: false },
  { title: '日志', key: 'hasLogs', width: 84 },
  { title: '提交者', key: 'authorName', width: 140 },
]

const items = ref<AdminFeedbackRow[]>([])
const total = ref(0)
const pending = ref(0)
const page = ref(1)
const pageSize = 20
const loading = ref(false)

const statusFilter = ref<string>('')
const categoryFilter = ref<string>('')
const keyword = ref('')

const dialog = ref(false)
const current = ref<AdminFeedbackRow | null>(null)
const reply = ref('')
const statusDraft = ref<FeedbackStatus>('replied')
const saving = ref(false)
const error = ref('')
const logsOpen = ref(false)
const logsText = ref('')
const loadingLogs = ref(false)
const snack = reactive<{ show: boolean; text: string; color: string }>({ show: false, text: '', color: 'success' })

const visibleStatus = computed(() => statusFilter.value)

function statusColor(status: FeedbackStatus): string {
  if (status === 'replied') return 'success'
  if (status === 'processing') return 'info'
  if (status === 'closed') return 'default'
  return 'warning'
}

function formatTime(value: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function toast(text: string, color = 'success'): void {
  snack.text = text
  snack.color = color
  snack.show = true
}

async function load(nextPage = page.value): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const data = await getData<ListResp>('/admin/feedback', {
      page: nextPage,
      pageSize,
      status: visibleStatus.value || undefined,
      category: categoryFilter.value || undefined,
      keyword: keyword.value.trim() || undefined,
    })
    items.value = data.items
    total.value = data.total
    pending.value = data.pending
    page.value = data.page
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
    toast(error.value, 'error')
  } finally {
    loading.value = false
  }
}

function openDetail(_event: unknown, context: { item: AdminFeedbackRow }): void {
  const row = context.item
  current.value = row
  reply.value = ''
  statusDraft.value = row.status === 'open' ? 'replied' : row.status
  error.value = ''
  logsOpen.value = false
  logsText.value = ''
  dialog.value = true
}

/** 日志正文只走详情接口，列表里不带，避免一页 20 条把响应撑大 */
async function toggleLogs(): Promise<void> {
  if (!current.value) return
  logsOpen.value = !logsOpen.value
  if (!logsOpen.value || logsText.value) return
  loadingLogs.value = true
  try {
    const data = await getData<AdminFeedbackRow>(`/admin/feedback/${current.value.id}`)
    logsText.value = data.logs ?? '（这条反馈没有附带日志）'
  } catch (e) {
    logsText.value = `读取日志失败：${e instanceof Error ? e.message : '请稍后重试'}`
  } finally {
    loadingLogs.value = false
  }
}

async function copyLogs(): Promise<void> {
  if (!logsText.value) return
  try {
    await navigator.clipboard.writeText(logsText.value)
    toast('日志已复制')
  } catch {
    toast('复制失败，请手动选中文本复制', 'error')
  }
}

async function sendReply(): Promise<void> {
  if (!current.value || reply.value.trim().length === 0) return
  saving.value = true
  error.value = ''
  try {
    const result = await postData<{ id: string; status: FeedbackStatus }>(`/admin/feedback/${current.value.id}/reply`, {
      reply: reply.value.trim(),
      status: statusDraft.value,
    })
    current.value = { ...current.value, reply: reply.value.trim(), status: result.status, repliedAt: new Date().toISOString() }
    reply.value = ''
    dialog.value = false
    toast('回复已提交')
    void load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '提交失败'
  } finally {
    saving.value = false
  }
}

async function saveStatus(): Promise<void> {
  if (!current.value) return
  saving.value = true
  error.value = ''
  try {
    await patchData(`/admin/feedback/${current.value.id}`, { status: statusDraft.value })
    dialog.value = false
    toast('状态已更新')
    void load()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '更新失败'
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  void load(1)
})
</script>

<style scoped>
.feedback-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 12px;
}

.content-cell {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  max-width: 520px;
  line-height: 1.5;
}

.cell-sub {
  font-size: 0.72rem;
  color: rgba(var(--v-theme-on-surface), 0.55);
}

.detail-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 6px;
  font-size: 0.78rem;
  color: rgba(var(--v-theme-on-surface), 0.6);
}

.detail-content {
  margin: 10px 0 0;
  padding: 12px;
  border-radius: 10px;
  background: rgba(var(--v-theme-on-surface), 0.04);
  line-height: 1.75;
  white-space: pre-wrap;
  word-break: break-word;
}

.detail-reply {
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(var(--v-theme-primary), 0.08);
  white-space: pre-wrap;
  word-break: break-word;
}

.detail-logs {
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.12);
}

/* 诊断日志用等宽字体、固定高度内部滚动，几十 KB 也不会把弹窗撑长 */
.logs-pre {
  margin: 8px 0 0;
  padding: 10px;
  max-height: 300px;
  overflow: auto;
  border-radius: 8px;
  background: rgba(var(--v-theme-on-surface), 0.05);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.72rem;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
