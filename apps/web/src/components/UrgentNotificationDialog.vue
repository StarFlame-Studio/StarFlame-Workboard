<template>
  <v-dialog v-model="visible" max-width="900" scrollable>
    <v-card class="rounded-xl">
      <v-card-title class="d-flex align-center">
        <v-icon class="mr-2" color="primary">mdi-chat</v-icon>
        {{ editingId ? '编辑通知' : '发送通知' }}
        <v-spacer />
        <v-btn icon="mdi-close" variant="text" @click="close" />
      </v-card-title>
      <v-card-subtitle>
        开启「弹窗提醒」后一体机大屏会立即弹窗，需点击「我已阅读」才会关闭；「整屏展示」会覆盖一体机整块大屏，与「弹窗提醒」只能二选一；勾选「置顶」的通知会固定在首页通知区显示。三者至少要开启一项
      </v-card-subtitle>
      <v-divider />
      <v-card-text class="pa-4">
        <v-text-field v-model="form.title" class="mb-2" counter="64" label="标题（可留空）" maxlength="64" placeholder="例如：明天体检" />
        <v-textarea v-model="form.content" auto-grow data-tutorial-anchor="notice-content" label="内容" maxlength="2000" placeholder="早上 7:30 到校，空腹" rows="3" />

        <div v-if="form.pinned" class="mt-2">
          <div class="text-caption text-medium-emphasis mb-1">有效时间</div>
          <div class="d-flex flex-wrap ga-2">
            <v-chip
              v-for="option in durationOptions"
              :key="option.value"
              :color="duration === option.value ? 'primary' : undefined"
              :variant="duration === option.value ? 'flat' : 'outlined'"
              size="small"
              @click="duration = option.value"
            >
              {{ option.title }}
            </v-chip>
          </div>
          <v-text-field
            v-if="duration === 'custom'"
            v-model="customExpire"
            class="mt-2"
            density="compact"
            label="自定义到期时间"
            type="datetime-local"
            variant="outlined"
          />
          <div class="text-caption text-medium-emphasis mt-1">{{ expirePreview }}</div>
        </div>
        <div v-else class="mt-2 text-caption text-medium-emphasis">
          未置顶通知只会在发布时弹窗提醒，不会显示在首页通知区，因此无需设置有效期。
        </div>

        <div class="d-flex align-center flex-wrap mt-1">
          <v-switch v-model="form.urgent" color="error" hide-details inset label="紧急（红色强调）" />
          <v-switch
            :model-value="form.popup"
            class="ml-4"
            color="primary"
            hide-details
            inset
            label="弹窗提醒（大屏立即弹出）"
            @update:model-value="setPopup"
          />
          <v-switch
            :model-value="form.fullscreen"
            class="ml-4"
            color="deep-purple"
            hide-details
            inset
            label="整屏展示（覆盖一体机整块大屏）"
            @update:model-value="setFullscreen"
          />
          <v-switch v-model="form.speak" class="ml-4" color="teal" hide-details inset label="朗读（一体机自动语音播报）" />
          <v-switch v-model="form.pinned" class="ml-4" color="primary" hide-details inset label="置顶（首页常驻显示）" />
        </div>
        <div v-if="!form.popup && !form.fullscreen && !form.pinned" class="text-caption text-error">弹窗提醒、整屏展示和置顶通知至少要开启一项，否则大屏看不到这条通知</div>

        <div class="d-flex flex-wrap align-center ga-3 mt-3">
          <v-text-field
            v-model="form.publishAt"
            clearable
            density="compact"
            hide-details
            label="定时发送（留空则立即发送）"
            style="max-width: 320px"
            type="datetime-local"
            variant="outlined"
          />
          <v-chip v-if="scheduleHint" :color="scheduleHint.color" size="small" variant="tonal">{{ scheduleHint.text }}</v-chip>
        </div>

        <v-alert v-if="error" class="mt-3" density="compact" type="error" variant="tonal">{{ error }}</v-alert>
        <v-alert v-if="successMsg" class="mt-3" density="compact" type="success" variant="tonal">{{ successMsg }}</v-alert>

        <v-divider class="my-4" />

        <div class="d-flex align-center mb-2">
          <div class="text-subtitle-2">已发布通知（{{ notices.length }}）</div>
          <v-spacer />
          <v-btn size="small" variant="text" prepend-icon="mdi-refresh" :loading="loadingList" @click="loadNotices">刷新</v-btn>
          <v-btn v-if="editingId" class="ml-2" size="small" variant="text" @click="resetForm">新建一条</v-btn>
        </div>

        <v-alert v-if="!loadingList && notices.length === 0" density="compact" type="info" variant="tonal">
          还没有已发布的通知
        </v-alert>

        <v-expansion-panels v-else flat tile>
          <v-expansion-panel v-for="item in notices" :key="item.id">
            <v-expansion-panel-title>
              <v-icon class="mr-2" :color="item.level === 'urgent' ? 'error' : 'primary'" size="small">
                {{ item.level === 'urgent' ? 'mdi-alert' : 'mdi-bullhorn-outline' }}
              </v-icon>
              <span class="text-truncate font-weight-medium">{{ item.title || '通知' }}</span>
              <v-chip v-if="!item.readAt" class="ml-2" color="error" size="x-small" variant="tonal">本机未读</v-chip>
              <v-chip v-if="!item.popup" class="ml-1" size="x-small" variant="text">不弹窗</v-chip>
              <v-chip v-if="item.fullscreen" class="ml-1" color="deep-purple" size="x-small" variant="tonal">整屏</v-chip>
              <v-chip v-if="item.speak" class="ml-1" color="teal" size="x-small" variant="tonal">朗读</v-chip>
              <v-chip v-if="item.status === 'scheduled'" class="ml-1" color="amber" size="x-small" variant="tonal">
                定时 {{ formatTime(item.publishAt) }}
              </v-chip>
              <v-chip v-if="!item.pinned" class="ml-1" size="x-small" variant="text">不置顶</v-chip>
              <v-spacer />
              <v-chip class="mr-1" size="x-small" variant="tonal">已读 {{ item.readCount ?? 0 }} / {{ deviceTotal }}</v-chip>
              <span class="text-caption text-medium-emphasis d-none d-sm-inline">{{ formatTime(item.publishAt) }}</span>
            </v-expansion-panel-title>
            <v-expansion-panel-text>
              <div class="text-body-2 mb-2" style="white-space: pre-wrap">{{ item.content || '（无正文）' }}</div>
              <div class="text-caption text-medium-emphasis mb-2">
                {{ item.level === 'urgent' ? '加急' : '普通' }} · {{ item.popup === false ? '不弹窗' : '弹窗提醒' }} · {{ item.fullscreen ? '整屏展示' : '窗口展示' }} · 发布 {{ formatTime(item.publishAt) }} · {{ expireText(item.expireAt) }}
              </div>
              <div class="read-grid mb-2">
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
              <div class="d-flex justify-end ga-2">
                <v-btn size="small" variant="text" prepend-icon="mdi-pencil-outline" @click.stop="startEdit(item)">编辑</v-btn>
                <v-btn color="error" size="small" variant="text" prepend-icon="mdi-delete-outline" @click.stop="removeNotice(item)">删除</v-btn>
              </div>
            </v-expansion-panel-text>
          </v-expansion-panel>
        </v-expansion-panels>
      </v-card-text>
      <v-divider />
      <v-card-actions class="pa-4">
        <v-btn variant="text" @click="close">取消</v-btn>
        <v-spacer />
        <v-btn v-if="!readOnly" :disabled="(!form.title.trim() && !form.content.trim()) || (!form.popup && !form.fullscreen && !form.pinned)" :loading="sending" color="primary" data-tutorial-anchor="notice-send" variant="elevated" @click="submit">
          {{ editingId ? '保存修改' : '发送' }}
        </v-btn>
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

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean]; sent: []; 'content-filled': [] }>()

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})

const form = reactive({ title: '', content: '', urgent: false, pinned: false, popup: true, fullscreen: false, speak: false, publishAt: '' })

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
function setPopup(value: boolean | null): void {
  form.popup = value === true
  if (form.popup) form.fullscreen = false
}

function setFullscreen(value: boolean | null): void {
  form.fullscreen = value === true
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

const expirePreview = computed(() => {
  if (duration.value === 'forever') return '到期时间：长期有效（不会自动消失）'
  if (duration.value === 'custom') {
    if (!customExpire.value) return '到期时间：请选择时间'
    return '到期时间：' + formatTime(new Date(customExpire.value).toISOString())
  }
  const minutes = Number(duration.value)
  const target = new Date(Date.now() + minutes * 60000)
  return '到期时间：' + formatTime(target.toISOString()) + '（' + (minutes < 60 ? minutes + ' 分钟后' : minutes < 1440 ? minutes / 60 + ' 小时后' : minutes / 1440 + ' 天后') + '）'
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
  duration.value = '30'
  customExpire.value = ''
  error.value = ''
  contentFilledEmitted = false
}

function startEdit(item: NoticeRow): void {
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
  if (!form.popup && !form.fullscreen && !form.pinned) {
    error.value = '弹窗提醒、整屏展示和置顶通知至少要开启其中一个'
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
      publishAt: publishAtISO(),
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
        : '通知已发送'
    resetForm()
    await loadNotices()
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
      void loadNotices()
    }
  },
)
</script>

<style scoped>
.read-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.notice-list-title {
  font-size: var(--fs-sm);
}

@media (max-width: 600px) {
  .read-grid {
    gap: 4px;
  }
}
</style>
