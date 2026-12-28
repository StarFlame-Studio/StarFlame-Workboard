<template>
  <v-card
    border
    class="time-card glow-track"
    :class="{ 'is-editing': editing }"
    elevation="2"
    rounded="xl"
    :style="{ cursor: editing ? 'default' : 'pointer' }"
    @click="onCardClick"
  >
    <LiquidGlass />
    <v-card-text class="card-body">
      <div class="time-row">
        <!-- 左侧：时间 -->
        <div class="time-left">
        <div ref="clockRef" class="time-display" :style="clockStyle">
          {{ timeString }}<span class="seconds-text">{{ secondsString }}</span>
          <span v-if="use12hClock" class="ampm-text">{{ amPmString }}</span>
        </div>
        <div class="date-line">{{ dateString }} {{ weekdayString }} {{ periodOfDay }}</div>
        </div>

        <!-- 右侧：按设置轮换展示放学倒计时 / 天气 / 倒数日 / 空 -->
        <div v-if="!editing" class="school-block">
        <Transition name="rotate-panel" mode="out-in">
          <div :key="activePanelKey" class="rotate-panel">
            <div v-if="activeKey === 'empty' || !activeKey" class="rotate-empty-panel" aria-hidden="true" />
            <template v-else-if="activeKey === 'school'">
              <template v-if="school.enabled">
                <div class="school-label">{{ school.label }}</div>
                <div class="school-countdown num" :class="school.color">{{ school.countdown }}</div>

                <div class="school-progress mt-2">
                  <v-progress-linear
                    :color="school.color"
                    height="6"
                    :model-value="school.percent"
                    rounded
                  />
                </div>
                <div class="school-meta mt-1">
                  <span>{{ school.startText }}</span>
                  <span class="font-weight-bold">{{ school.percent }}%</span>
                  <span>{{ school.endText }}</span>
                </div>
                <!-- 课铃偏移提示：时间文字仍是作息原值，倒计时已按课铃提前/延后 -->
                <div v-if="school.bellHint" class="school-bell-hint">
                  <v-icon size="12">mdi-bell-ring</v-icon>
                  <span>课铃{{ school.bellHint }}</span>
                </div>
              </template>
              <template v-else>
                <v-icon color="grey" size="28">mdi-calendar-remove-outline</v-icon>
                <div class="text-caption text-medium-emphasis mt-2">今天不上学</div>
              </template>
            </template>

            <div v-else-if="activeKey === 'countdown'" class="countdown-panel">
              <div class="school-label rotate-label">
                <v-icon size="12">mdi-calendar-today</v-icon>
                <span>倒数日</span>
              </div>
              <template v-if="countdownItem">
                <div class="countdown-name">{{ countdownItem.name }}</div>
                <div v-if="countdownItem.ongoing" class="school-countdown num is-today">假期中</div>
                <div v-else-if="countdownItem.days > 0" class="school-countdown num">
                  {{ countdownItem.days }}<span class="countdown-unit">天</span>
                </div>
                <div v-else-if="countdownItem.days === 0" class="school-countdown num is-today">就是今天</div>
                <div v-else class="school-countdown num is-past">
                  已过 {{ Math.abs(countdownItem.days) }} 天
                </div>
                <div class="countdown-date">
                  {{ formatCountdownRange(countdownItem.date, countdownItem.end) }}
                </div>
                <div class="school-meta countdown-source">{{ countdownSourceLabel }}</div>
              </template>
              <div v-else class="text-caption text-medium-emphasis mt-2">暂无倒数日</div>
            </div>

            <TimeCardWeather v-else-if="activeKey === 'weather'" />
          </div>
        </Transition>
        <!-- 运行中的倒计时 / 秒表角标 -->
        <div v-if="runningTools.length" class="tool-badges">
          <button
            v-for="tool in runningTools"
            :key="tool.key"
            :title="tool.title"
            class="tool-badge"
            :class="tool.tone"
            type="button"
            @click.stop="openTool(tool.key)"
          >
            <v-icon size="13">{{ tool.icon }}</v-icon>
            <span class="tool-badge-time num">{{ tool.text }}</span>
          </button>
        </div>
        </div>
      </div>

      <!-- 编辑模式：轮换组件编辑器放在时间下方，横向展开 -->
      <time-card-rotation-editor
        v-if="editing"
        class="rotation-editor-in-card"
        compact
        horizontal
        heading="轮换组件"
        :disabled-types="hideCountdown ? ['school'] : []"
        :model-value="rotationConfig"
        @update:model-value="onRotationUpdate"
      />
    </v-card-text>

    <time-card-fullscreen v-model="showFullscreen" :clock12h="use12hClock" :initial-mode="openMode" />
  </v-card>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import TimeCardFullscreen from '@/components/TimeCardFullscreen.vue'
import TimeCardWeather from '@/components/TimeCardWeather.vue'
import TimeCardRotationEditor from '@/components/TimeCardRotationEditor.vue'
import LiquidGlass from '@/components/ui/LiquidGlass.vue'
import { serverNow, startTimeSync } from '@/lib/serverTime'
import type { BellOffsetConfig } from '@/lib/bellOffset'
import { useSchoolCountdown, type WeeklySchedule } from '@/lib/schoolCountdown'
import { formatCountdownRange, pickCardItem, readManualCountdowns } from '@/lib/countdownDays'
import {
  normalizeTimeCardRotation,
  type TimeCardRotateKey,
  type TimeCardRotationConfig,
  type TimeCardRotationItem,
} from '@/lib/timeCardRotation'
import {
  formatBadge,
  formatClock,
  stopwatchElapsedMs,
  timeTools,
  timerRemainingMs,
} from '@/lib/timeTools'

const props = withDefaults(
  defineProps<{
    use12h?: boolean
    weekly?: WeeklySchedule
    /** 课铃偏移：只调整「距离放学」倒计时，时钟与作息时间文字保持原样 */
    bell?: BellOffsetConfig
    /** 隐藏右侧「距离放学」板块：编辑模式把倒计时单独放成一张卡片时用 */
    hideCountdown?: boolean
    /** 右半部分的组件轮换配置；不传时使用默认配置 */
    rotation?: TimeCardRotationConfig
    /** 编辑模式：右侧直接展示轮换组件编辑器，并暂停轮换、禁用打开全屏 */
    editing?: boolean
  }>(),
  { use12h: false, weekly: () => ({}), bell: () => ({ seconds: 0 }), hideCountdown: false, editing: false },
)

const emit = defineEmits<{
  (e: 'update:rotation', value: TimeCardRotationConfig): void
}>()

const now = ref(new Date())
const showFullscreen = ref(false)
const openMode = ref<'clock' | 'timer' | 'stopwatch'>('clock')
let clockTimer: number | undefined

function onCardClick(): void {
  if (props.editing) return
  showFullscreen.value = true
}

/** 顶栏角标：仅展示正在运行的倒计时与秒表 */
const runningTools = computed(() => {
  const list: { key: 'timer' | 'stopwatch'; icon: string; text: string; tone: string; title: string }[] = []
  if (timeTools.timer.running) {
    const remain = timerRemainingMs()
    list.push({
      key: 'timer',
      icon: 'mdi-timer-outline',
      text: formatBadge(remain),
      tone: remain <= 60000 ? 'is-timer is-urgent' : 'is-timer',
      title: '倒计时剩余 ' + formatClock(remain),
    })
  }
  if (timeTools.stopwatch.running) {
    const elapsed = stopwatchElapsedMs()
    list.push({
      key: 'stopwatch',
      icon: 'mdi-timer-sand',
      text: formatBadge(elapsed),
      tone: 'is-stopwatch',
      title: '秒表已计时 ' + formatClock(elapsed),
    })
  }
  return list
})

function openTool(key: 'timer' | 'stopwatch'): void {
  openMode.value = key
  showFullscreen.value = true
}

const use12hClock = computed(() => props.use12h)

const timeString = computed(() => {
  const d = now.value
  const h24 = d.getHours()
  const m = String(d.getMinutes()).padStart(2, '0')
  if (use12hClock.value) {
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12
    return String(h12).padStart(2, '0') + ':' + m
  }
  return String(h24).padStart(2, '0') + ':' + m
})

const secondsString = computed(() => ':' + String(now.value.getSeconds()).padStart(2, '0'))
const amPmString = computed(() => (now.value.getHours() < 12 ? 'AM' : 'PM'))

const dateString = computed(() => {
  const d = now.value
  return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日'
})

const weekdayString = computed(() => {
  const names = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
  return names[now.value.getDay()] ?? ''
})

const periodOfDay = computed(() => {
  const h = now.value.getHours()
  if (h < 6) return '凌晨'
  if (h < 12) return '上午'
  if (h < 14) return '中午'
  if (h < 18) return '下午'
  return '晚上'
})

// 卡片右侧只保留「当前阶段倒计时」，不再列出走读 / 住宿两段的具体时间段。
// 算法抽在 lib/schoolCountdown，与独立的「放学倒计时」功能卡共用，避免同屏两个不一样的时间。
const school = useSchoolCountdown(
  now,
  computed(() => props.weekly),
  computed(() => props.bell),
)

/* ---- 右半部分组件轮换 ---- */
const rotationConfig = computed(() => normalizeTimeCardRotation(props.rotation))
/** 实际参与轮换的槽位；单独展示放学倒计时卡片时不再重复显示学校倒计时 */
const rotationItems = computed<TimeCardRotationItem[]>(() =>
  rotationConfig.value.items.filter((item) => !(item.type === 'school' && props.hideCountdown)),
)
const activeId = ref<string | null>(null)
const activeItem = computed(
  () => rotationItems.value.find((item) => item.id === activeId.value) ?? rotationItems.value[0] ?? null,
)
const activeKey = computed<TimeCardRotateKey | ''>(() => activeItem.value?.type ?? '')
const activePanelKey = computed(() => activeItem.value?.id ?? 'no-rotation')
let rotateTimer: number | undefined

function scheduleRotation(): void {
  if (rotateTimer) window.clearTimeout(rotateTimer)
  rotateTimer = undefined
  if (props.editing) return
  const items = rotationItems.value
  if (items.length <= 1) return
  const currentId = activeItem.value?.id
  if (!currentId || !items.some((item) => item.id === currentId)) return
  rotateTimer = window.setTimeout(() => {
    const list = rotationItems.value
    if (list.length > 1) {
      const index = list.findIndex((item) => item.id === activeItem.value?.id)
      const next = list[(index + 1) % list.length] ?? list[0]
      activeId.value = next?.id ?? null
    }
    scheduleRotation()
  }, rotationConfig.value.interval * 1000)
}

watch(
  rotationItems,
  (items) => {
    if (!items.length) {
      activeId.value = null
      return
    }
    if (!items.some((item) => item.id === activeId.value)) activeId.value = items[0]?.id ?? null
  },
  { immediate: true },
)
watch(
  [rotationItems, () => rotationConfig.value.interval, activeId, () => props.editing],
  scheduleRotation,
  { immediate: true },
)

function onRotationUpdate(value: TimeCardRotationConfig): void {
  emit('update:rotation', normalizeTimeCardRotation(value))
}

/* ---- 倒数日 ---- */
const manualCountdowns = computed(() => readManualCountdowns())
const countdownItem = computed(() => pickCardItem(manualCountdowns.value, now.value))
const countdownSourceLabel = computed(() => (manualCountdowns.value.length > 0 ? '我的倒数日' : '法定节假日'))

/* 数字 1 之类的字形左侧有留白，直接左对齐会和下面一行日期看着不齐，
   这里用 canvas 量出首个字符的墨迹左偏移，再把整行左移相同距离做视觉对齐 */
const clockRef = ref<HTMLElement | null>(null)
const inkShift = ref(0)
const clockStyle = computed(() => ({ marginLeft: inkShift.value ? '-' + inkShift.value + 'px' : '0' }))

function measureInkShift() {
  const el = clockRef.value
  if (!el) return
  const cs = getComputedStyle(el)
  const text = (el.textContent || '').trim()
  const fontSize = parseFloat(cs.fontSize)
  if (!text || !fontSize) return
  const font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily
  const cv = document.createElement('canvas')
  const ctx = cv.getContext('2d')
  if (!ctx) return
  ctx.font = font
  const advance = ctx.measureText(text[0]).width
  const pad = 4
  cv.width = Math.ceil(advance) + pad * 2
  cv.height = Math.ceil(fontSize * 1.6)
  ctx.font = font
  ctx.fillStyle = '#fff'
  ctx.textBaseline = 'middle'
  ctx.fillText(text[0], pad, cv.height / 2)
  const data = ctx.getImageData(0, 0, cv.width, cv.height).data
  let first = -1
  for (let x = 0; x < cv.width && first < 0; x++) {
    for (let y = 0; y < cv.height; y++) {
      if (data[(y * cv.width + x) * 4 + 3] > 40) { first = x; break }
    }
  }
  inkShift.value = first < 0 ? 0 : Math.max(0, first - pad)
}

let clockResizeObserver: ResizeObserver | null = null

onMounted(() => {
  // 时钟对齐阿里云 NTP（经 /api/public/time 校准），避免本机时间不准
  startTimeSync()
  now.value = serverNow()
  clockTimer = window.setInterval(() => {
    now.value = serverNow()
  }, 1000)
  nextTick(measureInkShift)
  if (typeof ResizeObserver !== 'undefined' && clockRef.value) {
    clockResizeObserver = new ResizeObserver(() => measureInkShift())
    clockResizeObserver.observe(clockRef.value)
  }
})

watch([timeString, use12hClock], () => nextTick(measureInkShift))

onBeforeUnmount(() => {
  if (clockTimer) window.clearInterval(clockTimer)
  if (rotateTimer) window.clearTimeout(rotateTimer)
  clockResizeObserver?.disconnect()
  clockResizeObserver = null
})
</script>

<style scoped>
/* 以卡片自身宽度为基准做自适应，而不是视口宽度 */
.time-card {
  container-type: inline-size;
  overflow: hidden;
}

.card-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 20px 22px;
  min-width: 0;
}

.time-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  /* 左右两个板块分别贴合卡片两侧；间距由时钟字号自适应吸收 */
  gap: clamp(16px, 3cqw, 32px);
  min-width: 0;
}

.time-left {
  /* 时间与日期不压缩：空间不够时让右侧进度条缩短，而不是把日期挤成省略号 */
  flex: 0 0 auto;
  min-width: 0;
}

.time-display {
  /* 以卡片宽度等比缩放，宽屏时尽量撑满左侧空间，窄时自动缩小，永不溢出 */
  font-size: calc(clamp(1.5rem, 15cqw, 4.6rem) * var(--card-font-scale, 1));
  font-weight: 500;
  line-height: 1.05;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.seconds-text {
  font-size: 0.5em;
  margin-left: 3px;
  opacity: 0.7;
  font-variant-numeric: tabular-nums;
}

.ampm-text {
  font-size: 0.36em;
  margin-left: 5px;
  opacity: 0.7;
}

.date-line {
  font-size: calc(clamp(var(--fs-xs), 3.4cqw, var(--fs-base)) * var(--card-font-scale, 1));
  opacity: 0.75;
  margin-top: 10px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 小圆形角标：上方图标、下方时间 */
.tool-badges {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: flex-end;
  margin-top: 8px;
}

.tool-badge {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  padding: 0;
  cursor: pointer;
  /* 11px 数字角标：亮色 primary 在 12% 品牌浅底上只有 3.00，改用加深档 4.72 */
  color: var(--brand-text);
  border: 1px solid rgba(var(--v-theme-primary), 0.45);
  background: rgba(var(--v-theme-primary), 0.12);
  transition:
    transform 0.2s ease,
    background-color 0.2s ease;
}

.tool-badge:hover {
  transform: scale(1.08);
  background: rgba(var(--v-theme-primary), 0.2);
}

.tool-badge.is-urgent {
  /* 亮色 warning(#e08a00) 在 14% 浅底上只有 2.36，加深档 4.68 */
  color: var(--warning-text);
  border-color: rgba(var(--v-theme-warning), 0.5);
  background: rgba(var(--v-theme-warning), 0.14);
}

.tool-badge.is-stopwatch {
  /* 亮色 info(#2f7fd1) 在 12% 浅底上只有 3.49，加深档 4.50 */
  color: var(--info-text);
  border-color: rgba(var(--v-theme-info), 0.45);
  background: rgba(var(--v-theme-info), 0.12);
}

.tool-badge-time {
  font-size: var(--fs-2xs);
  font-weight: 700;
  line-height: 1;
  letter-spacing: 0.01em;
}

.school-block {
  /* 仍是弹性列：宽屏铺满，窄屏时被压缩（进度条随之变短） */
  flex: 1 1 auto;
  width: 40cqw;
  max-width: 60%;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  min-width: 0;
}

.school-label {
  /* 最小 11px：原来在窄卡上会缩到 9.6px，几乎读不清 */
  font-size: clamp(var(--fs-2xs), 2.8cqw, var(--fs-sm));
  opacity: 0.65;
  white-space: nowrap;
}

.school-countdown {
  font-size: calc(clamp(var(--fs-base), 4.6cqw, var(--fs-2xl)) * var(--card-font-scale, 1));
  font-weight: 700;
  line-height: 1.2;
  white-space: nowrap;
  margin-top: 2px;
}

.school-progress {
  width: 100%;
  margin-top: 8px;
}

.school-meta {
  display: flex;
  justify-content: space-between;
  width: 100%;
  margin-top: 4px;
  /* 进度条两侧的起止时间：原先会缩到 9px，放到 11px 保底 */
  font-size: clamp(var(--fs-2xs), 2.4cqw, var(--fs-xs));
  opacity: 0.6;
  font-variant-numeric: tabular-nums;
}

.school-meta span {
  white-space: nowrap;
}

.school-bell-hint {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: clamp(var(--fs-2xs), 2.1cqw, var(--fs-xs));
  color: rgba(var(--v-theme-warning), 0.9);
  opacity: 0.9;
}

.rotate-empty-panel {
  width: 100%;
  min-height: 104px;
}

.rotate-panel {
  width: 100%;
  /* 三种面板高度不同，固定最小高度避免每次轮换把整张卡片撑高/压扁 */
  min-height: 104px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  justify-content: center;
  min-width: 0;
}

.rotate-label {
  display: flex;
  align-items: center;
  gap: 4px;
}

.countdown-panel {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  min-width: 0;
}

.countdown-name {
  max-width: 100%;
  margin-top: 2px;
  font-size: calc(clamp(var(--fs-sm), 3.2cqw, var(--fs-lg)) * var(--card-font-scale, 1));
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.countdown-unit {
  margin-left: 4px;
  font-size: 0.45em;
  opacity: 0.7;
}

.school-countdown.is-today {
  color: rgb(var(--v-theme-primary));
}

.school-countdown.is-past {
  opacity: 0.55;
}

.countdown-date {
  margin-top: 2px;
  font-size: clamp(var(--fs-2xs), 2.4cqw, var(--fs-xs));
  opacity: 0.65;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.countdown-source {
  /* 单行来源标签：school-meta 默认两端对齐会把唯一子项挤到左侧 */
  justify-content: flex-end;
  text-align: right;
  opacity: 0.55;
}

.rotate-panel-enter-active,
.rotate-panel-leave-active {
  transition:
    opacity 0.22s ease,
    transform 0.22s ease;
}

.rotate-panel-enter-from,
.rotate-panel-leave-to {
  opacity: 0;
  transform: translateY(4px);
}


/* 卡片偏窄时改为上下堆叠：
   第一板块（时间 / 日期）放大，第二板块（距离放学）缩小，突出主体信息 */
@container (max-width: 360px) {
  .card-body {
    gap: 10px;
    padding: 18px 20px;
  }

  .time-row {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }

  /* —— 第一板块：放大 —— */
  .time-display {
    font-size: calc(clamp(2.2rem, 26cqw, 3.6rem) * var(--card-font-scale, 1));
    line-height: 1;
  }

  .date-line {
    margin-top: 6px;
    font-size: calc(clamp(var(--fs-sm), 4cqw, var(--fs-lg)) * var(--card-font-scale, 1));
    font-weight: 500;
    opacity: 0.82;
  }

  .tool-badges {
    justify-content: flex-end;
    margin-top: 6px;
  }

  .time-left {
    flex: 1 1 auto;
  }

  /* —— 第二板块：缩小 —— */
  .school-block {
    width: 100%;
    max-width: none;
    align-items: stretch;
  }

  .school-label {
    font-size: var(--fs-2xs);
    letter-spacing: 0.02em;
  }

  .school-countdown {
    font-size: calc(var(--fs-base) * var(--card-font-scale, 1));
    font-weight: 600;
    margin-top: 0;
  }

  .school-progress {
    margin-top: 5px;
  }

  .school-meta {
    font-size: var(--fs-2xs);
    margin-top: 2px;
  }

  .rotate-panel,
  .countdown-panel {
    align-items: stretch;
  }

}
</style>
