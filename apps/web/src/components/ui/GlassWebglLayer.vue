<template>
  <canvas ref="canvasRef" class="glass-webgl" aria-hidden="true" />
</template>

<script setup lang="ts">
/**
 * 液态玻璃的共享 WebGL 画布（渲染方式选 WebGL 时才挂载）。
 *
 * 画布铺满视口、压在壁纸之上、卡片之下；渲染器把「壁纸 + 模糊 + 遮罩」拍成一张纹理，
 * 再按每张卡的屏幕矩形画折射。图片加载失败或跨域无法当纹理时，
 * lib/glassWebgl.ts 会把 glassWebglActive 置回 false，卡片自动退回 SVG 路径。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { mountGlassWebgl, setGlassBackdrop } from '@/lib/glassWebgl'
import { liquidGlassConfig } from '@/lib/liquidGlassSettings'

const props = defineProps<{
  /** 壁纸地址（与 .bg-image 用的是同一个） */
  src: string
  /** 壁纸模糊半径，px（bg.blur） */
  blur: number
  /** 遮罩浓度 0~1（bg.opacity / 100） */
  tint: number
}>()

const canvasRef = ref<HTMLCanvasElement | null>(null)
let dispose: (() => void) | null = null
let image: HTMLImageElement | null = null
let requestToken = 0
let applyTimer: number | null = null

/**
 * SVG 路径里折射层还挂了一条 `blur(--lg-blur)`（设置里的「背景模糊」）。
 * WebGL 里没有这条滤镜，直接把半径叠进背景纹理的烘焙 —— 位移场是平滑的，
 * 「先模糊再位移」和「先位移再模糊」肉眼等价，但省下一整轮逐像素重采样。
 */
const backdropBlur = computed(() => Math.max(0, props.blur + liquidGlassConfig.value.backdropBlur))

function applyBackdrop(): void {
  if (!image) return
  setGlassBackdrop(image, backdropBlur.value, props.tint)
}

/** 拖滑块会连续改「背景模糊」，烘焙一张全屏纹理要十几毫秒，这里合并一下 */
function scheduleApply(): void {
  if (applyTimer !== null) window.clearTimeout(applyTimer)
  applyTimer = window.setTimeout(() => {
    applyTimer = null
    applyBackdrop()
  }, 180)
}

function loadImage(src: string): void {
  requestToken += 1
  const token = requestToken
  image = null
  setGlassBackdrop(null, 0, 0)
  if (!src) return
  const next = new Image()
  // 只有带 CORS 头的图片才能进 WebGL 纹理；失败时 onerror → 退回 SVG
  next.crossOrigin = 'anonymous'
  next.onload = () => {
    if (token !== requestToken) return
    image = next
    applyBackdrop()
  }
  next.onerror = () => {
    if (token === requestToken) setGlassBackdrop(null, 0, 0)
  }
  next.src = src
}

onMounted(() => {
  if (canvasRef.value) dispose = mountGlassWebgl(canvasRef.value)
  loadImage(props.src)
})

watch(
  () => props.src,
  (src) => loadImage(src),
)

watch([backdropBlur, () => props.tint], () => scheduleApply())

onBeforeUnmount(() => {
  requestToken += 1
  if (applyTimer !== null) {
    window.clearTimeout(applyTimer)
    applyTimer = null
  }
  image = null
  dispose?.()
  dispose = null
})
</script>

<style scoped>
.glass-webgl {
  position: fixed;
  inset: 0;
  z-index: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
</style>
