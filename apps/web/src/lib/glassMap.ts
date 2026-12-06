/** 折射位移贴图：R 只随 x 变、G 只随 y 变（可分离剖面），直接画进 canvas 供 WebGL 上传。 */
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
