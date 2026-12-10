<template>
  <svg
    class="weather-icon"
    :class="props.class"
    :width="sizePx"
    :height="sizePx"
    viewBox="0 0 24 24"
    aria-hidden="true"
    focusable="false"
  >
    <path :d="path" fill="currentColor" />
  </svg>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { WEATHER_ICON_PATHS } from '@/lib/weatherIconPaths'

/**
 * 天气图标统一用内联 SVG 渲染，不再依赖 MDI 图标字体的码位。
 * 图标字体在桌面端旧渲染包 / 缓存不同步时可能把某个码位画成别的字形，
 * 天气图标是动态数据驱动的，必须保证「雾就是雾」。
 */
const props = withDefaults(
  defineProps<{
    icon: string
    /** 边长（px），默认跟随字号 */
    size?: number | string
    class?: string
  }>(),
  { size: 16 },
)

const sizePx = computed(() => {
  const n = Number(props.size)
  return Number.isFinite(n) ? `${n}px` : String(props.size)
})

const path = computed(
  () => WEATHER_ICON_PATHS[props.icon] ?? WEATHER_ICON_PATHS['mdi-weather-cloudy'] ?? '',
)
</script>

<style scoped>
.weather-icon {
  display: inline-block;
  flex: none;
  vertical-align: middle;
}
</style>
