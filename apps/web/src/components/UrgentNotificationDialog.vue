<template>
  <v-dialog v-model="visible" max-width="760" scrollable>
    <v-card class="rounded-xl notice-dialog">
      <v-card-title class="d-flex align-center px-4 py-2">
        <v-icon class="mr-2" color="primary">{{ editingId ? 'mdi-pencil-outline' : 'mdi-bullhorn-outline' }}</v-icon>
        <span class="text-subtitle-1 font-weight-bold">{{ editingId ? '编辑通知' : '发送通知' }}</span>
        <v-spacer />
        <v-btn density="comfortable" icon="mdi-close" size="small" variant="text" @click="close" />
      </v-card-title>

      <v-tabs v-model="tab" class="px-4" color="primary" density="compact">
        <v-tab class="text-none" value="compose">
          <v-icon class="mr-1" size="18">{{ editingId ? 'mdi-pencil-outline' : 'mdi-plus-circle-outline' }}</v-icon>
          {{ editingId ? '编辑中' : '新建' }}
        </v-tab>
        <v-tab class="text-none" value="sent">
          <v-icon class="mr-1" size="18">mdi-format-list-bulleted</v-icon>
          已发送
          <v-chip class="ml-2" size="x-small" variant="tonal">{{ notices.length }}</v-chip>
        </v-tab>
      </v-tabs>
      <v-divider />

      <v-card-text class="pa-4">
        <v-alert v-if="error" class="mb-3" density="compact" type="error" variant="tonal">{{ error }}</v-alert>
        <v-alert v-if="successMsg" class="mb-3" density="compact" type="success" variant="tonal">{{ successMsg }}</v-alert>

        <!-- ============ 新建 / 编辑 ============ -->
        <template v-if="tab === 'compose'">
          <v-text-field
            v-model="form.title"
            counter="64"
            density="compact"
            hide-details
            label="标题（可留空）"
            maxlength="64"
            placeholder="例如：明天体检"
          />
          <v-textarea
            v-model="form.content"
            auto-grow
            class="mt-2"
            data-tutorial-anchor="notice-content"
            label="内容"
            maxlength="2000"
            max-rows="5"
            placeholder="早上 7:30 到校，空腹"
            rows="1"
          />

          <div class="section-label mt-2">展示方式</div>
          <div class="mode-grid">
            <button
              class="mode-tile"
              :class="{ active: form.popup }"
              type="button"
              @click="togglePopup()"
            >
              <v-icon size="22">mdi-message-alert-outline</v-icon>
              <span class="mode-name">弹窗提醒</span>
              <span class="mode-desc">大屏立即弹出，需点「我已阅读」</span>
            </button>
            <button
              class="mode-tile"
              :class="{ active: form.fullscreen }"
              type="button"
              @click="toggleFullscreen()"
            >
              <v-icon size="22">mdi-fullscreen</v-icon>
              <span class="mode-name">整屏展示</span>
              <span class="mode-desc">铺满一体机整块大屏</span>
            </button>
            <button
              class="mode-tile"
              :class="{ active: form.pinned }"
              type="button"
              @click="form.pinned = !form.pinned"
            >
              <v-icon size="22">mdi-pin-outline</v-icon>
              <span class="mode-name">首页置顶</span>
              <span class="mode-desc">常驻首页通知区</span>
            </button>
          </div>
          <div v-if="!anyMode" class="text-caption text-error mt-1">至少选择一种展示方式，否则大屏看不到这条通知</div>

          <div class="d-flex flex-wrap align-center ga-2 mt-2">
            <v-chip
              :color="form.urgent ? 'error' : 'default'"
              :variant="form.urgent ? 'flat' : 'outlined'"
              prepend-icon="mdi-alert-outline"
              @click="form.urgent = !form.urgent"
            >
              紧急
            </v-chip>
            <v-chip
              :color="form.speak ? 'teal' : 'default'"
              :variant="form.speak ? 'flat' : 'outlined'"
              prepend-icon="mdi-volume-high"
              @click="form.speak = !form.speak"
            >
              语音朗读
            </v-chip>
            <v-chip
              :color="timed ? 'primary' : 'default'"
              :variant="timed ? 'flat' : 'outlined'"
              prepend-icon="mdi-clock-outline"
              @click="timed = !timed"
            >
              定时发送
            </v-chip>
            <v-chip v-if="scheduleHint && timed" :color="scheduleHint.color" size="small" variant="tonal">
              {{ scheduleHint.text }}
            </v-chip>
          </div>

          <v-text-field
            v-if="timed"
            v-model="form.publishAt"
            class="mt-3"
            clearable
            density="compact"
            hide-details
            label="发送时间（留空则立即发送）"
            style="max-width: 300px"
            type="datetime-local"
            variant="outlined"
          />

          <div v-if="form.pinned" class="d-flex flex-wrap align-center ga-3 mt-3">
            <v-select
              v-model="duration"
              :items="durationOptions"
              density="compact"
              hide-details
              item-title="title"
              item-value="value"
              label="有效期"
              style="max-width: 200px"
              variant="outlined"
            />
            <v-text-field
              v-if="duration === 'custom'"
              v-model="customExpire"
              density="compact"
              hide-details
              label="自定义到期时间"
              style="max-width: 260px"
              type="datetime-local"
              variant="outlined"
            />
            <span class="text-caption text-medium-emphasis">{{ expirePreview }}</span>
          </div>
        </template>

        <!-- ============ 已发送 ============ -->
        <template v-else>
          <div v-if="!loadingList && notices.length === 0" class="pa-6 text-center text-medium-emphasis">
            <v-icon class="mb-2" size="40">mdi-bell-outline</v-icon>
            <div>还没有已发布的通知</div>
          </div>
          <div v-for="item in notices" :key="item.id" class="notice-row">
            <div class="d-flex align-center ga-2">
              <v-icon :color="item.level === 'urgent' ? 'error' : 'primary'" size="20">
                {{ item.level === 'urgent' ? 'mdi-alert-outline' : 'mdi-bullhorn-outline' }}
              </v-icon>
              <span class="text-truncate font-weight-medium flex-grow-1">{{ item.title || '通知' }}</span>
              <v-chip v-if="item.status === 'scheduled'" color="amber" size="x-small" variant="tonal">
                定时 {{ formatTime(item.publishAt) }}
              </v-chip>
              <v-chip v-if="item.pinned" color="primary" size="x-small" variant="tonal">置顶</v-chip>
              <v-btn v-if="!readOnly" class="row-icon" size="small" variant="text" icon="mdi-pencil-outline" title="编辑" @click="startEdit(item)" />
              <v-btn v-if="!readOnly" class="row-icon" color="error" size="small" variant="text" icon="mdi-delete-outline" title="删除" @click="removeNotice(item)" />
            </div>
            <div class="notice-content text-body-2">{{ item.content || '（无正文）' }}</div>
            <div class="d-flex flex-wrap align-center ga-2 text-caption text-medium-emphasis">
              <span>{{ item.level === 'urgent' ? '加急' : '普通' }}</span>
              <span>·</span>
              <span>{{ item.fullscreen ? '整屏' : item.popup ? '弹窗' : '仅列表' }}</span>
              <span>·</span>
              <span>已读 {{ item.readCount ?? 0 }}/{{ deviceTotal }}</span>
              <span>·</span>
              <span>{{ formatTime(item.publishAt) }}</span>
              <span>·</span>
              <span>{{ expireText(item.expireAt) }}</span>
              <v-btn class="ml-auto" size="x-small" variant="text" @click="toggleRead(item.id)">
                {{ expandedId === item.id ? '收起已读' : '查看已读' }}
              </v-btn>
            </div>
            <div v-if="expandedId === item.id" class="read-grid mt-2">
              <v-chip
                v-for="device in deviceList"
                :key="device.id"
                :color="readAtOf(item, device.id) ? 'success' : undefined"
                :variant="readAtOf(item, device.id) ? 'flat' : 'outlined'"
                size="x-small"
              >
                <v-icon :icon="readAtOf(item, device.id) ? 'mdi-check-circle' : 'mdi-clock-outline'" start size="14" />
                {{ device.name }} · {{ readAtOf(item, device.id) ? formatTime(readAtOf(item, device.id)) : '未读' }}
              </v-chip>
            </div>
          </div>
        </template>
      </v-card-text>

      <v-divider />
      <v-card-actions class="pa-3">
        <template v-if="tab === 'compose'">
          <v-btn variant="text" @click="cancelCompose">{{ editingId ? '取消编辑' : '取消' }}</v-btn>
          <v-spacer />
          <v-btn
            :disabled="invalidForm"
            :loading="sending"
            color="primary"
            data-tutorial-anchor="notice-send"
            variant="elevated"
            @click="submit"
          >
            {{ editingId ? '保存修改' : '发送通知' }}
          </v-btn>
        </template>
        <template v-else>
          <v-btn prepend-icon="mdi-refresh" size="small" variant="text" :loading="loadingList" @click="loadNotices">刷新</v-btn>
          <v-spacer />
          <v-btn color="primary" variant="tonal" @click="close">关闭</v-btn>
        </template>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { deleteData, getData, patchData, postData } from '@/lib/api'
import { useSessionStore } from '@/stores/session'

interface NoticeReadRow {
  deviceId: string
  readAt: string
}

interface NoticeRow {
  id: string
  title: string
  content: string
  level: 'info' | 'urgent'
  pinned: boolean
  popup: boolean
  fullscreen?: boolean
  speak?: boolean
  publishAt: string
  status?: 'scheduled' | 'sent'
  expireAt: string | null
  readAt?: string | null
  readCount?: number
  reads?: NoticeReadRow[]
}

interface DeviceRow {
  id: string
  name: string
}

const session = useSessionStore()
/** 只读授权码设备不允许发送通知 */
const readOnly = computed(() => session.readOnly)

const props = defineProps<{ modelValue: boolean; editNoticeId?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean]; sent: []; 'content-filled': [] }>()

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})

const tab = ref<'compose' | 'sent'>('compose')
const form = reactive({ title: '', content: '', urgent: false, pinned: false, popup: true, fullscreen: false, speak: false, publishAt: '' })
const timed = ref(false)
const expandedId = ref('')

const anyMode = computed(() => form.popup || form.fullscreen || form.pinned)
const invalidForm = computed(
  () => readOnly.value || sending.value || (!form.title.trim() && !form.content.trim()) || !anyMode.value,
)

/** 定时发送提示：留空=立即发送；填了未来时间=排队；填了过去时间=提示将立即发送 */
const scheduleHint = computed<{ text: string; color: string } | null>(() => {
  if (!form.publishAt) return null
  const at = new Date(form.publishAt)
  if (Number.isNaN(at.getTime())) return { text: '时间格式无法识别', color: 'error' }
  const diff = at.getTime() - Date.now()
  if (diff <= 0) return { text: '该时间已过，将立即发送', color: 'warning' }
  const minutes = Math.round(diff / 60000)
  const text =
    minutes < 60
      ? `${minutes} 分钟后自动发送`
      : minutes < 60 * 24
        ? `${Math.round(minutes / 60)} 小时后自动发送`
        : `${Math.round(minutes / (60 * 24))} 天后自动发送`
  return { text, color: 'primary' }
})

/** datetime-local 输入框用本地时间字符串，转 ISO 交给服务端 */
function publishAtISO(): string | null {
  if (!form.publishAt) return null
  const at = new Date(form.publishAt)
  return Number.isNaN(at.getTime()) ? null : at.toISOString()
}

/** 弹窗提醒与整屏展示互斥：开启一个自动关闭另一个 */
function togglePopup(): void {
  form.popup = !form.popup
  if (form.popup) form.fullscreen = false
}

function toggleFullscreen(): void {
  form.fullscreen = !form.fullscreen
  if (form.fullscreen) form.popup = false
}

// 进阶教程「发送通知」用：内容框第一次有文字时通知一次，教程据此推进
let contentFilledEmitted = false
watch(
  () => form.content,
  (value) => {
    if (contentFilledEmitted || !value.trim()) return
    contentFilledEmitted = true
    emit('content-filled')
  },
)
const sending = ref(false)
const error = ref('')
const successMsg = ref('')

const notices = ref<NoticeRow[]>([])
const deviceList = ref<DeviceRow[]>([])
const deviceTotal = ref(0)
const loadingList = ref(false)
const editingId = ref('')
const duration = ref('30')
const customExpire = ref('')
const pendingEditId = ref('')

const durationOptions = [
  { title: '30 分钟', value: '30' },
  { title: '12 小时', value: '720' },
  { title: '24 小时', value: '1440' },
  { title: '3 天', value: '4320' },
  { title: '7 天', value: '10080' },
  { title: '长期', value: 'forever' },
  { title: '自定义', value: 'custom' },
]

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function formatTime(value: string | null | undefined): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return String(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
}

function expireText(expireAt: string | null): string {
  if (!expireAt) return '长期有效'
  return '有效至 ' + formatTime(expireAt)
}

function readAtOf(item: NoticeRow, deviceId: string): string {
  const hit = item.reads?.find((row) => row.deviceId === deviceId)
  return hit ? hit.readAt : ''
}

function toggleRead(id: string): void {
  expandedId.value = expandedId.value === id ? '' : id
}

const expirePreview = computed(() => {
  if (duration.value === 'forever') return '到期时间：长期有效（不会自动消失）'
  if (duration.value === 'custom') {
    if (!customExpire.value) return '到期时间：请选择时间'
    return '到期时间：' + formatTime(new Date(customExpire.value).toISOString())
  }
  const minutes = Number(duration.value)
  const target = new Date(Date.now() + minutes * 60000)
  return (
    '到期时间：' +
    formatTime(target.toISOString()) +
    '（' +
    (minutes < 60 ? minutes + ' 分钟后' : minutes < 1440 ? minutes / 60 + ' 小时后' : minutes / 1440 + ' 天后') +
    '）'
  )
})

function resolveExpireAt(): string | null {
  if (duration.value === 'forever') return null
  if (duration.value === 'custom') {
    if (!customExpire.value) return null
    const date = new Date(customExpire.value)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }
  return new Date(Date.now() + Number(duration.value) * 60000).toISOString()
}

async function loadNotices(): Promise<void> {
  loadingList.value = true
  try {
    // includeScheduled=1：列表里也要能看到还没到点的定时通知，方便改期或撤回
    const result = await getData<{ items: NoticeRow[]; devices: DeviceRow[]; deviceCount: number }>(
      '/board/notices?includeScheduled=1',
    )
    notices.value = result.items ?? []
    deviceList.value = result.devices ?? []
    deviceTotal.value = result.deviceCount ?? deviceList.value.length
    if (pendingEditId.value) {
      const hit = notices.value.find((item) => item.id === pendingEditId.value)
      pendingEditId.value = ''
      if (hit) startEdit(hit)
    }
  } catch {
    // 离线时保持旧数据
  } finally {
    loadingList.value = false
  }
}

function resetForm(): void {
  editingId.value = ''
  form.title = ''
  form.content = ''
  form.urgent = false
  form.pinned = false
  form.popup = true
  form.fullscreen = false
  form.speak = false
  form.publishAt = ''
  timed.value = false
  duration.value = '30'
  customExpire.value = ''
  error.value = ''
  contentFilledEmitted = false
}

function startEdit(item: NoticeRow): void {
  tab.value = 'compose'
  editingId.value = item.id
  form.title = item.title
  form.content = item.content
  form.urgent = item.level === 'urgent'
  form.pinned = item.pinned
  form.popup = item.popup !== false
  form.fullscreen = item.fullscreen === true
  // 历史数据可能同时开着弹窗与整屏，编辑时按「整屏优先」归一
  if (form.fullscreen) form.popup = false
  form.speak = item.speak === true
  // 已定时的通知把时间回填到输入框（本地时间），方便改期
  form.publishAt =
    item.status === 'scheduled' && item.publishAt
      ? new Date(new Date(item.publishAt).getTime() - new Date(item.publishAt).getTimezoneOffset() * 60000)
          .toISOString()
          .slice(0, 16)
      : ''
  timed.value = !!form.publishAt
  successMsg.value = ''
  if (item.expireAt) {
    const date = new Date(item.expireAt)
    duration.value = 'custom'
    customExpire.value = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  } else {
    duration.value = 'forever'
    customExpire.value = ''
  }
  error.value = ''
}

function cancelCompose(): void {
  if (editingId.value) {
    resetForm()
    tab.value = 'sent'
  } else {
    close()
  }
}

async function removeNotice(item: NoticeRow): Promise<void> {
  const okToGo = window.confirm('删除通知「' + item.title + '」？删除后大屏将不再显示。')
  if (!okToGo) return
  try {
    await deleteData('/board/notices/' + item.id)
    if (editingId.value === item.id) resetForm()
    await loadNotices()
    emit('sent')
  } catch (e) {
    error.value = e instanceof Error ? e.message : '删除失败'
  }
}

async function submit(): Promise<void> {
  if (readOnly.value) {
    error.value = '当前设备为只读授权，无法发送通知'
    return
  }
  if (sending.value || (!form.title.trim() && !form.content.trim())) return
  if (!anyMode.value) {
    error.value = '至少选择一种展示方式'
    return
  }
  sending.value = true
  error.value = ''
  successMsg.value = ''
  try {
    const payload = {
      title: form.title.trim(),
      content: form.content.trim(),
      level: form.urgent ? 'urgent' : 'info',
      pinned: form.pinned,
      popup: form.popup,
      fullscreen: form.fullscreen,
      speak: form.speak,
      // 定时发送：null 表示立即发布
      publishAt: timed.value ? publishAtISO() : null,
      // 未置顶的通知只弹窗，不需要有效期
      expireAt: form.pinned ? resolveExpireAt() : null,
    }
    if (editingId.value) {
      await patchData('/board/notices/' + editingId.value, payload)
    } else {
      await postData('/board/notices', payload)
    }
    const scheduledAt = payload.publishAt ? new Date(payload.publishAt) : null
    successMsg.value =
      scheduledAt && !Number.isNaN(scheduledAt.getTime()) && scheduledAt.getTime() > Date.now()
        ? '已加入定时队列，到点会自动发送'
        : editingId.value
          ? '修改已保存'
          : '通知已发送'
    resetForm()
    await loadNotices()
    if (successMsg.value === '修改已保存') tab.value = 'sent'
    emit('sent')
  } catch (e) {
    error.value = e instanceof Error ? e.message : '发送失败'
  } finally {
    sending.value = false
  }
}

function close(): void {
  error.value = ''
  visible.value = false
}

watch(
  () => props.modelValue,
  (open: boolean) => {
    if (open) {
      resetForm()
      tab.value = 'compose'
      expandedId.value = ''
      successMsg.value = ''
      pendingEditId.value = props.editNoticeId || ''
      void loadNotices()
    }
  },
)
</script>

<style scoped>
.notice-dialog {
  display: flex;
  max-height: calc(100vh - 32px);
  flex-direction: column;
}

.notice-dialog :deep(.v-card-text) {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
}

.section-label {
  font-size: var(--fs-sm);
  font-weight: 700;
  color: var(--text-2);
}

.mode-grid {
  display: grid;
  gap: 8px;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.mode-tile {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 8px 10px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.16);
  border-radius: 12px;
  background: rgba(var(--v-theme-on-surface), 0.03);
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.mode-tile:hover {
  background: rgba(var(--v-theme-primary), 0.08);
}

.mode-tile.active {
  border-color: rgba(var(--v-theme-primary), 0.7);
  background: rgba(var(--v-theme-primary), 0.14);
}

.mode-name {
  font-size: var(--fs-sm);
  font-weight: 700;
}

.mode-desc {
  color: var(--text-3);
  font-size: var(--fs-xs);
  line-height: 1.25;
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 1;
}

.row-icon {
  color: rgba(var(--v-theme-on-surface), 0.62);
}

.notice-row {
  padding: 12px 4px;
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.1);
}

.notice-row:last-child {
  border-bottom: none;
}

.notice-content {
  display: -webkit-box;
  margin: 4px 0;
  overflow: hidden;
  color: var(--text-2);
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.read-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

@media (max-width: 600px) {
  .mode-grid {
    grid-template-columns: 1fr;
  }

  .read-grid {
    gap: 4px;
  }
}
</style>
