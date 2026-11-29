<!--
  卡片玻璃层：把 GlassSurface 铺在宿主卡片里当背景层。

  用法：宿主（v-card / article / div）加 class="has-glass"，并在内部放一个 <GlassLayer />。
  宿主在液态玻璃主题下必须保持透明（见 styles/liquid-glass.scss），
  否则会挡住折射层采样到的背后画面，什么效果都看不到。

  圆角不写死：挂载时量一次宿主计算后的 border-radius，尺寸变化时再量，
  这样各种 rounded 令牌与胶囊都能对齐，SVG 位移贴图的圆角也一致。
-->
<template>
  <span v-if="active" ref="hostRef" aria-hidden="true" class="glass-layer">
    <GlassSurface
      :backdrop="backdropElement"
      :background-opacity="cfg.backgroundOpacity"
      :border-radius="radius"
      :blue-offset="cfg.blueOffset"
      class="glass-layer__surface"
      :displace="cfg.displace"
      :distortion-scale="cfg.distortionScale"
      :edge-bend="cfg.edgeBend"
      :green-offset="cfg.greenOffset"
      height="100%"
      :red-offset="cfg.redOffset"
      :refraction="cfg.refraction"
      :renderer="cfg.renderer"
      :saturation="cfg.saturation"
      :x-channel="cfg.xChannel"
      :y-channel="cfg.yChannel"
      width="100%"
    />
  </span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import GlassSurface from './GlassSurface.vue'
import { cardThemeMode } from '@/lib/cardTheme'
import { glassBackdrop, liquidGlassConfig } from '@/lib/liquidGlass'

const active = computed(() => cardThemeMode.value === 'liquid')
const cfg = computed(() => liquidGlassConfig.value)
const backdropElement = computed(() => glassBackdrop.value)

const hostRef = ref<HTMLElement | null>(null)
/** 宿主卡片的圆角（px）：量出来再传给 GlassSurface，折射带的圆弧才对得上 */
const radius = ref(20)
let observer: ResizeObserver | null = null

function measure(): void {
  const host = hostRef.value?.parentElement
  if (!host) return
  const raw = getComputedStyle(host).borderTopLeftRadius || ''
  const px = Number.parseFloat(raw)
  if (Number.isFinite(px)) radius.value = Math.max(0, Math.round(px))
}

onMounted(() => {
  measure()
  const host = hostRef.value?.parentElement
  if (host && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => measure())
    observer.observe(host)
  }
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
})
</script>

<style scoped>
.glass-layer {
  position: absolute;
  inset: 0;
  z-index: 0;
  display: block;
  border-radius: inherit;
  overflow: hidden;
  pointer-events: none;
}

.glass-layer__surface {
  width: 100%;
  height: 100%;
}
</style>
