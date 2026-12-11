<template>
  <v-chip
    v-if="data"
    class="weather-chip"
    size="small"
    :title="tooltip"
    variant="tonal"
    @click="openWeatherSettings"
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
import { fetchWeather } from '@/lib/weatherRequests'
import { weatherLook, type WeatherNow } from '@/lib/weather'
import { useWeatherLocation } from '@/lib/useWeatherLocation'
import { locationLabel, watchWeatherLocationChanges } from '@/lib/weatherLocation'
import { navigateWithQuery } from '@/lib/nav'
import { startWeatherAutoRefresh } from '@/lib/weatherAutoRefresh'
import WeatherIcon from '@/components/WeatherIcon.vue'

/** 点胶囊进设置-天气页，方便直接改地区 */
function openWeatherSettings(): void {
  navigateWithQuery('settings', { tab: 'weather' })
}

const loc = useWeatherLocation()
const data = ref<WeatherNow | null>(null)
let stopAutoRefresh: (() => void) | undefined
let lastLocationId = ''
let loading = false
/** 正在请求的地区：用来判断「加载中又换了地区」的新请求要不要补一次 */
let inFlightId = ''
/** 加载期间等到了新地区，本次结束后立刻按新地区再取一次 */
let pendingReload = false
let stopLocationWatch: (() => void) | undefined

const look = computed(() => weatherLook(data.value?.icon ?? '', false))
const tooltip = computed(() => {
  if (!data.value) return '点击打开天气设置'
  return [
    locationLabel(loc.location.value),
    data.value.windDir,
    data.value.humidity ? '湿度 ' + data.value.humidity + '%' : '',
    loc.hint.value,
    '点击打开天气设置',
  ]
    .filter(Boolean)
    .join(' · ')
})

async function refresh(force = false, fresh = false): Promise<boolean> {
  const id = loc.location.value.id
  if (loading) {
    // 正在取的是旧地区：记一笔，等这次结束后立刻按新地区再取，别让看板停在旧城市
    if (id !== inFlightId) pendingReload = true
    return false
  }
  if (!force && id === lastLocationId) return false
  loading = true
  inFlightId = id
  try {
    const params = fresh ? { location: id, fresh: 1 } : { location: id }
    const result = await fetchWeather<WeatherNow>('/weather/now', params)
    data.value = result
    lastLocationId = id
    return true
  } catch {
    // 本地模式 / 离线 / 上游不可用时整块隐藏，天气不影响看板可用性
    return false
  } finally {
    loading = false
    inFlightId = ''
    if (pendingReload) {
      pendingReload = false
      void refresh(true, fresh)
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

// 用户在设置页改地区后，事件会让看板上的胶囊立刻换城市
watch(() => loc.location.value.id, () => void refresh())

onMounted(async () => {
  await loc.resolve()
  await refresh(true)
  stopLocationWatch = watchWeatherLocationChanges(onLocationChanged)
  stopAutoRefresh = startWeatherAutoRefresh((fresh) => refresh(true, fresh))
})

onBeforeUnmount(() => {
  stopAutoRefresh?.()
  stopLocationWatch?.()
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
