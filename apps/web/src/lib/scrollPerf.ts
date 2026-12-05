/**
 * 滚动流畅度 · 大面积实时模糊的降级
 *
 * 玻璃卡片的质感来自 backdrop-filter：浏览器每帧都要重新采样卡片背后的画面。
 * 首页一屏二十多个这样的层，滚动是这类材质最贵的时刻，所以滚动进行时给 <html>
 * 挂 .sf-scrolling；各主题在自己的样式表里做「保留材质、只降一档质量」的处理：
 *
 * · 磨砂玻璃（styles/glass.scss）：模糊半径 18px → 10px，半透明/描边/投影全部不动，
 *   滚动中仍是同一块玻璃（20 张卡实测 30fps → 43fps）；
 * · 液态玻璃（styles/liquid-glass.scss）：不降级，滚动中完整保留折射 ——
 *   位移贴图已改成低分辨率栅格（见 components/ui/GlassSurface.vue），
 *   12 张卡滚动实测从 3~4fps 提到约 21fps，静止仍是 60fps。
 *
 * 停手 140ms 后自动摘掉类名恢复原样。
 */
export const SCROLLING_CLASS = 'sf-scrolling'

/** 停手后多久恢复实时模糊：太短会在惯性滚动里反复开关，太长会显得迟钝 */
const IDLE_MS = 140

let timer: number | null = null
let bound = false

function onAnyScroll(): void {
  const root = document.documentElement
  if (!root.classList.contains(SCROLLING_CLASS)) root.classList.add(SCROLLING_CLASS)
  if (timer !== null) window.clearTimeout(timer)
  timer = window.setTimeout(() => {
    timer = null
    document.documentElement.classList.remove(SCROLLING_CLASS)
  }, IDLE_MS)
}

/**
 * 用捕获阶段监听 document 的 scroll，这样看板、设置页、考试页任意滚动容器都能覆盖，
 * 不必逐个绑定或关心容器何时创建。
 */
export function initScrollPerf(): void {
  if (bound) return
  bound = true
  document.addEventListener('scroll', onAnyScroll, { capture: true, passive: true })
}
