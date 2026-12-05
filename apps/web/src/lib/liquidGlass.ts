/**
 * 液态玻璃（GlassSurface）参数运行时。
 *
 * 卡片 / 胶囊的玻璃效果由 components/ui/GlassSurface.vue 绘制，它的每个参数都在
 * 设置页「卡片主题 → 液态玻璃参数」里暴露为 liquid.* 设置项（本机设置，不同步云端）。
 * 这个模块负责：
 *   1. 提供默认值（settingDefs 直接引用这里，保证只有一份定义）；
 *   2. 把班级/本机设置里的值规整成 GlassSurface 能用的类型；
 *   3. 保存当前生效的响应式参数，供 GlassLayer / GlassPill 直接读取；
 *   4. 保存 WebGL 渲染需要的背景图元素（由 BoardPage 注入）。
 */
import { shallowRef, ref } from 'vue'

export type LiquidChannel = 'R' | 'G' | 'B'
export type LiquidRenderer = 'auto' | 'svg' | 'webgl'

export interface LiquidGlassConfig {
  /** 折射强度（负数，绝对值越大位移越大） */
  distortionScale: number
  /** 贴边折射强度 0..1：靠近边框那圈弯曲的幅度 */
  edgeBend: number
  /** 折射结果的柔化（px） */
  displace: number
  /** 霜层不透明度（卡片自身的底色） */
  backgroundOpacity: number
  /** 折射饱和度 */
  saturation: number
  /** 三个颜色通道的强度偏移（做轻微色散用，0 = 无色散） */
  redOffset: number
  greenOffset: number
  blueOffset: number
  /** 关闭后只剩普通毛玻璃 */
  refraction: boolean
  renderer: LiquidRenderer
  /** 位移贴图的水平 / 垂直取样通道，默认 R / G（与贴图构造一一对应） */
  xChannel: LiquidChannel
  yChannel: LiquidChannel
}

/**
 * 默认值。
 *
 * `distortionScale` 与 `edgeBend` 一起决定玻璃的「折射量」：
 * 贴边最大位移 ≈ 短边 × edgeBend × (|distortionScale| / 180) × 0.5（上限 22% 短边）。
 * 默认 -90 / 0.3 ⇒ 约短边 7.5% 的位移，属于「看得出是玻璃、但不夸张」的一档。
 */
export const LIQUID_DEFAULTS: LiquidGlassConfig = {
  distortionScale: -90,
  edgeBend: 0.3,
  displace: 0.5,
  backgroundOpacity: 0.1,
  saturation: 1,
  // 默认不做色散：三通道同强度，边缘不会出现彩边
  redOffset: 0,
  greenOffset: 0,
  blueOffset: 0,
  refraction: true,
  renderer: 'auto',
  xChannel: 'R',
  yChannel: 'G',
}

/** 设置项 key → 配置字段 */
const PARAMS: Array<{ field: keyof LiquidGlassConfig; key: string }> = [
  { field: 'distortionScale', key: 'liquid.distortionScale' },
  { field: 'edgeBend', key: 'liquid.edgeBend' },
  { field: 'displace', key: 'liquid.displace' },
  { field: 'backgroundOpacity', key: 'liquid.backgroundOpacity' },
  { field: 'saturation', key: 'liquid.saturation' },
  { field: 'redOffset', key: 'liquid.redOffset' },
  { field: 'greenOffset', key: 'liquid.greenOffset' },
  { field: 'blueOffset', key: 'liquid.blueOffset' },
  { field: 'refraction', key: 'liquid.refraction' },
  { field: 'renderer', key: 'liquid.renderer' },
  { field: 'xChannel', key: 'liquid.xChannel' },
  { field: 'yChannel', key: 'liquid.yChannel' },
]

/** 当前生效的液态玻璃参数（响应式）：GlassLayer / GlassPill 直接读它 */
export const liquidGlassConfig = ref<LiquidGlassConfig>({ ...LIQUID_DEFAULTS })

/** WebGL 渲染用的背景元素（背景图 <img>，由 BoardPage 注入；没有时自动退回 SVG） */
export const glassBackdrop = shallowRef<HTMLImageElement | null>(null)

/**
 * 背景遮罩的暗色不透明度（0..1），对应设置里的「遮罩暗色程度」。
 *
 * WebGL 折射采样的是纯背景图，不像 backdrop-filter 那样能采到叠在背景上的遮罩层，
 * 不补这一下，液态玻璃卡片会比周围背景亮一截。着色器里按 1-alpha 压暗即可对齐。
 */
export const glassBackdropTint = ref(0)

/**
 * 背景壁纸的模糊程度（px，对应设置里的「模糊程度」）。
 *
 * 页面用 CSS filter: blur() 模糊壁纸；共享渲染器是把背景「拍平」成一张纹理再采样，
 * 拍平的时候必须把同样的模糊画进去，否则卡片里透出的背景会比周围清楚，
 * 用户一眼就能看出不是同一张图。
 */
export const glassBackdropBlur = ref(0)

function num(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return parsed
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}

/** 从设置对象（本机设置 / 班级设置合并后的结果）里读出完整参数 */
export function readLiquidGlassConfig(settings: Record<string, unknown> | undefined | null): LiquidGlassConfig {
  const result = { ...LIQUID_DEFAULTS }
  if (!settings) return result
  const loose = result as unknown as Record<string, unknown>
  for (const { field, key } of PARAMS) {
    const raw = settings[key]
    if (raw === undefined || raw === null) continue
    switch (field) {
      case 'refraction':
        result.refraction = raw === true || raw === 'true'
        break
      case 'renderer':
        result.renderer = pick(raw, ['auto', 'svg', 'webgl'] as const, LIQUID_DEFAULTS.renderer)
        break
      case 'xChannel':
        result.xChannel = pick(raw, ['R', 'G', 'B'] as const, LIQUID_DEFAULTS.xChannel)
        break
      case 'yChannel':
        result.yChannel = pick(raw, ['R', 'G', 'B'] as const, LIQUID_DEFAULTS.yChannel)
        break
      default:
        loose[field] = num(raw, LIQUID_DEFAULTS[field] as number)
        break
    }
  }
  return result
}

/** 应用一组参数（设置页改动 / 看板启动时读到本机设置后调用） */
export function applyLiquidGlassConfig(config: LiquidGlassConfig): void {
  const next = { ...config }
  const current = liquidGlassConfig.value
  const changed = (Object.keys(next) as Array<keyof LiquidGlassConfig>).some((key) => current[key] !== next[key])
  if (changed) liquidGlassConfig.value = next
}
