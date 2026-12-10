<!--
  设置-天气页顶部实况面板：
  当前天气、今日概况、近五日预报、近 24 小时预报，以及风向风速/风力与空气质量。
  数据来自后端 /weather/now、/forecast、/hourly、/air，地区与看板天气共用 useWeatherLocation。
-->
<template>
  <settings-card
    icon="mdi-weather-partly-cloudy"
    subtitle="当前地区实况、今日概况、近五日与近 24 小时预报"
    title="天气实况"
  >
    <div v-if="now || failed" class="wx-toolbar">
      <span class="text-caption text-medium-emphasis">{{ updatedText }}</span>
      <v-btn
        :loading="manualLoading"
        aria-label="刷新天气数据"
        icon="mdi-refresh"
        size="small"
        variant="text"
        @click="manualRefresh"
      />
    </div>
    <v-skeleton-loader v-if="!now && loading" class="wx-skeleton" type="list-item-avatar-three-line, list-item-two-line" />

    <v-alert v-else-if="!now && failed" class="mt-2" density="compact" type="warning" variant="tonal">
      天气数据暂时获取失败，请稍后重试；可先检查网络，或确认后端和风天气密钥是否可用。
    </v-alert>

    <template v-else-if="now">
      <!-- 当前天气 -->
      <div class="wx-now">
        <v-icon class="wx-now-icon" :icon="look.icon" />
        <div class="wx-now-main">
          <div class="wx-now-temp num">{{ now.temp }}°</div>
          <div class="wx-now-text">
            {{ now.text }}
            <span v-if="air" class="wx-aqi-inline">
              空气{{ air.category }} · AQI {{ air.aqi }}
            </span>
          </div>
        </div>
        <div class="wx-now-side">
          <v-chip :color="aqiColor(air?.category)" size="small" variant="tonal">
            {{ air ? `空气${air.category} ${air.aqi}` : '空气质量获取中' }}
          </v-chip>
          <div class="wx-wind">
            <v-icon icon="mdi-weather-windy" size="16" />
            <span>{{ windText }}</span>
          </div>
          <div class="wx-obs">{{ updatedText }}</div>
        </div>
      </div>

      <!-- 今日与关键指标 -->
      <div class="wx-metrics">
        <div class="wx-metric">
          <v-icon icon="mdi-thermometer-high" size="18" />
          <span class="wx-metric-label">体感</span>
          <span class="wx-metric-value">{{ now.feelsLike || now.temp }}°</span>
        </div>
        <div class="wx-metric">
          <v-icon icon="mdi-water-percent" size="18" />
          <span class="wx-metric-label">湿度</span>
          <span class="wx-metric-value">{{ now.humidity || '—' }}%</span>
        </div>
        <div class="wx-metric">
          <v-icon icon="mdi-weather-windy" size="18" />
          <span class="wx-metric-label">风力</span>
          <span class="wx-metric-value">{{ now.windDir }} {{ now.windScale || '—' }}级</span>
        </div>
        <div class="wx-metric">
          <v-icon icon="mdi-gauge" size="18" />
          <span class="wx-metric-label">气压</span>
          <span class="wx-metric-value">{{ now.pressure || '—' }} hPa</span>
        </div>
        <div v-if="today" class="wx-metric">
          <v-icon icon="mdi-weather-partly-cloudy" size="18" />
          <span class="wx-metric-label">今日</span>
          <span class="wx-metric-value">{{ today.tempMin }}° ~ {{ today.tempMax }}°</span>
        </div>
        <div v-if="today" class="wx-metric">
          <v-icon icon="mdi-umbrella-outline" size="18" />
          <span class="wx-metric-label">降水</span>
          <span class="wx-metric-value">{{ today.precip || '0' }} mm</span>
        </div>
        <div v-if="today" class="wx-metric">
          <v-icon icon="mdi-white-balance-sunny" size="18" />
          <span class="wx-metric-label">紫外线</span>
          <span class="wx-metric-value">{{ today.uvIndex || '—' }}</span>
        </div>
        <div v-if="today" class="wx-metric">
          <v-icon icon="mdi-weather-sunset-up" size="18" />
          <span class="wx-metric-label">日出/日落</span>
          <span class="wx-metric-value">{{ hhmm(today.sunrise) }} / {{ hhmm(today.sunset) }}</span>
        </div>
      </div>

      <!-- 近五日 -->
      <div v-if="days.length" class="wx-section">
        <div class="wx-section-title">近五日</div>
        <div class="wx-days">
          <div v-for="day in days" :key="day.date" class="wx-day">
            <span class="wx-day-date">{{ dayLabel(day.date) }}</span>
            <v-icon class="wx-day-icon" :icon="weatherLook(day.iconDay).icon" />
            <span class="wx-day-text">{{ day.textDay }}</span>
            <span class="wx-day-temp num">{{ day.tempMin }}° ~ {{ day.tempMax }}°</span>
            <span class="wx-day-wind">{{ day.windDirDay }} {{ day.windScaleDay }}级</span>
          </div>
        </div>
      </div>

      <!-- 近 24 小时 -->
      <div v-if="hours.length" class="wx-section">
        <div class="wx-section-title">近 24 小时</div>
        <div class="wx-hours">
          <div v-for="hour in hours" :key="hour.time" class="wx-hour">
            <span class="wx-hour-time">{{ hourLabel(hour.time) }}</span>
            <v-icon class="wx-hour-icon" :icon="weatherLook(hour.icon).icon" />
            <span class="wx-hour-temp num">{{ hour.temp }}°</span>
            <span class="wx-hour-wind">{{ hour.windSpeed }}km/h</span>
          </div>
        </div>
      </div>
    </template>

    <template #actions>
      <span class="text-caption text-medium-emphasis">
        地区取自下方「天气地区」设置。
      </span>
    </template>
  </settings-card>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { getDataExternal } from '@/lib/api'
import {
  aqiColor,
  weatherLook,
  type WeatherAir,
  type WeatherDaily,
  type WeatherHourly,
  type WeatherNow,
} from '@/lib/weather'
import { useWeatherLocation } from '@/lib/useWeatherLocation'
import { watchWeatherLocationChanges } from '@/lib/weatherLocation'
import SettingsCard from './SettingsCard.vue'

/** 后端同一地区 60 分钟内只打一次上游；前端 15 分钟刷一次只读服务端缓存，不额外消耗额度 */
const REFRESH_MS = 15 * 60 * 1000
const FORECAST_DAYS = 5
const FORECAST_HOURS = 24

const loc = useWeatherLocation()
const now = ref<WeatherNow | null>(null)
const days = ref<WeatherDaily[]>([])
const hours = ref<WeatherHourly[]>([])
const air = ref<WeatherAir | null>(null)
const loading = ref(false)
const failed = ref(false)
/** 手动刷新按钮自己的 loading，避免自动刷新时按钮也一直转 */
const manualLoading = ref(false)
let timer: number | undefined
let lastLocationId = ''
/** 正在请求的地区：用来判断「加载中又换了地区」的新请求要不要补一次 */
let inFlightId = ''
/** 加载期间等到了新地区，本次结束后立刻按新地区再取一次 */
let pendingReload = false
let stopLocationWatch: (() => void) | undefined

const today = computed(() => days.value[0] ?? null)
const look = computed(() => weatherLook(now.value?.icon ?? '', false))
const windText = computed(() => {
  if (!now.value) return ''
  const scale = now.value.windScale ? now.value.windScale + '级' : ''
  const speed = now.value.windSpeed ? now.value.windSpeed + 'km/h' : ''
  return [now.value.windDir, scale, speed].filter(Boolean).join(' ')
})
const updatedText = computed(() => {
  if (!now.value?.obsTime) return ''
  return '观测 ' + hhmm(now.value.obsTime)
})

function hhmm(value: string | undefined): string {
  if (!value) return '—'
  const match = /T(\d{2}):(\d{2})/.exec(value)
  if (match) return match[1] + ':' + match[2]
  const plain = /^(\d{2}):(\d{2})/.exec(value)
  return plain ? plain[1] + ':' + plain[2] : value
}

function hourLabel(time: string): string {
  // 和风返回 2026-12-10T08:00+08:00
  const match = /T(\d{2}):/.exec(time)
  return match ? match[1] + '时' : time
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function dayLabel(date: string): string {
  const todayDate = new Date()
  const dateOnly = date.slice(0, 10)
  const target = new Date(dateOnly + 'T00:00:00')
  const todayOnly = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate())
  const diff = Math.round((target.getTime() - todayOnly.getTime()) / 86_400_000)
  const week = Number.isNaN(target.getTime()) ? '' : WEEKDAYS[target.getDay()]
  if (diff === 0) return '今天 ' + dateOnly.slice(5)
  if (diff === 1) return '明天 ' + dateOnly.slice(5)
  return [week, dateOnly.slice(5)].filter(Boolean).join(' ')
}

async function refresh(force = false, extra?: Record<string, unknown>): Promise<void> {
  const id = loc.location.value.id
  if (loading.value) {
    // 正在取的是旧地区：记一笔，等这次结束后立刻按新地区再取，别让面板停在旧城市
    if (id !== inFlightId) pendingReload = true
    return
  }
  if (!force && id === lastLocationId) return
  loading.value = true
  inFlightId = id
  try {
    const [nowResult, dailyResult, hourlyResult, airResult] = await Promise.allSettled([
      getDataExternal<WeatherNow>('/weather/now', { location: id, ...extra }),
      getDataExternal<WeatherDaily[]>('/weather/forecast', { location: id, days: FORECAST_DAYS, ...extra }),
      getDataExternal<WeatherHourly[]>('/weather/hourly', { location: id, hours: FORECAST_HOURS, ...extra }),
      getDataExternal<WeatherAir>('/weather/air', { location: id, ...extra }),
    ])
    if (nowResult.status === 'fulfilled') {
      now.value = nowResult.value
      lastLocationId = id
      failed.value = false
    } else {
      failed.value = now.value === null
    }
    days.value = dailyResult.status === 'fulfilled' ? dailyResult.value.slice(0, FORECAST_DAYS) : []
    hours.value = hourlyResult.status === 'fulfilled' ? hourlyResult.value.slice(0, FORECAST_HOURS) : []
    air.value = airResult.status === 'fulfilled' ? airResult.value : null
  } finally {
    loading.value = false
    inFlightId = ''
    if (pendingReload) {
      pendingReload = false
      void refresh(true)
    }
  }
}

/**
 * 手动刷新：向本站服务器要一次数据（服务器没有缓存时才会向和风取）。
 * fresh=1 让服务器把响应标成 no-store，时间戳再绕开浏览器 HTTP 缓存。
 */
async function manualRefresh(): Promise<void> {
  if (manualLoading.value) return
  manualLoading.value = true
  try {
    await refresh(true, { fresh: 1, _: Date.now() })
  } finally {
    manualLoading.value = false
  }
}

/**
 * 地区可能变了：同页选择会派发自定义事件，其它窗口/文档改 localStorage、
 * 冻结页恢复则只会留下新的存储值，所以先重读再用新地区取数。
 */
function onLocationChanged(): void {
  const saved = loc.refreshFromStorage()
  if (saved) void refresh(true)
}

watch(
  () => loc.location.value.id,
  () => void refresh(true),
)

onMounted(async () => {
  // 关键：必须先把磁盘里保存的地区读回来。不 resolve 的话 loc.location 还是模块默认的北京，
  // 这个面板会一直展示北京天气，和上方地区标签、用户选择的城市对不上。
  await loc.resolve()
  await refresh(true)
  stopLocationWatch = watchWeatherLocationChanges(onLocationChanged)
  timer = window.setInterval(() => void refresh(true), REFRESH_MS)
})

onBeforeUnmount(() => {
  stopLocationWatch?.()
  if (timer !== undefined) window.clearInterval(timer)
})
</script>

<style scoped>
.wx-skeleton {
  background: transparent;
}

.wx-toolbar {
  align-items: center;
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  margin-bottom: 2px;
}

.wx-now {
  align-items: center;
  display: flex;
  gap: 16px;
  padding: 4px 0 12px;
}

.wx-now-icon {
  color: rgb(var(--v-theme-primary));
  font-size: 56px;
  height: 56px;
  width: 56px;
}

.wx-now-main {
  min-width: 0;
}

.wx-now-temp {
  font-size: 40px;
  font-weight: 600;
  line-height: 1.05;
}

.wx-now-text {
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 14px;
}

.wx-aqi-inline {
  margin-left: 8px;
  white-space: nowrap;
}

.wx-now-side {
  align-items: flex-end;
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-left: auto;
  text-align: right;
}

.wx-wind {
  align-items: center;
  color: rgba(var(--v-theme-on-surface), 0.75);
  display: flex;
  font-size: 13px;
  gap: 4px;
}

.wx-obs {
  color: rgba(var(--v-theme-on-surface), 0.5);
  font-size: 12px;
}

.wx-metrics {
  display: grid;
  gap: 8px;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
}

.wx-metric {
  align-items: center;
  background: rgba(var(--v-theme-on-surface), 0.04);
  border-radius: 10px;
  display: flex;
  gap: 6px;
  padding: 8px 10px;
}

.wx-metric-label {
  color: rgba(var(--v-theme-on-surface), 0.6);
  font-size: 12px;
  white-space: nowrap;
}

.wx-metric-value {
  font-size: 13px;
  margin-left: auto;
  text-align: right;
}

.wx-section {
  margin-top: 16px;
}

.wx-section-title {
  color: rgba(var(--v-theme-on-surface), 0.65);
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 6px;
}

.wx-days {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.wx-day {
  align-items: center;
  border-radius: 8px;
  display: grid;
  font-size: 13px;
  gap: 8px;
  grid-template-columns: 92px 22px minmax(56px, 1fr) 104px 96px;
  padding: 5px 6px;
}

.wx-day:nth-child(odd) {
  background: rgba(var(--v-theme-on-surface), 0.035);
}

.wx-day-date {
  color: rgba(var(--v-theme-on-surface), 0.75);
}

.wx-day-text {
  color: rgba(var(--v-theme-on-surface), 0.65);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wx-day-temp {
  text-align: right;
  white-space: nowrap;
}

.wx-day-wind {
  color: rgba(var(--v-theme-on-surface), 0.55);
  font-size: 12px;
  overflow: hidden;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wx-hours {
  display: flex;
  gap: 4px;
  overflow-x: auto;
  padding-bottom: 6px;
  scrollbar-width: thin;
}

.wx-hour {
  align-items: center;
  background: rgba(var(--v-theme-on-surface), 0.04);
  border-radius: 10px;
  display: flex;
  flex: 0 0 60px;
  flex-direction: column;
  gap: 4px;
  padding: 8px 4px;
}

.wx-hour-time {
  color: rgba(var(--v-theme-on-surface), 0.6);
  font-size: 12px;
}

.wx-hour-temp {
  font-size: 14px;
}

.wx-hour-wind {
  color: rgba(var(--v-theme-on-surface), 0.45);
  font-size: 11px;
}

@media (max-width: 520px) {
  .wx-now {
    flex-wrap: wrap;
  }

  .wx-now-side {
    align-items: flex-start;
    margin-left: 0;
    text-align: left;
  }

  .wx-day {
    grid-template-columns: 80px 20px 1fr 96px;
  }

  .wx-day-wind {
    display: none;
  }
}
</style>
