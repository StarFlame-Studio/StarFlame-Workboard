<template>
  <v-chip
    v-if="data"
    class="weather-chip"
    :prepend-icon="look.icon"
    size="small"
    :title="tooltip"
    variant="tonal"
    @click="refresh"
  >
    {{ data.temp }}° {{ data.text }}
  </v-chip>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { getData } from '@/lib/api'
import { weatherLook, type WeatherNow } from '@/lib/weather'

/** 默认北京；以后要按班级城市切换的话，改这里或由设置注入即可 */
const LOCATION = '101010100'
/** 与后端 30 分钟缓存错开：前端 15 分钟刷一次，既有新鲜度又不会多打上游 */
const REFRESH_MS = 15 * 60 * 1000

const data = ref<WeatherNow | null>(null)
let timer: number | undefined

const look = computed(() => weatherLook(data.value?.icon ?? '', false))
const tooltip = computed(() => {
  if (!data.value) return '天气'
  return [data.value.windDir, data.value.humidity ? '湿度 ' + data.value.humidity + '%' : ''].filter(Boolean).join(' · ')
})

async function refresh(): Promise<void> {
  try {
    data.value = await getData<WeatherNow>('/weather/now', { location: LOCATION })
  } catch {
    // 本地模式 / 离线 / 上游不可用时整块隐藏，天气不影响看板可用性
  }
}

onMounted(() => {
  void refresh()
  timer = window.setInterval(() => void refresh(), REFRESH_MS)
})

onBeforeUnmount(() => {
  if (timer !== undefined) window.clearInterval(timer)
})
</script>

<style scoped>
.weather-chip {
  cursor: pointer;
  max-width: 180px;
}
</style>
