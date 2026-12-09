<!--
  液态玻璃 · 折射层

  主路径：共享 WebGL（lib/glassScene.ts）—— 整块看板 1 个 canvas / 1 个上下文，
  这里只负责把宿主元素登记进去、把圆角量出来，不画任何东西。
  皮肤（霜层/描边/高光/投影）由 styles/liquid-glass.scss 的 --lg-* 提供。

  回退路径：没有 WebGL2 或上下文丢失时，退到 vue-bits 的 GlassSurface 逐卡 SVG 折射
  （慢，但画面正确）。两者互斥，不会同时生效。

  为什么不再默认用逐卡 backdrop-filter：它每帧对每张卡背后的画面重跑整条位移滤镜，
  主线程不忙但帧出不来；共享画布把 N 张卡合成一次绘制后滚动帧率翻倍。
-->
<template>
  <!-- 主路径：只占位，折射由共享画布绘制 -->
  <span v-if="!useFallback" ref="hostRef" aria-hidden="true" class="glass-layer" />

  <!-- 回退：逐卡 SVG 折射 -->
  <GlassSurface
    v-else-if="active"
    ref="fallbackRef"
    class="lg-layer glass-layer"
    :width="fallbackWidth"
    :height="fallbackHeight"
    :background-opacity="0"
    :border-radius="radius"
    :blur="config.refractBlur"
    :brightness="config.brightness"
    :displace="config.displace"
    :distortion-scale="config.distortionScale"
    :border-width="config.borderWidth"
    :opacity="config.neutralOpacity"
    :saturation="config.saturation"
    :red-offset="config.redOffset"
    :green-offset="config.greenOffset"
    :blue-offset="config.blueOffset"
    :style="fallbackStyle"
  />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { cardThemeMode } from '@/lib/cardTheme'
import { registerGlass, requestRedraw, sceneFailed } from '@/lib/glassScene'
import { liquidGlassConfig } from '@/lib/liquidGlassSettings'
import GlassSurface from './GlassSurface.vue'

const props = withDefaults(defineProps<{ radius?: number; forceFallback?: boolean }>(), {
  radius: 22,
  forceFallback: false,
})

const active = computed(() => cardThemeMode.value === 'liquid')
/**
 * WebGL 不可用/丢失时才走逐卡 SVG。
 * forceFallback：胶囊按钮（LiquidGlassPill）强制走逐卡 SVG —— 共享画布是按矩形
 * 排布玻璃面再在着色器里裁圆角的，胶囊这种窄长圆角、左右两端正好是半圆的地方，
 * 边缘折射会在右端收出一道月牙形暗斑；逐卡 SVG 用实际圆角算位移贴图，不会出这个问题。
 */
const useFallback = computed(() => props.forceFallback || sceneFailed.value)
const config = liquidGlassConfig

const hostRef = ref<HTMLElement | null>(null)
/** 回退模式下的根元素：占位 span 不渲染，只能用组件自身的引用找包装层 */
const fallbackRef = ref<{ $el?: HTMLElement } | null>(null)
const radius = ref(props.radius)

/** 量宿主（父元素）的实际圆角；胶囊传 999，交给着色器夹到短边一半 */
function measure(): void {
  if (props.radius >= 100) {
    radius.value = props.radius
    return
  }
  const host = hostRef.value?.parentElement
  if (!host) return
  const px = Number.parseFloat(getComputedStyle(host).borderTopLeftRadius)
  if (Number.isFinite(px)) radius.value = Math.max(0, Math.round(px))
}

/** 回退层的位置：胶囊模式下要躲开 chip 的外边距，和 WebGL 模式一样只盖住按钮本身 */
const fallbackInset = ref({ top: 0, right: 0, bottom: 0, left: 0, width: 0, height: 0 })

/**
 * 回退层尺寸必须用实测的 px 传给组件的 width/height prop：
 * GlassSurface 的 containerStyle 会先铺 :style、再写自己的 width/height，
 * 只把尺寸写在 :style 里会被 '100%' 覆盖，玻璃就按整个包装层铺开，
 * 却又被 top/left 内缩，看起来就是「玻璃比胶囊大一圈、偏右下」（角标阴影错位就是这个）。
 */
const fallbackWidth = computed(() => (fallbackInset.value.width > 0 ? fallbackInset.value.width : '100%'))
const fallbackHeight = computed(() => (fallbackInset.value.height > 0 ? fallbackInset.value.height : '100%'))

function measureInset(): void {
  const self = (hostRef.value ?? (fallbackRef.value?.$el as HTMLElement | undefined)) ?? null
  const wrapper = self?.parentElement
  if (!wrapper || props.radius < 100) {
    fallbackInset.value = { top: 0, right: 0, bottom: 0, left: 0, width: 0, height: 0 }
    return
  }
  const inner = findInner(wrapper)
  if (!inner) return
  const a = wrapper.getBoundingClientRect()
  const b = inner.getBoundingClientRect()
  fallbackInset.value = {
    top: Math.max(0, Math.round(b.top - a.top)),
    right: Math.max(0, Math.round(a.right - b.right)),
    bottom: Math.max(0, Math.round(a.bottom - b.bottom)),
    left: Math.max(0, Math.round(b.left - a.left)),
    width: Math.round(b.width),
    height: Math.round(b.height),
  }
}

/** 包装层里除玻璃层之外的第一个元素，就是真正要贴合的按钮 / chip */
function findInner(wrapper: HTMLElement): HTMLElement | undefined {
  return [...wrapper.children].find((el) => !el.classList.contains('glass-layer')) as HTMLElement | undefined
}

const fallbackStyle = computed(() => {
  const i = fallbackInset.value
  // 尺寸交给 fallbackWidth / fallbackHeight（走 prop），这里只负责偏移
  return {
    position: 'absolute' as const,
    top: i.top + 'px',
    left: i.left + 'px',
    zIndex: '0',
  }
})

let unregister: (() => void) | null = null
function sync(): void {
  unregister?.()
  unregister = null
  if (!active.value || useFallback.value) return
  // 胶囊模式下 span 是 inline-flex 包装层，尺寸把按钮的 margin 也算进去了，
  // 玻璃会比按钮大一圈；这里优先登记里面真正的按钮 / chip
  const wrapper = hostRef.value?.parentElement
  // 注意 wrapper.firstElementChild 可能是我们这个占位 span 自己，要跳过它
  const inner = wrapper
    ? ([...wrapper.children].find((el) => !el.classList.contains('glass-layer')) as HTMLElement | undefined)
    : undefined
  const host = (radius.value >= 100 ? inner : wrapper) ?? null
  if (host) unregister = registerGlass(host, radius.value)
}

let observer: ResizeObserver | null = null
let innerObserver: ResizeObserver | null = null

onMounted(() => {
  measure()
  sync()
  // chip 的尺寸/外边距在 mounted 后的同一帧里可能还没稳定，
  // 直接测会得到「包装层尺寸」，回退层就会比按钮大一圈。
  // 等一帧再测，并在回退模式切换时重测。
  requestAnimationFrame(() => {
    measure()
    measureInset()
    requestRedraw()
  })
  // 兜底二次测量：chip / btn 的 margin 由 Vuetify 间距类在首帧后才生效
  // （margin-inline-* 是独立长手属性，只靠 margin:0 压不住），
  // 首帧测到的 inset 可能把这段 margin 算进去，折射层就会整体偏移露出一道弧形鬼影。
  window.setTimeout(() => {
    measure()
    measureInset()
    requestRedraw()
  }, 120)
  const host = hostRef.value?.parentElement
  if (host && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => {
      measure()
      measureInset()
      requestRedraw()
    })
    observer.observe(host)
    const wrapper = (hostRef.value ?? (fallbackRef.value?.$el as HTMLElement | undefined))?.parentElement
    const inner = wrapper ? findInner(wrapper) : undefined
    if (wrapper && inner) {
      innerObserver = new ResizeObserver(() => {
        measureInset()
        requestRedraw()
      })
      innerObserver.observe(inner)
    }
  }
})

watch(
  [active, radius, useFallback],
  () => {
    sync()
    requestAnimationFrame(() => {
      measure()
      measureInset()
    })
  },
  { flush: 'post' },
)

onBeforeUnmount(() => {
  unregister?.()
  unregister = null
  observer?.disconnect()
  observer = null
})
</script>

<style>
/* 共享模式：占位层不画东西 */
.glass-layer {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

/* 回退模式：组件自带皮肤里的底色与投影关掉，只留 backdrop-filter */
html.ct-liquid .lg-layer {
  background: none !important;
  box-shadow: none !important;
  border-radius: inherit;
}

/* SVG 折射模式只做位移不模糊，看板是密集文字，加一点柔化才看得清 */
html.ct-liquid .glass-surface--svg.lg-layer {
  backdrop-filter: var(--filter-id, none) saturate(var(--glass-saturation, 1)) blur(var(--lg-blur, 3.5px));
  -webkit-backdrop-filter: var(--filter-id, none) saturate(var(--glass-saturation, 1)) blur(var(--lg-blur, 3.5px));
}
</style>
