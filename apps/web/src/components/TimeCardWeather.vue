<!--
  时间卡片右半部分的紧凑实时天气面板。
  数据与「实时天气」功能卡共用同一套接口（/weather/now 与 /weather/air）。
-->
<template>
  <div class="tc-weather">
    <div class="tc-weather-label">
      <v-icon size="12">mdi-weather-sunny</v-icon>
      <span>实时天气</span>
      <span class="tc-weather-city">{{ city }}</span>
    </div>

    <template v-if="now">
      <div class="tc-weather-main">
        <WeatherIcon class="tc-weather-icon" :icon="look.icon" size="1em" />
        <div class="tc-weather-temp num">{{ now.temp }}°</div>
        <div class="tc-weather-side">
          <div class="tc-weather-text">{{ now.text }}</div>
          <v-chip v-if="air" :color="aqiColor(air.category)" size="x-small" variant="tonal">
            {{ air.category }} {{ air.aqi }}
          </v-chip>
        </div>
      </div>
      <div class="tc-weather-meta">
        <span>{{ windText }}</span>
        <span>数据来自和风天气</span>
      </div>
    </template>
    <div v-else class="tc-weather-empty">{{ failed ? '天气暂不可用' : '天气加载中…' }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { fetchWeather } from '@/lib/weatherRequests'
import { aqiColor, weatherLook, type WeatherAir, type WeatherNow } from '@/lib/weather'
import { useWeatherLocation } from '@/lib/useWeatherLocation'
import { locationLabel, watchWeatherLocationChanges } from '@/lib/weatherLocation'
import { startWeatherAutoRefresh } from '@/lib/weatherAutoRefresh'
import WeatherIcon from '@/components/WeatherIcon.vue'

const loc = useWeatherLocation()
const now = ref<WeatherNow | null>(null)
const air = ref<WeatherAir | null>(null)
const failed = ref(false)
let stopAutoRefresh: (() => void) | undefined
let stopLocationWatch: (() => void) | undefined
let loading = false
let lastLocationId = ''
let inFlightId = ''
let pendingReload = false
let started = false
let disposed = false

const city = computed(() => {
  const value = loc.location.value
  return [value.adm2, value.name].filter(Boolean).join(' ') || locationLabel(value)
})

const look = computed(() => weatherLook(now.value?.icon ?? '', false))
const windText = computed(() => (now.value ? now.value.windDir : ''))

async function refresh(force = false, fresh = false): Promise<boolean> {
  const id = loc.location.value.id
  if (loading) {
    if (id !== inFlightId) pendingReload = true
    return false
  }
  if (!force && id === lastLocationId) return false
  loading = true
  inFlightId = id
  try {
    const params = fresh ? { location: id, fresh: 1 } : { location: id }
    const [nowResult, airResult] = await Promise.allSettled([
      fetchWeather<WeatherNow>('/weather/now', params),
      fetchWeather<WeatherAir>('/weather/air', params),
    ])
    if (nowResult.status === 'fulfilled') {
      now.value = nowResult.value
      lastLocationId = id
      failed.value = false
    } else {
      failed.value = now.value === null
    }
    air.value = airResult.status === 'fulfilled' ? airResult.value : null
    return nowResult.status === 'fulfilled'
  } finally {
    loading = false
    inFlightId = ''
    if (pendingReload) {
      pendingReload = false
      void refresh(true, fresh)
    }
  }
}

function onLocationChanged(): void {
  const saved = loc.refreshFromStorage()
  if (saved) void refresh(true)
}

watch(
  () => loc.location.value.id,
  () => {
    if (started && !disposed) void refresh(true)
  },
)

onMounted(async () => {
  await loc.resolve()
  if (disposed) return
  started = true
  await refresh(true)
  if (disposed) return
  stopLocationWatch = watchWeatherLocationChanges(onLocationChanged)
  stopAutoRefresh = startWeatherAutoRefresh((fresh) => refresh(true, fresh))
})

onBeforeUnmount(() => {
  disposed = true
  stopAutoRefresh?.()
  stopLocationWatch?.()
})
</script>

<style scoped>
.tc-weather {
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}

.tc-weather-label {
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  font-size: clamp(var(--fs-2xs), 2.8cqw, var(--fs-sm));
  opacity: 0.65;
  white-space: nowrap;
}

.tc-weather-city {
  margin-left: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tc-weather-main {
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  margin-top: 2px;
}

.tc-weather-icon {
  flex: 0 0 auto;
  font-size: clamp(var(--fs-xl), 5cqw, 2.2rem);
  color: rgb(var(--v-theme-primary));
}

.tc-weather-temp {
  font-size: calc(clamp(var(--fs-base), 4.6cqw, var(--fs-2xl)) * var(--card-font-scale, 1));
  font-weight: 700;
  line-height: 1.2;
  white-space: nowrap;
}

.tc-weather-side {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-width: 0;
}

.tc-weather-text {
  font-size: clamp(var(--fs-xs), 2.6cqw, var(--fs-sm));
  white-space: nowrap;
}

.tc-weather-meta {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  width: 100%;
  margin-top: 2px;
  font-size: clamp(var(--fs-2xs), 2.4cqw, var(--fs-xs));
  opacity: 0.6;
  white-space: nowrap;
}

.tc-weather-empty {
  margin-top: 2px;
  font-size: clamp(var(--fs-2xs), 2.8cqw, var(--fs-sm));
  opacity: 0.65;
}

@container (max-width: 360px) {
  .tc-weather {
    align-items: stretch;
  }

  .tc-weather-meta {
    justify-content: flex-start;
  }
}
</style>
