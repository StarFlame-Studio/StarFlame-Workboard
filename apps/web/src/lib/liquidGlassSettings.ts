/**
 * 液态玻璃 · 参数运行时
 *
 * 设置页里 `liquid.*` 那 27 个数值，在这里翻译成两样东西：
 *   1. 折射层参数 —— 交给 <LiquidGlass> 当 GlassSurface 的 props；
 *   2. 皮肤参数 —— 注入一个 <style>，把 `--lg-*` 变量写到 html 上（亮暗各一套，
 *      靠 CSS 选择器分流，所以切换深浅色不需要重算）。
 *
 * 默认值唯一来源是 settingDefs.ts（`LIQUID_GLASS_DEFAULTS` 直接从 getDefault 读），
 * 不在这里再抄一遍数字。
 */
import { ref, shallowRef } from 'vue'
import { getDefault } from './settingDefs'

export interface LiquidGlassConfig {
  /** 折射（组件 props） */
  distortionScale: number
  borderWidth: number
  refractBlur: number
  saturation: number
  brightness: number
  neutralOpacity: number
  displace: number
  redOffset: number
  greenOffset: number
  blueOffset: number
  backdropBlur: number
  /** 皮肤（CSS 变量，亮暗各一套） */
  frostLight: number
  frostDark: number
  rimLight: number
  rimDark: number
  sheenLight: number
  sheenDark: number
  thicknessLight: number
  thicknessDark: number
  glowLight: number
  glowDark: number
  outerLight: number
  outerDark: number
  pillFrostLight: number
  pillFrostDark: number
  pillSheenLight: number
  pillSheenDark: number
  /** 手写板板面：底色主题（theme/black/green/blue）、不透明度、背景模糊半径 */
  whiteboardBg: string
  whiteboardOpacity: number
  whiteboardBlur: number
}

/** 数值型字段（whiteboardBg 是字符串，不在这张表里） */
type NumericField = Exclude<keyof LiquidGlassConfig, 'whiteboardBg'>

/** 每个字段对应的设置 key + 兜底值（兜底只在设置项被删掉时用得上；数值与 settingDefs 的默认值保持一致） */
const PARAMS: Array<{ field: NumericField; key: string; fallback: number }> = (
  [
    ['distortionScale', 'liquid.distortionScale', -70],
    ['borderWidth', 'liquid.borderWidth', 0.05],
    ['refractBlur', 'liquid.refractBlur', 2.8],
    ['saturation', 'liquid.saturation', 1.6],
    ['brightness', 'liquid.brightness', 50],
    ['neutralOpacity', 'liquid.neutralOpacity', 1],
    ['displace', 'liquid.displace', 0],
    ['redOffset', 'liquid.redOffset', 0],
    ['greenOffset', 'liquid.greenOffset', 2],
    ['blueOffset', 'liquid.blueOffset', 5],
    ['backdropBlur', 'liquid.backdropBlur', 2.5],
    ['frostLight', 'liquid.frostLight', 0.2],
    ['frostDark', 'liquid.frostDark', 0.18],
    ['rimLight', 'liquid.rimLight', 0.46],
    ['rimDark', 'liquid.rimDark', 0.3],
    ['sheenLight', 'liquid.sheenLight', 0.55],
    ['sheenDark', 'liquid.sheenDark', 0.85],
    ['thicknessLight', 'liquid.thicknessLight', 0.08],
    ['thicknessDark', 'liquid.thicknessDark', 0.28],
    ['glowLight', 'liquid.glowLight', 0.04],
    ['glowDark', 'liquid.glowDark', 0.13],
    ['outerLight', 'liquid.outerLight', 1],
    ['outerDark', 'liquid.outerDark', 1],
    ['pillFrostLight', 'liquid.pillFrostLight', 0.3],
    ['pillFrostDark', 'liquid.pillFrostDark', 0.3],
    ['pillSheenLight', 'liquid.pillSheenLight', 0.85],
    ['pillSheenDark', 'liquid.pillSheenDark', 0.9],
    ['whiteboardOpacity', 'liquid.whiteboardOpacity', 0.5],
    ['whiteboardBlur', 'liquid.whiteboardBlur', 12],
  ] as const
).map(([field, key, fallback]) => ({ field, key, fallback }))

function defaultOf(item: { key: string; fallback: number }): number {
  const value = getDefault(item.key)
  return typeof value === 'number' && Number.isFinite(value) ? value : item.fallback
}

const WHITEBOARD_BG_VALUES = ['theme', 'black', 'green', 'blue']

function readWhiteboardBg(value: unknown): string {
  return typeof value === 'string' && WHITEBOARD_BG_VALUES.includes(value) ? value : 'theme'
}

export const LIQUID_GLASS_DEFAULTS: LiquidGlassConfig = (() => {
  const config = PARAMS.reduce((acc, item) => {
    acc[item.field] = defaultOf(item)
    return acc
  }, {} as LiquidGlassConfig)
  config.whiteboardBg = readWhiteboardBg(getDefault('liquid.whiteboardBg'))
  return config
})()

/** 共享渲染器采样用的壁纸元素（隐藏的 <img>，见 BoardPage） */
export const glassBackdrop = shallowRef<HTMLImageElement | null>(null)
/** 背景遮罩暗度 0..1：WebGL 只采到纯壁纸，按它压暗才能和页面背景对齐 */
export const glassBackdropTint = ref(0)
/** 壁纸模糊（px）：拍平纹理时按同样模糊画，卡片内外才一致 */
export const glassBackdropBlur = ref(0)

/** 当前生效的配置：<LiquidGlass> 的 props 直接读它 */
export const liquidGlassConfig = ref<LiquidGlassConfig>({ ...LIQUID_GLASS_DEFAULTS })

/**
 * 折射层的渲染方式（设置 key `liquid.renderer`）：
 * · 'svg' —— 逐卡 SVG feDisplacementMap 位移滤镜，兼容性好、GPU 占用低，默认；
 * · 'webgl' —— 逐卡 WebGL2 画布做实时折射，边缘色散更连续，但每帧都要重采样背景。
 * 显卡不支持 WebGL2 时 GlassSurface 会自己把 webglFailed 置真并退回 SVG，不需要在这里判断。
 */
export type LiquidGlassRenderer = 'svg' | 'webgl'

export const LIQUID_RENDERER_KEY = 'liquid.renderer'

/** 当前生效的渲染方式：<LiquidGlass> 把 renderer prop 传下去 */
export const liquidGlassRenderer = ref<LiquidGlassRenderer>('svg')

export function readLiquidGlassRenderer(settings: Record<string, unknown> | undefined | null): LiquidGlassRenderer {
  return settings?.[LIQUID_RENDERER_KEY] === 'webgl' ? 'webgl' : 'svg'
}

/**
 * 一次性套用「折射数值 + 渲染方式」：首屏、设置变更都走这里。
 * 分成两个接口会让某一条路径忘记同步渲染方式，所以只暴露这个入口。
 */
export function applyLiquidGlassSettings(settings: Record<string, unknown> | undefined | null): void {
  applyLiquidGlassConfig(readLiquidGlassConfig(settings))
  liquidGlassRenderer.value = readLiquidGlassRenderer(settings)
}

export function readLiquidGlassConfig(settings: Record<string, unknown> | undefined | null): LiquidGlassConfig {
  const result = {} as LiquidGlassConfig
  for (const item of PARAMS) {
    const raw = Number(settings?.[item.key])
    result[item.field] = Number.isFinite(raw) ? raw : defaultOf(item)
  }
  result.whiteboardBg = readWhiteboardBg(settings?.['liquid.whiteboardBg'] ?? getDefault('liquid.whiteboardBg'))
  return result
}

const STYLE_ID = 'sf-liquid-glass-vars'

function clampAlpha(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000
}

/**
 * 亮/暗同一套骨架，只有底色、墨色与外投影颜色不同。
 *
 * 注意「玻璃厚度 / 内晕」那两条 inset 用的是 edgeInk：
 * 亮色主题是近黑的暗线（玻璃边缘挡住光线），暗色主题是白色高光（玻璃边缘接住光线）。
 * 暗色下如果也用黑墨，就等于在暗卡上再压一圈黑晕，看起来很灰、很闷 —— 这正是先前的问题。
 * 外投影始终用 shadowInk（暗色下是黑），因为投影永远该是暗的。
 */
function varsBlock(config: LiquidGlassConfig, dark: boolean): string {
  const frost = dark ? config.frostDark : config.frostLight
  const pillFrost = dark ? config.pillFrostDark : config.pillFrostLight
  const rim = dark ? config.rimDark : config.rimLight
  const sheen = dark ? config.sheenDark : config.sheenLight
  const thickness = clampAlpha(dark ? config.thicknessDark : config.thicknessLight)
  const glow = clampAlpha(dark ? config.glowDark : config.glowLight)
  const outer = Math.max(0, dark ? config.outerDark : config.outerLight)

  /**
   * 暗色的霜层底不再用近黑，而是抬到暖灰：透明度不变（还是那层薄霜），
   * 但混出来的底色更亮 —— 暗色主题的卡片「稍微亮一点」就靠这里，
   * 调 `frostDark` 只会改变通透度，改不动亮度。
   */
  const frostBase = dark ? '64, 58, 52' : '255, 255, 255'
  const pillBase = dark ? '34, 28, 23' : '255, 255, 255'
  /** 玻璃边缘的墨色：亮色=暗线，暗色=高光 */
  const edgeInk = dark ? '255, 255, 255' : '17, 17, 26'
  /** 外投影的墨色：两种主题都是暗色 */
  const shadowInk = dark ? '0, 0, 0' : '17, 17, 26'

  // 手写板板面：底色（theme 跟随主题，其余是给手写笔迹垫的深色）
  const wbTone = config.whiteboardBg
  const wbBase =
    wbTone === 'black'
      ? '10, 12, 14'
      : wbTone === 'green'
        ? '15, 46, 34'
        : wbTone === 'blue'
          ? '13, 32, 52'
          : dark
            ? '24, 22, 20'
            : '255, 255, 255'
  const wbAlpha = round(clampAlpha(config.whiteboardOpacity))
  const wbBlur = round(Math.max(0, config.whiteboardBlur))

  // 高光渐变的 4 个色标，倍率作用在 alpha 上（暗色本身就更淡）
  const sheenStops = dark ? [0.16, 0.03, 0, 0.08] : [0.46, 0.08, 0.01, 0.22]
  const sheenAt = (index: number): number => round(clampAlpha(sheenStops[index]! * sheen))
  const pillStops = dark ? [0.16, 0.02, 0.08] : [0.5, 0.07, 0.22]
  const pillAt = (index: number): number =>
    round(clampAlpha(pillStops[index]! * sheen * (dark ? config.pillSheenDark : config.pillSheenLight)))

  return `
  --lg-frost: rgba(${frostBase}, ${round(clampAlpha(frost))});
  --lg-pill-frost: rgba(${pillBase}, ${round(clampAlpha(pillFrost))});
  --lg-rim: rgba(255, 255, 255, ${round(clampAlpha(rim))});
  --lg-blur: ${round(Math.max(0, config.backdropBlur))}px;
  --lg-wb-bg: rgba(${wbBase}, ${wbAlpha});
  --lg-wb-blur: ${wbBlur}px;
  --lg-sheen: linear-gradient(
    135deg,
    rgba(255, 255, 255, ${sheenAt(0)}) 0%,
    rgba(255, 255, 255, ${sheenAt(1)}) 36%,
    rgba(255, 255, 255, ${sheenAt(2)}) 62%,
    rgba(255, 255, 255, ${sheenAt(3)}) 100%
  );
  --lg-pill-sheen: linear-gradient(
    135deg,
    rgba(255, 255, 255, ${pillAt(0)}) 0%,
    rgba(255, 255, 255, ${pillAt(1)}) 45%,
    rgba(255, 255, 255, ${pillAt(2)}) 100%
  );
  --lg-shadow:
    inset 0 0 2px 1px rgba(${edgeInk}, ${thickness}),
    inset 0 0 10px 2px rgba(${edgeInk}, ${glow}),
    inset 0 1px 0 rgba(255, 255, 255, ${round(clampAlpha(rim))}),
    0 4px 16px rgba(${shadowInk}, ${round(0.05 * outer)}),
    0 8px 24px rgba(${shadowInk}, ${round(0.05 * outer)}),
    0 16px 56px rgba(${shadowInk}, ${round(0.05 * outer)});
  --lg-pill-shadow:
    inset 0 0 1px 1px rgba(${edgeInk}, ${thickness}),
    inset 0 0 6px 2px rgba(${edgeInk}, ${round(glow * 0.8)}),
    inset 0 1px 0 rgba(255, 255, 255, ${round(clampAlpha(rim * 0.9))}),
    0 3px 10px rgba(${shadowInk}, ${round(dark ? 0.24 : 0.06)}),
    0 6px 18px rgba(${shadowInk}, ${round((dark ? 0.18 : 0.05) * outer)});`
}

function buildCss(config: LiquidGlassConfig): string {
  // 选择器故意写两遍 .ct-liquid：注入的 <style> 一定要压过 styles/liquid-glass.scss 里
  // 那份静态默认值，不能依赖「谁的 <style> 更靠后」这种易碎的顺序。
  return (
    `html.ct-liquid.ct-liquid {${varsBlock(config, false)}\n}\n` +
    `html.ct-liquid.ct-liquid:is(.v-theme--dark, :has(.v-theme--dark)) {${varsBlock(config, true)}\n}\n`
  )
}

/**
 * 应用一份配置：更新响应式值（折射层会跟着重算 props）+ 重写皮肤变量。
 * 幂等，可以随时调用；settings 一变就调一次即可。
 */
export function applyLiquidGlassConfig(config: LiquidGlassConfig): void {
  liquidGlassConfig.value = config
  if (typeof document === 'undefined') return
  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    document.head.appendChild(style)
  }
  const css = buildCss(config)
  if (style.textContent !== css) style.textContent = css
}
