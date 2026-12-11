<!--
  多日天气卡片（组件库功能卡）。

  上半部分展示今天：天气图标、温度区间、空气质量、风向风级；
  下半部分只列往后三天（图标 + 温度区间），用格子铺开，高度可控。
  数据来自后端 /weather/forecast 与 /weather/air，和天气胶囊共用地区设置。
-->
<template>
  <v-card
    border
    class="weather-card glow-track weather-card--link"
    elevation="2"
    rounded="xl"
    role="link"
    tabindex="0"
    @click="openWeatherSettings"
    @keydown.enter="openWeatherSettings"
  >
    <LiquidGlass />
    <v-card-title class="weather-head">
      <v-icon class="mr-2" color="primary" size="small">mdi-weather-partly-cloudy</v-icon>
      <span class="weather-name">多日天气</span>
      <v-spacer />
      <span class="weather-city">{{ city }}</span>
    </v-card-title>

    <v-card-text v-if="today" class="weather-body">
      <div class="today">
        <WeatherIcon class="today-icon" :icon="todayLook.icon" size="1em" />
        <div class="today-main">
          <div class="today-temp num">
            {{ today.tempMin }}°<span class="sep">~</span>{{ today.tempMax }}°
          </div>
          <div class="today-text">{{ today.textDay }}</div>
        </div>
        <div class="today-side">
          <v-chip v-if="air" :color="aqiColor(air.category)" size="small" variant="tonal">
            {{ air.category }} {{ air.aqi }}
          </v-chip>
          <div class="wind">
            <v-icon size="14">mdi-weather-windy</v-icon>
            <span>{{ today.windDirDay }} {{ today.windScaleDay }} 级</span>
          </div>
        </div>
      </div>

      <v-divider class="weather-divider" />

      <div class="days">
        <div v-for="day in nextDays" :key="day.date" class="day">
          <div class="day-name">{{ weekday(day.date) }}</div>
          <WeatherIcon class="day-icon" :icon="weatherLook(day.iconDay).icon" size="1em" />
          <div class="day-temp num">{{ day.tempMin }}° / {{ day.tempMax }}°</div>
        </div>
      </div>
    </v-card-text>
    <v-card-text v-else class="weather-empty">{{ failed ? '天气暂不可用' : '天气加载中…' }}</v-card-text>
  </v-card>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { fetchWeather } from '@/lib/weatherRequests'
import LiquidGlass from '@/components/ui/LiquidGlass.vue'
import { aqiColor, weatherLook, type WeatherAir, type WeatherDaily } from '@/lib/weather'
import { useWeatherLocation } from '@/lib/useWeatherLocation'
import { locationLabel, watchWeatherLocationChanges } from '@/lib/weatherLocation'
import { navigateWithQuery } from '@/lib/nav'
import WeatherIcon from '@/components/WeatherIcon.vue'

/** 点卡片进设置-天气页，方便直接改地区 */
function openWeatherSettings(): void {
  navigateWithQuery('settings', { tab: 'weather' })
}

/** 后端同一地区 60 分钟内只打一次上游；前端 15 分钟刷一次只是读服务端缓存 */
const REFRESH_MS = 15 * 60 * 1000

const loc = useWeatherLocation()
const daily = ref<WeatherDaily[]>([])
const air = ref<WeatherAir | null>(null)
const failed = ref(false)
let timer: number | undefined
let lastLocationId = ''
let loading = false
/** 正在请求的地区：用来判断「加载中又换了地区」的新请求要不要补一次 */
let inFlightId = ''
/** 加载期间等到了新地区，本次结束后立刻按新地区再取一次 */
let pendingReload = false
let stopLocationWatch: (() => void) | undefined

const city = computed(() => {
  const value = loc.location.value
  return [value.adm2, value.name].filter(Boolean).join(' ') || locationLabel(value)
})

const today = computed<WeatherDaily | null>(() => daily.value[0] ?? null)
const nextDays = computed(() => daily.value.slice(1, 4))
const todayLook = computed(() => weatherLook(today.value?.iconDay ?? '', false))

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function weekday(date: string): string {
  const parsed = new Date(date + 'T00:00:00')
  return Number.isNaN(parsed.getTime()) ? date.slice(5) : WEEKDAYS[parsed.getDay()]
}

async function refresh(force = false): Promise<void> {
  const id = loc.location.value.id
  if (loading) {
    // 正在取的是旧地区：记一笔，等这次结束后立刻按新地区再取，别让看板停在旧城市
    if (id !== inFlightId) pendingReload = true
    return
  }
  if (!force && id === lastLocationId) return
  loading = true
  inFlightId = id
  try {
    const [forecastResult, airResult] = await Promise.allSettled([
      fetchWeather<WeatherDaily[]>('/weather/forecast', { location: id, days: 4 }),
      fetchWeather<WeatherAir>('/weather/air', { location: id }),
    ])
    if (forecastResult.status === 'fulfilled') {
      daily.value = forecastResult.value
      lastLocationId = id
      failed.value = false
    } else {
      failed.value = daily.value.length === 0
    }
    air.value = airResult.status === 'fulfilled' ? airResult.value : null
  } finally {
    loading = false
    inFlightId = ''
    if (pendingReload) {
      pendingReload = false
      void refresh(true)
    }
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

watch(() => loc.location.value.id, () => void refresh())

onMounted(async () => {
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
.weather-card {
  container-type: inline-size;
  overflow: hidden;
}

/* 整卡可点：进设置-天气页改地区 */
.weather-card--link {
  cursor: pointer;
}

.weather-head {
  padding: 12px 16px 0 !important;
  font-size: var(--fs-lg);
  font-weight: 700;
}

.weather-name {
  white-space: nowrap;
}

.weather-city {
  max-width: 46%;
  overflow: hidden;
  color: var(--text-3);
  font-size: var(--fs-sm);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.weather-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 8px 16px 16px !important;
}

.today {
  display: flex;
  align-items: center;
  gap: 12px;
}

.today-icon {
  font-size: calc(clamp(34px, 14cqw, 52px) * var(--card-font-scale, 1));
}

.today-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.today-temp {
  font-size: calc(clamp(24px, 9cqw, 38px) * var(--card-font-scale, 1));
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1.1;
  white-space: nowrap;
}

.sep {
  margin: 0 4px;
  color: var(--text-3);
}

.today-text {
  color: var(--text-2);
  font-size: calc(var(--fs-sm) * var(--card-font-scale, 1));
}

.today-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  margin-left: auto;
}

.wind {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--text-3);
  font-size: calc(11px * var(--card-font-scale, 1));
  white-space: nowrap;
}

.weather-divider {
  margin: 2px 0;
}

.days {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}

.day {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 6px 0;
  background: rgba(var(--v-theme-on-surface), 0.04);
  border-radius: 12px;
}

.day-name {
  color: var(--text-3);
  font-size: calc(11px * var(--card-font-scale, 1));
}

.day-icon {
  font-size: calc(clamp(22px, 8cqw, 30px) * var(--card-font-scale, 1));
}

.day-temp {
  font-size: calc(12px * var(--card-font-scale, 1));
  font-weight: 600;
  white-space: nowrap;
}

.weather-empty {
  padding: 16px !important;
  color: var(--text-3);
  font-size: var(--fs-sm);
}
</style>
