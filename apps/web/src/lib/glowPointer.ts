/**
 * 首页卡片「光感」跟随指针。
 *
 * glow.scss 里 `.glow-track::before` 是一团以 --x / --y 为圆心的白色径向光；
 * CSS 只负责在点亮时显示，光斑的位置必须由指针坐标写进变量，否则永远停在 50% / 50%
 * （看起来就是「光感错位」）。以前只在 HomeworkGrid 的两张卡片上挂了 mousemove，
 * 时间、一言、天气、计时等卡片完全没有坐标，触摸按下时也没有任何反馈。
 *
 * 这里改成 document 级委托：所有 `.glow-track` 统一生效。
 * - pointerdown：重新量一次矩形（按下瞬间的布局最准）并点亮，触摸/鼠标/触控笔一致；
 * - pointermove：只更新坐标，量过的矩形缓存 150ms（滚动中不会每帧强制同步布局）；
 * - pointerup / pointercancel：淡出（由 CSS 过渡完成）。
 *
 * 触摸主设备（一体机 / 平板）上浏览器会模拟粘滞 hover，光斑会停在手指离开的位置，
 * 所以 glow.scss 在 device-* 类下禁用 :hover 的点亮，只认真实的按下状态。
 */

const GLOW_SELECTOR = '.glow-track'
const ACTIVE_CLASS = 'is-glow'
/** 同一个元素的矩形缓存时长：滚动中也能在 150ms 内追回真实位置 */
const MEASURE_TTL = 150
/** 松手后保留点亮状态，让光斑有足够时间淡出 */
const FADE_MS = 420

let installed = false
let measuredEl: HTMLElement | null = null
let measuredAt = 0
let measuredLeft = 0
let measuredTop = 0
let measuredWidth = 1
let measuredHeight = 1
let activeEl: HTMLElement | null = null
let releaseTimer: number | undefined

function glowTarget(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  return target.closest<HTMLElement>(GLOW_SELECTOR)
}

function measure(el: HTMLElement, force = false): void {
  const now = performance.now()
  if (!force && el === measuredEl && now - measuredAt <= MEASURE_TTL) return
  const rect = el.getBoundingClientRect()
  measuredEl = el
  measuredAt = now
  measuredLeft = rect.left
  measuredTop = rect.top
  measuredWidth = rect.width || 1
  measuredHeight = rect.height || 1
}

function paint(el: HTMLElement, clientX: number, clientY: number, force = false): void {
  measure(el, force)
  const x = ((clientX - measuredLeft) / measuredWidth) * 100
  const y = ((clientY - measuredTop) / measuredHeight) * 100
  el.style.setProperty('--x', `${x.toFixed(2)}%`)
  el.style.setProperty('--y', `${y.toFixed(2)}%`)
}

function activate(el: HTMLElement): void {
  if (releaseTimer !== undefined) {
    window.clearTimeout(releaseTimer)
    releaseTimer = undefined
  }
  activeEl = el
  el.classList.add(ACTIVE_CLASS)
}

function scheduleRelease(): void {
  if (!activeEl) return
  const el = activeEl
  activeEl = null
  if (releaseTimer !== undefined) window.clearTimeout(releaseTimer)
  releaseTimer = window.setTimeout(() => {
    releaseTimer = undefined
    el.classList.remove(ACTIVE_CLASS)
  }, FADE_MS)
}

function onPointerDown(event: PointerEvent): void {
  const el = glowTarget(event.target)
  if (!el) return
  paint(el, event.clientX, event.clientY, true)
  activate(el)
}

function onPointerMove(event: PointerEvent): void {
  const el = glowTarget(event.target)
  if (!el) return
  // 触摸拖动时 activeEl 保持点亮；鼠标悬停的点亮交给 CSS :hover
  paint(el, event.clientX, event.clientY)
}

function onPointerUp(): void {
  scheduleRelease()
}

/** 页面隐藏或滚动后缓存的矩形会失真，先清掉，下一次事件重新量 */
function invalidateMeasure(): void {
  measuredEl = null
}

export function initGlowPointer(): void {
  if (installed || typeof document === 'undefined') return
  installed = true
  document.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true })
  document.addEventListener('pointermove', onPointerMove, { capture: true, passive: true })
  document.addEventListener('pointerup', onPointerUp, { capture: true, passive: true })
  document.addEventListener('pointercancel', onPointerUp, { capture: true, passive: true })
  window.addEventListener('scroll', invalidateMeasure, { passive: true, capture: true })
  window.addEventListener('resize', invalidateMeasure, { passive: true })
}
