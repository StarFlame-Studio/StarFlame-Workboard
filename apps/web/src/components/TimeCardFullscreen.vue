<template>
  <v-dialog v-model="visible" :fullscreen="!compact" :max-width="compact ? 560 : undefined">
    <div :class="['fs-root', { 'fs-root--compact': compact }]" @click.self="visible = false">
      <div class="fs-tabs">
        <v-btn
          v-for="tab in tabs"
          :key="tab.value"
          :color="mode === tab.value ? 'primary' : 'default'"
          :prepend-icon="tab.icon"
          variant="text"
          @click="mode = tab.value"
        >
          {{ tab.label }}
          <v-icon v-if="tabDot[tab.value]" class="ml-1" color="success" size="10">mdi-circle</v-icon>
        </v-btn>
      </div>

      <!-- 时钟 -->
      <div v-if="mode === 'clock'" class="fs-center">
        <div class="fs-clock">
          {{ clock.hour }}<span class="fs-colon">:</span>{{ clock.minute
          }}<span class="fs-seconds">{{ clock.second }}</span>
        </div>
        <div class="fs-date">{{ clock.dateText }}</div>
        <div class="fs-progress">
          <div class="text-caption text-medium-emphasis mb-1">今日已过 {{ clock.percent }}%</div>
          <v-progress-linear :model-value="clock.percent" color="primary" height="6" rounded />
        </div>
      </div>

      <!-- 倒计时：可同时创建多个，各自独立计时 -->
      <div v-else-if="mode === 'timer'" class="fs-timer-page">
        <div class="fs-timer-editor">
          <div class="fs-timer">
            <div v-for="unit in draftUnits" :key="unit.key" class="fs-unit">
              <v-btn icon="mdi-chevron-up" variant="text" @click="adjustDraft(unit.key, 1)" />
              <div class="num fs-unit-value">{{ unit.display }}</div>
              <v-btn icon="mdi-chevron-down" variant="text" @click="adjustDraft(unit.key, -1)" />
              <div class="text-caption text-medium-emphasis">{{ unit.label }}</div>
            </div>
          </div>

          <div class="fs-presets">
            <v-btn
              v-for="preset in presets"
              :key="preset.seconds"
              size="small"
              variant="tonal"
              :title="'立即开始 ' + preset.label + ' 倒计时'"
              @click="applyPreset(preset.seconds)"
            >
              {{ preset.label }}
            </v-btn>
          </div>

          <div class="fs-controls">
            <v-btn
              color="primary"
              :disabled="draftMs <= 0"
              prepend-icon="mdi-play"
              size="large"
              variant="elevated"
              @click="createFromDraft"
            >
              新建并开始
            </v-btn>
          </div>
        </div>

        <div class="fs-timer-list">
          <div v-if="timerRows.length === 0" class="fs-timer-empty text-caption text-medium-emphasis">
            还没有倒计时，在上方设置时长或点击预设即可开始
          </div>
          <div v-for="row in timerRows" :key="row.id" class="fs-timer-row">
            <div class="fs-timer-row-time num" :class="{ 'is-done': row.timer.finishedAt !== null }">
              {{ formatClock(timerRemainingOf(row.timer)) }}
            </div>
            <div class="fs-timer-row-meta">
              <v-chip v-if="row.timer.finishedAt !== null" color="error" size="x-small" variant="tonal">时间到</v-chip>
              <v-chip v-else-if="row.timer.running" color="success" size="x-small" variant="tonal">进行中</v-chip>
              <v-chip v-else-if="row.timer.armed" size="x-small" variant="tonal">已暂停</v-chip>
              <v-chip v-else size="x-small" variant="text">待开始</v-chip>
            </div>
            <v-spacer />
            <v-btn
              :color="row.timer.running ? 'error' : 'primary'"
              :disabled="!row.timer.running && !row.timer.armed && row.timer.durationMs <= 0"
              :icon="row.timer.running ? 'mdi-pause' : 'mdi-play'"
              variant="tonal"
              @click="toggleRow(row)"
            />
            <v-btn class="ml-2" icon="mdi-restart" variant="tonal" @click="resetRow(row)" />
            <v-btn
              v-if="compact && row.timer.running"
              class="ml-2"
              icon="mdi-window-minimize"
              title="最小化到角落"
              variant="text"
              @click="minimizeRow(row)"
            />
            <v-btn
              v-if="!row.primary || timerRows.length > 1"
              class="ml-2"
              icon="mdi-delete-outline"
              variant="text"
              @click="removeRow(row)"
            />
          </div>
        </div>

        <div class="text-caption text-medium-emphasis">
          可以同时创建多个计时器；关闭页面后仍在后台继续计时
        </div>
      </div>

      <!-- 秒表 -->
      <div v-else class="fs-center">
        <div class="fs-stopwatch num">{{ stopwatchText }}</div>
        <div class="text-h6 text-medium-emphasis mt-2">秒表</div>
        <div class="fs-controls">
          <v-btn
            :color="stopwatchRunning ? 'error' : 'primary'"
            :icon="stopwatchRunning ? 'mdi-pause' : 'mdi-play'"
            size="x-large"
            variant="elevated"
            @click="toggleStopwatch"
          />
          <v-btn
            class="ml-3"
            :disabled="!stopwatchRunning"
            icon="mdi-flag-plus"
            size="large"
            variant="tonal"
            title="计次"
            @click="lapStopwatch"
          />
          <v-btn class="ml-3" :disabled="stopwatchRunning" icon="mdi-restart" size="large" variant="tonal" @click="resetStopwatch" />
          <v-btn
            v-if="compact && stopwatchRunning"
            class="ml-3"
            icon="mdi-window-minimize"
            size="large"
            title="最小化到角落"
            variant="tonal"
            @click="emit('minimize', { kind: 'stopwatch' })"
          />
        </div>
        <div v-if="stopwatchLaps.length" class="fs-lap-list">
          <div v-for="lap in stopwatchLaps" :key="lap.index" class="fs-lap-row">
            <span class="fs-lap-index">第 {{ lap.index }} 圈</span>
            <span class="fs-lap-seg num">{{ lap.segText }}</span>
            <span class="fs-lap-total num">{{ lap.totalText }}</span>
          </div>
        </div>
        <div v-if="stopwatchRunning" class="text-caption text-medium-emphasis mt-4">
          关闭页面后仍在后台继续计时
        </div>
      </div>

      <div class="fs-actions">
        <v-btn icon="mdi-cog" variant="text" @click="showSettings = !showSettings" />
        <v-btn icon="mdi-close" variant="text" @click="visible = false" />
      </div>

      <v-card v-if="showSettings" class="fs-settings pa-4">
        <div class="d-flex align-center mb-2">
          <span class="text-subtitle-2">使用 12 小时制</span>
          <v-spacer />
          <v-switch v-model="use12h" color="primary" hide-details inset />
        </div>
        <div class="text-caption text-medium-emphasis">设置仅影响本次显示</div>
      </v-card>
    </div>
  </v-dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { serverNow, startTimeSync } from '@/lib/serverTime'
import {
  createTimer,
  formatClock,
  lapStopwatch,
  pauseStopwatch,
  pauseTimerOf,
  removeTimer,
  resetStopwatch,
  resetTimerOf,
  startStopwatch,
  startTimerOf,
  stopwatchElapsedMs,
  timeTools,
  timerRemainingOf,
  type TimerState,
} from '@/lib/timeTools'

type Mode = 'clock' | 'timer' | 'stopwatch'

const props = withDefaults(
  defineProps<{ modelValue: boolean; clock12h?: boolean; initialMode?: Mode; compact?: boolean }>(),
  {
  clock12h: false,
  initialMode: 'clock',
    compact: false,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  minimize: [payload: { kind: 'timer'; timerId: string } | { kind: 'stopwatch' }]
}>()

function minimizeRow(row: { id: string }): void {
  emit('minimize', { kind: 'timer', timerId: row.id })
}

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})

const mode = ref<Mode>(props.initialMode)
const use12h = ref(props.clock12h)
const showSettings = ref(false)

const tabs = [
  { value: 'clock' as const, label: '时钟', icon: 'mdi-clock-outline' },
  { value: 'timer' as const, label: '倒计时', icon: 'mdi-timer-outline' },
  { value: 'stopwatch' as const, label: '秒表', icon: 'mdi-timer-sand' },
]

// ---------- 时钟 ----------
const now = ref(new Date())
const clock = computed(() => {
  const d = now.value
  const pad = (n: number) => String(n).padStart(2, '0')
  let hour = d.getHours()
  if (use12h.value) hour = hour % 12 === 0 ? 12 : hour % 12
  const passed = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()
  return {
    hour: pad(hour),
    minute: pad(d.getMinutes()),
    second: pad(d.getSeconds()),
    dateText:
      d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' +
      ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][d.getDay()],
    percent: Math.floor((passed / 86400) * 1000) / 10,
  }
})

// ---------- 倒计时（可同时存在多个） ----------
const draft = reactive({ hours: 0, minutes: 0, seconds: 0 })
const draftMs = computed(() => (draft.hours * 3600 + draft.minutes * 60 + draft.seconds) * 1000)

const draftUnits = computed(() => {
  const seconds = Math.round(draftMs.value / 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return [
    { key: 'hours' as const, label: '时', display: pad(Math.floor(seconds / 3600)) },
    { key: 'minutes' as const, label: '分', display: pad(Math.floor((seconds % 3600) / 60)) },
    { key: 'seconds' as const, label: '秒', display: pad(seconds % 60) },
  ]
})

const presets = [
  { label: '1 分钟', seconds: 60 },
  { label: '3 分钟', seconds: 180 },
  { label: '10 分钟', seconds: 600 },
  { label: '15 分钟', seconds: 900 },
  { label: '30 分钟', seconds: 1800 },
  { label: '1 小时', seconds: 3600 },
]

function applyPreset(seconds: number): void {
  draft.hours = Math.floor(seconds / 3600)
  draft.minutes = Math.floor((seconds % 3600) / 60)
  draft.seconds = seconds % 60
  // 预设即快捷开始：直接创建并启动一个该时长的倒计时
  createFromDraft()
}

function adjustDraft(key: 'hours' | 'minutes' | 'seconds', delta: number): void {
  const max = key === 'hours' ? 23 : 59
  const value = draft[key] + delta
  draft[key] = value < 0 ? max : value > max ? 0 : value
}

interface TimerRow {
  id: string
  primary: boolean
  timer: TimerState
}

const timerRows = computed<TimerRow[]>(() => {
  const primary = timeTools.timer
  const rows: TimerRow[] = []
  // 没有任何时长/计时记录的空白主计时器不展示，避免列表里出现一个无意义的 00:00
  if (primary.running || primary.armed || primary.durationMs > 0 || primary.finishedAt !== null) {
    rows.push({ id: 'primary', primary: true, timer: primary })
  }
  for (const timer of timeTools.extraTimers) rows.push({ id: timer.id, primary: false, timer })
  return rows
})

function createFromDraft(): void {
  if (draftMs.value <= 0) return
  // 主计时器空闲时优先用主计时器，保证看板卡片与角标跟着走
  const primary = timeTools.timer
  if (!primary.running && !primary.armed) {
    resetTimerOf(primary, draftMs.value)
    startTimerOf(primary)
    return
  }
  createTimer(draftMs.value)
}

function toggleRow(row: TimerRow): void {
  const timer = row.timer
  if (timer.running) {
    pauseTimerOf(timer)
    return
  }
  if (timer.armed) {
    startTimerOf(timer)
    return
  }
  if (timer.durationMs <= 0) return
  startTimerOf(timer, timer.durationMs)
}

function resetRow(row: TimerRow): void {
  resetTimerOf(row.timer, row.timer.durationMs)
}

function removeRow(row: TimerRow): void {
  if (row.primary) {
    // 主计时器不能删：用下一个计时器顶上，保持看板卡片有数据
    const next = timeTools.extraTimers[0]
    if (!next) return
    Object.assign(timeTools.timer, { ...next, id: 'primary' })
    removeTimer(next.id)
    return
  }
  removeTimer(row.id)
}

// ---------- 秒表 ----------
const stopwatchRunning = computed(() => timeTools.stopwatch.running)
const stopwatchText = computed(() => formatClock(stopwatchElapsedMs(), true))
/** 倒序展示：最新一圈在最上面；每圈显示本段用时与累计用时 */
const stopwatchLaps = computed(() => {
  const laps = timeTools.stopwatch.laps
  return laps
    .map((total, i) => {
      const prev = i > 0 ? laps[i - 1] : 0
      return {
        index: i + 1,
        segText: formatClock(total - prev, true),
        totalText: formatClock(total, true),
      }
    })
    .reverse()
})

function toggleStopwatch(): void {
  if (stopwatchRunning.value) pauseStopwatch()
  else startStopwatch()
}

// ---------- 标签上的运行指示 ----------
const tabDot = computed<Record<Mode, boolean>>(() => ({
  clock: false,
  timer: timeTools.timer.running || timeTools.extraTimers.some((timer) => timer.running),
  stopwatch: timeTools.stopwatch.running,
}))

// ---------- 生命周期 ----------
let clockHandle: number | undefined

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      mode.value = props.initialMode
      startTimeSync()
      now.value = serverNow()
      if (!clockHandle) clockHandle = window.setInterval(() => { now.value = serverNow() }, 1000)
      return
    }
    // 关闭全屏只停时钟渲染，倒计时与秒表继续在后台走
    window.clearInterval(clockHandle)
    clockHandle = undefined
  },
)

watch(
  () => props.initialMode,
  (value) => {
    if (props.modelValue) mode.value = value
  },
)

onBeforeUnmount(() => {
  window.clearInterval(clockHandle)
})
</script>

<style scoped>
.fs-root {
  position: fixed;
  inset: 0;
  background: #0b0e13;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: #fff;
}

.fs-tabs {
  position: absolute;
  top: 24px;
  display: flex;
  gap: 8px;
}

.fs-center {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.fs-clock {
  font-size: 16vw;
  font-weight: 300;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
}

.fs-colon {
  opacity: 0.6;
  margin: 0 1vw;
}

.fs-seconds {
  font-size: 7vw;
  opacity: 0.55;
  margin-left: 1vw;
}

.fs-date {
  font-size: 2.2vw;
  opacity: 0.75;
  margin-top: 2vh;
}

.fs-progress {
  width: 42vw;
  margin-top: 4vh;
}

.fs-timer {
  display: flex;
  gap: 3vw;
}

.fs-unit {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.fs-unit-value {
  font-size: 9vw;
  font-weight: 300;
  line-height: 1;
}

.fs-presets {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 4vh;
}

.fs-controls {
  margin-top: 5vh;
  display: flex;
  align-items: center;
}

.fs-timer-page {
  width: 100%;
  height: 100%;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2.4vh;
  padding: 72px 16px 96px;
}

.fs-timer-editor {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.fs-timer-list {
  width: min(92vw, 760px);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.fs-timer-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 16px;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.06);
}

.fs-timer-row-time {
  font-size: 4.6vw;
  min-width: 6ch;
  font-weight: 300;
  line-height: 1;
  text-align: left;
}

.fs-timer-row-time.is-done {
  color: #ff8a80;
}

.fs-timer-row-meta {
  display: flex;
  align-items: center;
}

.fs-stopwatch {
  font-size: 12vw;
  font-weight: 300;
  line-height: 1;
  letter-spacing: -0.02em;
}

.fs-lap-list {
  width: min(92vw, 560px);
  max-height: 28vh;
  overflow-y: auto;
  margin-top: 2.6vh;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.fs-lap-row {
  display: flex;
  align-items: baseline;
  gap: 12px;
  padding: 6px 12px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.05);
}

.fs-lap-index {
  flex: 0 0 auto;
  min-width: 5.5em;
  color: rgba(var(--v-theme-on-surface), 0.6);
  font-size: 0.9rem;
}

.fs-lap-seg {
  flex: 1 1 auto;
  text-align: right;
  font-size: 1.05rem;
}

.fs-lap-total {
  flex: 0 0 auto;
  min-width: 6.5em;
  text-align: right;
  color: rgba(var(--v-theme-on-surface), 0.65);
  font-size: 0.95rem;
}

.fs-actions {
  position: absolute;
  right: 24px;
  bottom: 24px;
  display: flex;
  gap: 8px;
}

.fs-settings {
  position: absolute;
  right: 24px;
  bottom: 84px;
  width: 240px;
}

/* ===== 弹窗（compact）形态：卡片尺寸自适应，字号收小 ===== */
.fs-root--compact {
  position: relative;
  inset: auto;
  height: auto;
  min-height: 0;
  max-height: 86vh;
  overflow-y: auto;
  border-radius: 18px;
  padding: 16px 8px 16px;
  justify-content: flex-start;
}

.fs-root--compact .fs-tabs {
  position: static;
  padding-top: 0;
}

.fs-root--compact .fs-clock {
  font-size: clamp(40px, 9vw, 64px);
}

.fs-root--compact .fs-stopwatch {
  font-size: clamp(40px, 10vw, 64px);
}

.fs-root--compact .fs-timer-page {
  padding: 12px 8px 8px;
  gap: 14px;
  overflow: visible;
}

.fs-root--compact .fs-timer-row-time {
  font-size: 22px;
  min-width: 5ch;
}

.fs-root--compact .fs-timer-list {
  width: 100%;
}

.fs-root--compact .fs-timer-row {
  padding: 8px 10px;
}

.fs-root--compact .fs-unit-value {
  font-size: clamp(30px, 6vw, 46px);
}

.fs-root--compact .fs-timer {
  gap: 6px;
}

.fs-root--compact .fs-timer-editor {
  gap: 12px;
  padding: 8px 0 4px;
}

.fs-root--compact .fs-lap-list {
  max-height: 160px;
  overflow-y: auto;
}

.fs-root--compact .fs-actions {
  position: static;
  justify-content: flex-end;
  margin-top: 10px;
}

.fs-root--compact .fs-settings {
  right: 12px;
  bottom: 64px;
}
</style>
