/**
 * 滚动流畅度 · 实时模糊降级
 *
 * 磨砂玻璃卡片的质感来自 backdrop-filter：浏览器每帧都要重新采样卡片背后的画面再模糊一次。
 * 首页一屏同时有 25 层这样的模糊（12 张作业卡 + 胶囊按钮 + 大卡 + 角标），实测滚动帧率
 * 只有 10fps 上下、每帧 100ms 以上；把实时模糊临时关掉能回到 55fps 以上。
 *
 * 做法：滚动进行时给 <html> 挂 .sf-scrolling，样式表里把大面积的实时模糊换成静态半透明底
 * （两者在玻璃主题下肉眼几乎无差别），停手 140ms 后自动摘掉类名恢复模糊。
 * 只影响磨砂玻璃（.ct-glass），液态玻璃的折射层不动。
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
