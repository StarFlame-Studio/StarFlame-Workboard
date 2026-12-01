<template>
  <div>
    <AdminPageHeader title="作息安排" description="按班级配置每周上放学时间与每天的课程节次，只对所选班级的设备生效；上课时段内可暂停桌面端静默更新。">
      <template #actions>
        <v-btn prepend-icon="mdi-refresh" :loading="loading" variant="tonal" @click="load">重新加载</v-btn>
        <v-btn color="primary" prepend-icon="mdi-content-save" variant="flat" :loading="saving" :disabled="!classIds.length" @click="saveAll">保存设置</v-btn>
      </template>
    </AdminPageHeader>

    <v-alert v-if="error" class="mb-4" closable density="compact" type="error" variant="tonal" @click:close="error = ''">{{ error }}</v-alert>
    <v-alert class="mb-4" density="compact" type="info" variant="tonal">
      作息安排按班级同步，保存后所选班级的设备会在数秒内自动刷新，其他班级不受影响。选中多个班级时，表单展示第一个班级的作息，保存会把当前内容套用到全部所选班级。关闭某一天（右侧开关）表示当天不上学。
    </v-alert>

    <v-card class="mb-4" variant="outlined">
      <v-card-text class="d-flex flex-wrap align-center ga-3">
        <v-select
          v-model="classIds"
          chips
          clamp-chips
          class="class-select"
          density="compact"
          hide-details
          item-title="title"
          item-value="value"
          :items="classOptions"
          label="选择班级（可多选）"
          multiple
          variant="outlined"
          @update:model-value="onClassesChange"
        />
        <v-chip v-if="classIds.length > 1" color="primary" size="small" variant="tonal">已选 {{ classIds.length }} 个班级</v-chip>
        <v-chip v-else-if="currentClassName" size="small" variant="tonal">{{ currentClassName }}</v-chip>
        <v-spacer />
        <v-btn size="small" variant="tonal" prepend-icon="mdi-refresh" :loading="loading" @click="load">重新加载</v-btn>
        <v-btn color="primary" size="small" variant="flat" prepend-icon="mdi-content-save" :loading="saving" :disabled="!classIds.length" @click="saveAll">保存设置</v-btn>
      </v-card-text>
    </v-card>

    <v-card v-if="loading" class="admin-panel pa-4" variant="flat">
      <div class="py-10 text-center text-medium-emphasis">加载中…</div>
    </v-card>

    <v-card v-else class="admin-panel pa-4" variant="flat">
      <div class="pause-row">
        <v-icon class="mr-2" icon="mdi-update" size="22" />
        <div class="pause-text">
          <div class="font-weight-medium">上课时段暂停静默更新</div>
          <div class="text-caption text-medium-emphasis">
            开启后，桌面端在上课时间内不下载、不安装新版本；下课后 5 分钟自动继续。默认开启（仅桌面端生效）。
          </div>
        </div>
        <v-switch :model-value="pauseDuringClass" color="primary" density="compact" hide-details inset @update:model-value="(v: unknown) => setPause(v === true)" />
      </div>

      <v-divider class="my-3" />

      <BellOffsetSection
        :applied-at="bellAuto.appliedAt"
        :auto-enabled="bellAuto.enabled"
        :auto-step="bellAuto.step"
        :offset="bellOffset"
        @update:offset="setBellOffset"
        @update:auto-enabled="setBellAutoEnabled"
        @update:auto-step="setBellAutoStep"
      />

      <v-divider class="my-3" />

      <v-list>
        <template v-for="(day, index) in dayList" :key="day.key">
          <v-list-item>
            <template #prepend>
              <v-icon class="mr-3" :color="isEnabled(day.key) ? 'primary' : 'grey'" icon="mdi-calendar-today" />
            </template>
            <v-list-item-title class="font-weight-medium">{{ day.label }}</v-list-item-title>
            <template #append>
              <div class="d-flex align-center flex-wrap" style="gap: 8px">
                <v-text-field :disabled="!isEnabled(day.key)" :model-value="valueOf(day.key).start" class="time-field" density="compact" hide-details label="上学" type="time" variant="outlined" @update:model-value="(v: unknown) => setTime(day.key, 'start', String(v ?? ''))" />
                <span class="text-medium-emphasis">→</span>
                <v-text-field :disabled="!isEnabled(day.key)" :model-value="valueOf(day.key).end" class="time-field" density="compact" hide-details label="走读放学" type="time" variant="outlined" @update:model-value="(v: unknown) => setTime(day.key, 'end', String(v ?? ''))" />
                <v-text-field :disabled="!isEnabled(day.key)" :model-value="valueOf(day.key).endBoarding ?? ''" class="time-field" clearable density="compact" hide-details label="住宿放学" type="time" variant="outlined" @update:model-value="(v: unknown) => setTime(day.key, 'endBoarding', String(v ?? ''))" />
                <v-switch :model-value="isEnabled(day.key)" color="primary" density="comfortable" hide-details inset @update:model-value="(v: unknown) => toggleDay(day.key, v === true)" />
              </div>
            </template>
          </v-list-item>

          <div class="day-periods">
            <v-icon class="mr-2" :color="isEnabled(day.key) ? 'primary' : 'grey'" icon="mdi-timetable" size="small" />
            <span class="text-body-2 text-medium-emphasis">{{ periodsSummary(day.key) }}</span>
            <v-spacer />
            <v-btn :disabled="!isEnabled(day.key)" density="comfortable" prepend-icon="mdi-pencil-outline" size="small" variant="tonal" @click="openPeriods(day.key)">编辑课程</v-btn>
          </div>

          <v-divider v-if="index < dayList.length - 1" class="my-1" />
        </template>
      </v-list>

      <div class="mt-4 d-flex">
        <v-btn prepend-icon="mdi-restore" variant="text" @click="applyWorkdayPreset">套用「周一至周五」常用作息</v-btn>
        <v-spacer />
        <v-btn color="primary" prepend-icon="mdi-content-save" variant="elevated" :loading="saving" :disabled="!classIds.length" @click="saveAll">保存设置（{{ classIds.length }} 个班级）</v-btn>
      </div>
    </v-card>

    <v-dialog v-model="editorOpen" max-width="660" scrollable>
      <v-card>
        <v-card-item>
          <template #prepend>
            <v-icon class="mr-2" icon="mdi-timetable" size="large" />
          </template>
          <v-card-title class="text-h6">{{ editorDayLabel }} 课程时间段</v-card-title>
          <v-card-subtitle>按节次填写起止时间；这些时段内桌面端不会静默更新</v-card-subtitle>
        </v-card-item>
        <v-divider />
        <v-card-text>
          <v-alert v-if="!editorRows.length" class="mb-3" density="compact" type="info" variant="tonal">
            还没有节次。可以「套用常用课表」，也可以手动添加；留空时按当天的上学 → 走读放学整段视为上课时间。
          </v-alert>
          <div v-for="(row, i) in editorRows" :key="i" class="period-row">
            <v-text-field :model-value="row.name" density="compact" hide-details placeholder="第1节" variant="outlined" @update:model-value="(v: unknown) => (editorRows[i].name = String(v ?? ''))" />
            <v-text-field :model-value="row.start" density="compact" hide-details label="开始" type="time" variant="outlined" @update:model-value="(v: unknown) => (editorRows[i].start = String(v ?? ''))" />
            <v-text-field :model-value="row.end" density="compact" hide-details label="结束" type="time" variant="outlined" @update:model-value="(v: unknown) => (editorRows[i].end = String(v ?? ''))" />
            <v-btn density="comfortable" icon="mdi-delete-outline" title="删除这一节" variant="text" @click="removePeriod(i)" />
          </div>
          <div class="d-flex flex-wrap mt-3" style="gap: 8px">
            <v-btn prepend-icon="mdi-plus" size="small" variant="tonal" @click="addPeriod">添加一节</v-btn>
            <v-btn prepend-icon="mdi-calendar-check" size="small" variant="tonal" @click="applyPeriodPreset">套用常用课表</v-btn>
            <v-btn v-if="prevDayPeriods.length" prepend-icon="mdi-content-copy" size="small" variant="tonal" @click="copyPrevDay">复制{{ prevDayLabel }}的课程</v-btn>
            <v-btn v-if="editorRows.length" prepend-icon="mdi-close" size="small" variant="text" @click="editorRows = []">清空</v-btn>
          </div>
          <v-alert v-if="editorError" class="mt-3" density="compact" type="warning" variant="tonal">{{ editorError }}</v-alert>
        </v-card-text>
        <v-divider />
        <v-card-actions class="pa-4">
          <v-btn variant="text" @click="editorOpen = false">取消</v-btn>
          <v-spacer />
          <v-btn color="primary" prepend-icon="mdi-content-save" variant="elevated" @click="savePeriods">确定</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <ToastBar :toast="toast" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import AdminPageHeader from '@/components/AdminPageHeader.vue'
import BellOffsetSection from '@/components/class/BellOffsetSection.vue'
import ToastBar from '@/components/class/ToastBar.vue'
import { useToast } from '@/composables/useToast'
import { ApiError, getData, putData } from '@/lib/api'
import {
  normalizeAutoStep,
  normalizeBellOffset,
  readBellAutoOffsetConfig,
} from '@/lib/bellOffset'

interface DaySchedule {
  start: string
  end: string
  endBoarding?: string | null
}
interface ClassPeriod {
  name: string
  start: string
  end: string
}

const { toast, notify } = useToast()
const loading = ref(true)
const saving = ref(false)
const error = ref('')

interface ClassOption { id: string; name: string }
const classes = ref<ClassOption[]>([])
const classIds = ref<string[]>([])
const classOptions = computed(() => classes.value.map((item) => ({ value: item.id, title: item.name })))
const primaryClassId = computed(() => classIds.value[0] ?? '')
/** 记录当前表单对应的班级，避免「加选班级」时把未保存的编辑冲掉 */
const loadedClassId = ref('')
const currentClassName = computed(() => classes.value.find((item) => item.id === primaryClassId.value)?.name ?? '')

const settings = reactive<Record<string, unknown>>({})

const dayList = [
  { key: 'mon', label: '周一' },
  { key: 'tue', label: '周二' },
  { key: 'wed', label: '周三' },
  { key: 'thu', label: '周四' },
  { key: 'fri', label: '周五' },
  { key: 'sat', label: '周六' },
  { key: 'sun', label: '周日' },
]

const weekly = computed<Record<string, DaySchedule | null>>(() => {
  const raw = settings['schedule.weekly']
  return (raw && typeof raw === 'object' ? raw : {}) as Record<string, DaySchedule | null>
})
const periods = computed<Record<string, ClassPeriod[]>>(() => {
  const raw = settings['schedule.periods']
  return (raw && typeof raw === 'object' ? raw : {}) as Record<string, ClassPeriod[]>
})
const pauseDuringClass = computed(() => settings['update.pauseDuringClass'] !== false)

function setPause(value: boolean): void {
  settings['update.pauseDuringClass'] = value
}

// 课铃时间偏移：支持两位小数（小数秒），并由服务端每天自动累加增量
const bellOffset = computed(() => normalizeBellOffset(settings['schedule.bellOffset']))
const bellAuto = computed(() => readBellAutoOffsetConfig(settings))

function setBellOffset(value: number): void {
  settings['schedule.bellOffset'] = normalizeBellOffset(value)
}
function setBellAutoEnabled(value: boolean): void {
  settings['schedule.bellOffsetAutoEnabled'] = value
}
function setBellAutoStep(value: number): void {
  settings['schedule.bellOffsetAutoStep'] = normalizeAutoStep(value)
}

function valueOf(key: string): DaySchedule {
  return weekly.value[key] ?? { start: '07:30', end: '17:30', endBoarding: null }
}
function isEnabled(key: string): boolean {
  return Boolean(weekly.value[key])
}
function setTime(key: string, field: 'start' | 'end' | 'endBoarding', value: string): void {
  const current = valueOf(key)
  let nextValue: string | null = value
  if (field === 'endBoarding') {
    nextValue = value ? value : null
  } else if (!value) {
    nextValue = current[field]
  }
  settings['schedule.weekly'] = { ...weekly.value, [key]: { ...current, [field]: nextValue } }
}
function toggleDay(key: string, enabled: boolean): void {
  if (enabled) {
    settings['schedule.weekly'] = { ...weekly.value, [key]: { start: '07:30', end: '17:30', endBoarding: null } }
  } else {
    settings['schedule.weekly'] = { ...weekly.value, [key]: null }
  }
}
function applyWorkdayPreset(): void {
  const next: Record<string, DaySchedule | null> = {}
  for (const day of dayList) {
    next[day.key] = day.key === 'sat' || day.key === 'sun' ? null : { start: '07:30', end: '17:30', endBoarding: null }
  }
  settings['schedule.weekly'] = next
}

const PERIOD_PRESET: ClassPeriod[] = [
  { name: '第1节', start: '08:00', end: '08:45' },
  { name: '第2节', start: '08:55', end: '09:40' },
  { name: '第3节', start: '10:00', end: '10:45' },
  { name: '第4节', start: '10:55', end: '11:40' },
  { name: '第5节', start: '14:00', end: '14:45' },
  { name: '第6节', start: '14:55', end: '15:40' },
  { name: '第7节', start: '15:50', end: '16:35' },
  { name: '第8节', start: '16:45', end: '17:30' },
]

const editorOpen = ref(false)
const editorDay = ref('mon')
const editorRows = ref<ClassPeriod[]>([])
const editorError = ref('')
const editorDayLabel = computed(() => dayList.find((day) => day.key === editorDay.value)?.label ?? '')
const editorIndex = computed(() => dayList.findIndex((day) => day.key === editorDay.value))
const prevDayLabel = computed(() => (editorIndex.value > 0 ? dayList[editorIndex.value - 1].label : ''))
const prevDayPeriods = computed<ClassPeriod[]>(() => {
  if (editorIndex.value <= 0) return []
  return periods.value[dayList[editorIndex.value - 1].key] ?? []
})
function toMinutes(time: string): number {
  const [hour, minute] = time.split(':')
  return Number(hour) * 60 + Number(minute)
}
function fromMinutes(minutes: number): string {
  const normalized = Math.max(0, Math.min(23 * 60 + 59, minutes))
  return String(Math.floor(normalized / 60)).padStart(2, '0') + ':' + String(normalized % 60).padStart(2, '0')
}
function periodsSummary(key: string): string {
  if (!isEnabled(key)) return '当天不上学，课程时段不生效'
  const list = periods.value[key] ?? []
  if (!list.length) return '未配置节次：按上学 → 走读放学整段暂停更新'
  return String(list.length) + ' 节 · ' + list[0].start + ' - ' + list[list.length - 1].end
}
function openPeriods(key: string): void {
  editorDay.value = key
  editorError.value = ''
  editorRows.value = (periods.value[key] ?? []).map((item) => ({ name: item.name, start: item.start, end: item.end }))
  editorOpen.value = true
}
function addPeriod(): void {
  const last = editorRows.value[editorRows.value.length - 1]
  const start = last ? Math.min(23 * 60, toMinutes(last.end) + 10) : 8 * 60
  const end = Math.min(23 * 60 + 59, start + 45)
  editorRows.value = [...editorRows.value, { name: '第' + String(editorRows.value.length + 1) + '节', start: fromMinutes(start), end: fromMinutes(end) }]
}
function removePeriod(index: number): void {
  editorRows.value = editorRows.value.filter((_, i) => i !== index)
}
function applyPeriodPreset(): void {
  editorRows.value = PERIOD_PRESET.map((item) => ({ ...item }))
}
function copyPrevDay(): void {
  editorRows.value = prevDayPeriods.value.map((item) => ({ ...item }))
}
function savePeriods(): void {
  const cleaned: ClassPeriod[] = []
  for (const row of editorRows.value) {
    if (!row.start || !row.end) {
      editorError.value = '每一节都需要填写开始与结束时间'
      return
    }
    if (toMinutes(row.end) <= toMinutes(row.start)) {
      editorError.value = '「' + (row.name || '未命名') + '」的结束时间要晚于开始时间'
      return
    }
    cleaned.push({ name: row.name.trim().slice(0, 12), start: row.start, end: row.end })
  }
  cleaned.sort((a, b) => toMinutes(a.start) - toMinutes(b.start))
  const next: Record<string, ClassPeriod[]> = { ...periods.value }
  if (cleaned.length) next[editorDay.value] = cleaned
  else delete next[editorDay.value]
  settings['schedule.periods'] = next
  editorOpen.value = false
}

async function load(): Promise<void> {
  if (!primaryClassId.value) {
    loading.value = false
    return
  }
  loading.value = true
  error.value = ''
  try {
    const data = await getData<{ settings: Record<string, unknown> }>(`/admin/classes/${primaryClassId.value}/schedule`)
    for (const key of Object.keys(settings)) delete settings[key]
    Object.assign(settings, data.settings ?? {})
    loadedClassId.value = primaryClassId.value
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : '加载作息失败'
  } finally {
    loading.value = false
  }
}

async function saveAll(): Promise<void> {
  if (!classIds.value.length) return
  saving.value = true
  error.value = ''
  try {
    const payload = {
      'schedule.weekly': settings['schedule.weekly'],
      'schedule.periods': settings['schedule.periods'],
      'schedule.bellOffset': settings['schedule.bellOffset'],
      'schedule.bellOffsetAutoEnabled': settings['schedule.bellOffsetAutoEnabled'] === true,
      'schedule.bellOffsetAutoStep': settings['schedule.bellOffsetAutoStep'],
      'update.pauseDuringClass': settings['update.pauseDuringClass'],
    }
    const data =
      classIds.value.length === 1
        ? await putData<{ settings: Record<string, unknown> }>(`/admin/classes/${classIds.value[0]}/schedule`, payload)
        : await putData<{ settings: Record<string, unknown> }>('/admin/schedules', { classIds: classIds.value, settings: payload })
    for (const key of Object.keys(settings)) delete settings[key]
    Object.assign(settings, data.settings ?? {})
    notify('作息安排已保存，' + classIds.value.length + ' 个班级的设备将自动刷新')
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : '保存失败'
  } finally {
    saving.value = false
  }
}

async function loadClasses(): Promise<void> {
  try {
    const data = await getData<{ items?: ClassOption[]; rows?: ClassOption[] }>('/admin/classes', { pageSize: 200 })
    classes.value = data.items ?? data.rows ?? []
    const valid = classIds.value.filter((id) => classes.value.some((item) => item.id === id))
    classIds.value = valid.length ? valid : classes.value[0] ? [classes.value[0].id] : []
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : '加载班级列表失败'
  }
}

function onClassesChange(): void {
  if (primaryClassId.value && primaryClassId.value !== loadedClassId.value) void load()
}

onMounted(async () => {
  await loadClasses()
  await load()
})
</script>

<style scoped>
.time-field {
  max-width: 130px;
}
.class-select {
  max-width: 320px;
}
.pause-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 4px;
}
.pause-text {
  flex: 1 1 auto;
  min-width: 0;
}
.day-periods {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 16px 8px 56px;
}
.period-row {
  display: grid;
  grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
@media (max-width: 600px) {
  .day-periods {
    padding-left: 16px;
  }
  .period-row {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
  }
  .period-row > :first-child {
    grid-column: 1 / -1;
  }
}
</style>
