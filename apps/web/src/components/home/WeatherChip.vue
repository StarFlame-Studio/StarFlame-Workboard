<template>
  <v-chip
    v-if="data"
    class="weather-chip"
    size="small"
    :title="tooltip"
    variant="tonal"
    @click="refresh(true)"
  >
    <WeatherIcon class="mr-1" :icon="look.icon" :size="13" />
    <span>{{ data.temp }}° {{ data.text }}</span>
    <v-tooltip v-if="loc.hint.value" location="bottom" :text="loc.hint.value">
      <template #activator="{ props }">
        <v-icon v-bind="props" class="weather-hint ml-1" icon="mdi-crosshairs-question" size="x-small" />
      </template>
    </v-tooltip>
  </v-chip>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { getDataExternal } from '@/lib/api'
import { weatherLook, type WeatherNow } from '@/lib/weather'
import { useWeatherLocation } from '@/lib/useWeatherLocation'
import { WEATHER_LOCATION_EVENT, locationLabel } from '@/lib/weatherLocation'
import WeatherIcon from '@/components/WeatherIcon.vue'

/** 与后端 30 分钟缓存错开：前端 15 分钟刷一次，既有新鲜度又不会多打上游 */
const REFRESH_MS = 15 * 60 * 1000

const loc = useWeatherLocation()
const data = ref<WeatherNow | null>(null)
let timer: number | undefined
let lastLocationId = ''
let loading = false

const look = computed(() => weatherLook(data.value?.icon ?? '', false))
const tooltip = computed(() => {
  if (!data.value) return '天气'
  return [
    locationLabel(loc.location.value),
    data.value.windDir,
    data.value.humidity ? '湿度 ' + data.value.humidity + '%' : '',
    loc.hint.value,
  ]
    .filter(Boolean)
    .join(' · ')
})

async function refresh(force = false): Promise<void> {
  const id = loc.location.value.id
  if (loading) return
  if (!force && id === lastLocationId) return
  loading = true
  try {
    const result = await getDataExternal<WeatherNow>('/weather/now', { location: id })
    data.value = result
    lastLocationId = id
  } catch {
    // 本地模式 / 离线 / 上游不可用时整块隐藏，天气不影响看板可用性
  } finally {
    loading = false
  }
}

function onLocationChanged(): void {
  void refresh(true)
}

// 用户在设置页改地区后，事件会让看板上的胶囊立刻换城市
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
.weather-chip {
  cursor: pointer;
  max-width: 200px;
}

.weather-hint {
  opacity: 0.7;
}
</style>
