/**
 * 折射位移贴图（可分离剖面）。
 *
 * 从 GlassSurface 的 generateDisplacementMap 抽出来，供共享渲染器（GlassScene）复用：
 * 同一套参数下 SVG 与 WebGL 两条路径的弯曲形状必须一致，否则切换渲染方式会「变样」。
 *
 * 要点：R 通道只随 x 变、G 只随 y 变（分离），横线竖线穿过玻璃仍是直线。
 * 剖面 C(u) = 0.5 + a·u + b·u³，a 是整体偏移、b 是贴边透镜感。
 */
/**
 * 同一套剖面，直接画进 canvas（供 WebGL 上传），不经过 SVG 解码。
 *
 * 为什么不用上面的 data URL：那张图依赖 SVG 内的 mix-blend-mode 把 R/G 合成到同一张图，
 * 一旦混合没生效，整图变成纯色，着色器里的位移恒为 0 —— 表现就是「有玻璃、但没折射」。
 * 用 2D canvas 的 globalCompositeOperation='lighten' 语义完全相同且一定生效。
 */
export function buildDisplacementCanvas(
  width: number,
  height: number,
  distortionScale: number,
  edgeBend: number,
): HTMLCanvasElement {
  const w = Math.max(2, Math.round(width))
  const h = Math.max(2, Math.round(height))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  const shortSide = Math.min(w, h)
  const scaleAbs = Math.max(40, Math.abs(distortionScale) || 180)
  const strength = Math.max(0, Math.min(1, edgeBend))
  const shiftPx = Math.min(shortSide * 0.22, (scaleAbs / 180) * strength * shortSide * 0.5)
  const dev = Math.min(0.45, shiftPx / scaleAbs)
  // a 是线性项：它让整块背景在卡片里整体平移，观感是「图片错位」而不是玻璃折射。
  // 成品观感是「边缘一圈弯曲、中间基本不平移」，所以线性项归零，
  // 位移全部交给三次项（只在靠近边框的地方发力）。
  // 三次项取负：靠近边框时采样点向外扩（取到卡片外的画面），
  // 映射回卡片里就像被「压扁」——这才是玻璃边缘该有的压缩感。
  // 取正号则是向外拉伸，看起来像整块图片被放大/错位。
  const a = 0
  const b = -dev
  const profile = (t: number): number => {
    const u = 2 * t - 1
    return Math.min(1, Math.max(0, 0.5 + a * u + b * u * u * u))
  }

  // 底色 0.5（无位移）
  ctx.fillStyle = 'rgb(128,128,128)'
  ctx.fillRect(0, 0, w, h)

  // R 通道：只随 x 变
  const gradX = ctx.createLinearGradient(0, 0, w, 0)
  for (let i = 0; i <= 10; i += 1) {
    const t = i / 10
    gradX.addColorStop(t, 'rgb(' + Math.round(profile(t) * 255) + ',0,0)')
  }
  ctx.globalCompositeOperation = 'source-over'
  ctx.fillStyle = gradX
  ctx.fillRect(0, 0, w, h)

  // G 通道：只随 y 变，用 lighten 叠上去，和 SVG 版语义一致
  const gradY = ctx.createLinearGradient(0, 0, 0, h)
  for (let i = 0; i <= 10; i += 1) {
    const t = i / 10
    gradY.addColorStop(t, 'rgb(0,' + Math.round(profile(t) * 255) + ',0)')
  }
  ctx.globalCompositeOperation = 'lighten'
  ctx.fillStyle = gradY
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = 'rgb(0,0,128)'
  ctx.fillRect(0, 0, w, h)
  ctx.globalCompositeOperation = 'source-over'
  return canvas
}
