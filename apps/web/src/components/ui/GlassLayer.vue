<!--
  卡片玻璃层：宿主加 class="has-glass"，内部放一个 <GlassLayer />。
  圆角在挂载时量宿主实际 border-radius，尺寸变化重新量。
-->
<template>
  <span v-if="active" ref="hostRef" aria-hidden="true" class="glass-layer">
    <!-- 共享渲染器模式下只画高光装饰层；折射由背后的共享画布统一绘制 -->
    <GlassSurface
      :decor-only="useShared"
      :backdrop="backdropElement"
      :backdrop-tint="tint"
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
      :renderer="cardRenderer"
      :saturation="cfg.saturation"
      :x-channel="cfg.xChannel"
      :y-channel="cfg.yChannel"
      width="100%"
    />
  </span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import GlassSurface from './GlassSurface.vue'
import { cardThemeMode } from '@/lib/cardTheme'
import { glassBackdrop, glassBackdropTint, liquidGlassConfig } from '@/lib/liquidGlass'
import { registerGlass, requestRedraw, sceneFailed } from '@/lib/glassScene'

const active = computed(() => cardThemeMode.value === 'liquid')
/**
 * 走共享渲染器：整块看板一个 WebGL 上下文。
 * 之前是每张卡一个 canvas，一屏二十多张会超过浏览器上限（约 16 个），
 * 后建的全部失败并退回 SVG —— 那才是卡顿的真正原因。
 */
const useShared = computed(
  () => active.value && Boolean(glassBackdrop.value) && !sceneFailed.value,
)
const cfg = computed(() => liquidGlassConfig.value)
/** 共享渲染失败后必须走 SVG：否则 renderer='auto' 会按 backdrop 重新给每张卡建 WebGL 上下文 */
const cardRenderer = computed(() => (sceneFailed.value ? 'svg' : cfg.value.renderer))
const backdropElement = computed(() => glassBackdrop.value)
/** 背景遮罩暗度：WebGL 采样纯背景图后按它压暗，卡片才不会比周围背景亮 */
const tint = computed(() => glassBackdropTint.value)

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

/** 共享渲染器下，把宿主卡片登记进去；圆角变化时重新登记（很便宜） */
let unregister: (() => void) | null = null
function syncRegistration(): void {
  unregister?.()
  unregister = null
  if (!useShared.value) return
  const host = hostRef.value?.parentElement
  if (host) unregister = registerGlass(host, radius.value)
}

onMounted(() => {
  measure()
  const host = hostRef.value?.parentElement
  if (host && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => {
      measure()
      requestRedraw()
    })
    observer.observe(host)
  }
  syncRegistration()
})

watch([useShared, radius], () => syncRegistration(), { flush: 'post' })

onBeforeUnmount(() => {
  unregister?.()
  unregister = null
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
