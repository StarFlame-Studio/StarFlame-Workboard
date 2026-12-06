/**
 * 折射位移贴图：直接照搬新版逐卡 SVG 的构造，保证切换渲染器后观感一致。
 *
 *   1) 底色纯黑；
 *   2) R 通道：从左到右的线性渐变（左 255 → 右 0）；
 *   3) G 通道：从上到下的线性渐变，用 lighten 叠上去；
 *   4) 中间按 edgeSize 内缩一块圆角矩形，填「中性灰 50% × opacity」并做高斯模糊，
 *      把内部压平（位移归零），只在贴边一圈留下弯折。
 *
 * 参数对应关系：
 *   edgeSize = min(w,h) × borderWidth × 0.5   （与 SVG 版同一个公式）
 *   brightness / neutralOpacity → 中性灰的亮度与不透明度
 *   blur → 中性灰的高斯模糊半径（refractBlur）
 */
export function buildDisplacementCanvas(
  width: number,
  height: number,
  distortionScale: number,
  borderWidth: number,
  blurPx = 0,
  brightness = 50,
  neutralOpacity = 1,
  radius = 0,
): HTMLCanvasElement {
  const w = Math.max(2, Math.round(width))
  const h = Math.max(2, Math.round(height))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  const edge = Math.max(0.5, Math.min(w, h) * Math.max(0.001, borderWidth) * 0.5)

  // 1) 底色
  ctx.globalCompositeOperation = 'source-over'
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, w, h)

  // 2) R：水平渐变（左红右透明）
  const gradX = ctx.createLinearGradient(w, 0, 0, 0)
  gradX.addColorStop(0, 'rgba(255,0,0,0)')
  gradX.addColorStop(1, 'rgba(255,0,0,1)')
  ctx.fillStyle = gradX
  ctx.fillRect(0, 0, w, h)

  // 3) 垂直渐变画进 **B** 通道：SVG 版用的是蓝色渐变，
  //    而着色器按 SVG 的默认通道取 R / G，G 保持为黑，
  //    垂直方向的位移只来自下面那块中性灰的边缘 —— 两套渲染器这才对得上。
  const gradY = ctx.createLinearGradient(0, 0, 0, h)
  gradY.addColorStop(0, 'rgba(0,0,255,0)')
  gradY.addColorStop(1, 'rgba(0,0,255,1)')
  ctx.globalCompositeOperation = 'lighten'
  ctx.fillStyle = gradY
  ctx.fillRect(0, 0, w, h)

  // 4) 中间压平：内缩 edge 的圆角矩形，填中性灰并模糊
  const inner = {
    x: edge,
    y: edge,
    w: Math.max(1, w - edge * 2),
    h: Math.max(1, h - edge * 2),
  }
  const r = Math.min(
    Math.max(0, radius),
    inner.w / 2,
    inner.h / 2,
  )
  ctx.globalCompositeOperation = 'source-over'
  if (blurPx > 0 && 'filter' in ctx) ctx.filter = 'blur(' + blurPx.toFixed(2) + 'px)'
  const level = Math.round((Math.max(0, Math.min(100, brightness)) / 100) * 255)
  ctx.fillStyle = 'rgba(' + level + ',' + level + ',' + level + ',' + Math.max(0, Math.min(1, neutralOpacity)) + ')'
  ctx.beginPath()
  ctx.roundRect(inner.x, inner.y, inner.w, inner.h, r)
  ctx.fill()
  if ('filter' in ctx) ctx.filter = 'none'

  // B 通道保持 0：着色器只用 R / G 两个通道。
  // 「贴图柔化」要对整张图生效：只模糊中间那块中性灰时，贴边一圈的过渡仍然是硬的，
  // 用户拖动滑块几乎看不出变化。这里最后整体再过一遍高斯，边缘过渡才会真正变软。
  if (blurPx > 0.05) {
    const out = document.createElement('canvas')
    out.width = w
    out.height = h
    const octx = out.getContext('2d')
    if (octx) {
      octx.filter = 'blur(' + blurPx.toFixed(2) + 'px)'
      octx.drawImage(canvas, 0, 0)
      octx.filter = 'none'
      return out
    }
  }
  return canvas
}
