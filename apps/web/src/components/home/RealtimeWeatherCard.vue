<!--
  实时天气卡片（组件库功能卡）。

  上半部分：当前图标的天气图标、温度、空气质量、风向风速；
  下半部分：未来五小时的图标和温度，一格一小时。
  数据来自后端 /weather/now、/weather/hourly 与 /weather/air。
-->
<template>
  <v-card border class="weather-card glow-track" elevation="2" rounded="xl">
    <LiquidGlass />
    <v-card-title class="weather-head">
      <v-icon class="mr-2" color="primary" size="small">mdi-weather-sunny</v-icon>
      <span class="weather-name">实时天气</span>
      <v-spacer />
      <span class="weather-city">{{ city }}</span>
    </v-card-title>

    <v-card-text v-if="now" class="weather-body">
      <div class="now">
        <WeatherIcon class="now-icon" :icon="look.icon" size="1em" />
        <div class="now-main">
          <div class="now-temp num">{{ now.temp }}°</div>
          <div class="now-text">{{ now.text }}</div>
        </div>
        <div class="now-side">
          <v-chip v-if="air" :color="aqiColor(air.category)" size="small" variant="tonal">
            {{ air.category }} {{ air.aqi }}
          </v-chip>
          <div class="wind">
            <v-icon size="14">mdi-weather-windy</v-icon>
            <span>{{ windText }}</span>
          </div>
        </div>
      </div>

      <v-divider class="weather-divider" />

      <div class="hours">
        <div v-for="hour in hours" :key="hour.time" class="hour">
          <div class="hour-time">{{ hourLabel(hour.time) }}</div>
          <WeatherIcon class="hour-icon" :icon="weatherLook(hour.icon).icon" size="1em" />
          <div class="hour-temp num">{{ hour.temp }}°</div>
        </div>
      </div>
    </v-card-text>
    <v-card-text v-else class="weather-empty">{{ failed ? '天气暂不可用' : '天气加载中…' }}</v-card-text>
  </v-card>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { getDataExternal } from '@/lib/api'
import LiquidGlass from '@/components/ui/LiquidGlass.vue'
import {
  aqiColor,
  weatherLook,
  type WeatherAir,
  type WeatherHourly,
  type WeatherNow,
} from '@/lib/weather'
import { useWeatherLocation } from '@/lib/useWeatherLocation'
import { WEATHER_LOCATION_EVENT, locationLabel } from '@/lib/weatherLocation'
import WeatherIcon from '@/components/WeatherIcon.vue'

/** 与后端 30 分钟缓存错开：前端 15 分钟刷一次 */
const REFRESH_MS = 15 * 60 * 1000

const loc = useWeatherLocation()
const now = ref<WeatherNow | null>(null)
const hours = ref<WeatherHourly[]>([])
const air = ref<WeatherAir | null>(null)
const failed = ref(false)
let timer: number | undefined
let lastLocationId = ''
let loading = false

const city = computed(() => {
  const value = loc.location.value
  return [value.adm2, value.name].filter(Boolean).join(' ') || locationLabel(value)
})

const look = computed(() => weatherLook(now.value?.icon ?? '', false))
const windText = computed(() => {
  if (!now.value) return ''
  const speed = hours.value[0]?.windSpeed
  return [now.value.windDir, speed ? speed + 'km/h' : ''].filter(Boolean).join(' ')
})

function hourLabel(time: string): string {
  // 和风返回 2026-12-10T08:00+08:00
  const match = /T(\d{2}):/.exec(time)
  return match ? match[1] + '时' : time
}

async function refresh(force = false): Promise<void> {
  const id = loc.location.value.id
  if (loading) return
  if (!force && id === lastLocationId) return
  loading = true
  try {
    const [nowResult, hourlyResult, airResult] = await Promise.allSettled([
      getDataExternal<WeatherNow>('/weather/now', { location: id }),
      getDataExternal<WeatherHourly[]>('/weather/hourly', { location: id, hours: 5 }),
      getDataExternal<WeatherAir>('/weather/air', { location: id }),
    ])
    if (nowResult.status === 'fulfilled') {
      now.value = nowResult.value
      lastLocationId = id
      failed.value = false
    } else {
      failed.value = now.value === null
    }
    hours.value = hourlyResult.status === 'fulfilled' ? hourlyResult.value : []
    air.value = airResult.status === 'fulfilled' ? airResult.value : null
  } finally {
    loading = false
  }
}

function onLocationChanged(): void {
  void refresh(true)
}

watch(() => loc.location.value.id, () => void refresh())

onMounted(async () => {
  await loc.resolve()
  await refresh(true)
  window.addEventListener(WEATHER_LOCATION_EVENT, onLocationChanged)
  timer = window.setInterval(() => void refresh(true), REFRESH_MS)
})

onBeforeUnmount(() => {
  if (timer !== undefined) window.clearInterval(timer)
  window.removeEventListener(WEATHER_LOCATION_EVENT, onLocationChanged)
})
</script>

<style scoped>
.weather-card {
  container-type: inline-size;
  overflow: hidden;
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

.now {
  display: flex;
  align-items: center;
  gap: 12px;
}

.now-icon {
  font-size: calc(clamp(34px, 14cqw, 52px) * var(--card-font-scale, 1));
}

.now-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.now-temp {
  font-size: calc(clamp(28px, 11cqw, 44px) * var(--card-font-scale, 1));
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1.1;
}

.now-text {
  color: var(--text-2);
  font-size: calc(var(--fs-sm) * var(--card-font-scale, 1));
}

.now-side {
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

.hours {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 6px;
}

.hour {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 6px 0;
  background: rgba(var(--v-theme-on-surface), 0.04);
  border-radius: 12px;
}

.hour-time {
  color: var(--text-3);
  font-size: calc(10px * var(--card-font-scale, 1));
  white-space: nowrap;
}

.hour-icon {
  font-size: calc(clamp(20px, 7cqw, 28px) * var(--card-font-scale, 1));
}

.hour-temp {
  font-size: calc(12px * var(--card-font-scale, 1));
  font-weight: 600;
}

.weather-empty {
  padding: 16px !important;
  color: var(--text-3);
  font-size: var(--fs-sm);
}
</style>
