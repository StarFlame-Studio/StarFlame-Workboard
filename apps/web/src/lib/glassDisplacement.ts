/**
 * 液态玻璃 · 位移贴图（两条渲染路径共用的唯一实现）
 *
 * 贴图内容：两条线性渐变（红=水平、蓝=垂直）+ 一圈中性灰圆角矩形（中间"不动"），
 * 灰块边缘做高斯模糊，模糊掉的那一圈就是折射带。SVG 滤镜与 WebGL 着色器都用这张图，
 * 所以两条路径的透镜形状/宽度/色散强度在数值上完全一致。
 *
 * 注意：`rasterWidth/rasterHeight` 只决定位图分辨率，几何由 `viewBox` 决定。
 * 两者不同（例如栅格缩到 1/3）时图形完全一样，只是位图更小、采样更便宜。
 */
export interface DisplacementMapOptions {
  /** 贴图几何尺寸（viewBox），同时决定折射带宽度与圆角 */
  viewWidth: number
  viewHeight: number
  /** 输出栅格的像素尺寸；一般等于 viewWidth/viewHeight，降采样时更小 */
  rasterWidth: number
  rasterHeight: number
  borderRadius: number
  borderWidth: number
  /** 折射带边缘的高斯模糊 σ（贴图内） */
  blur: number
  /** 中性区灰度，默认 50 */
  brightness: number
  /** 中性区不透明度，默认 1 */
  opacity: number
  mixBlendMode: string
  redGradId: string
  blueGradId: string
  softId: string
}

export function buildDisplacementSvg(options: DisplacementMapOptions): string {
  const { viewWidth, viewHeight, rasterWidth, rasterHeight } = options
  const edgeSize = Math.min(viewWidth, viewHeight) * (options.borderWidth * 0.5)
  const { borderRadius, blur, brightness, opacity, mixBlendMode, redGradId, blueGradId, softId } = options

  return `
      <svg width="${rasterWidth}" height="${rasterHeight}" viewBox="0 0 ${viewWidth} ${viewHeight}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="${redGradId}" x1="100%" y1="0%" x2="0%" y2="0%">
            <stop offset="0%" stop-color="#0000"/>
            <stop offset="100%" stop-color="red"/>
          </linearGradient>
          <linearGradient id="${blueGradId}" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#0000"/>
            <stop offset="100%" stop-color="blue"/>
          </linearGradient>
          <filter id="${softId}" filterUnits="userSpaceOnUse" x="0" y="0" width="${viewWidth}" height="${viewHeight}" color-interpolation-filters="sRGB">
            <feGaussianBlur stdDeviation="${blur}" />
          </filter>
        </defs>
        <rect x="0" y="0" width="${viewWidth}" height="${viewHeight}" fill="black"></rect>
        <rect x="0" y="0" width="${viewWidth}" height="${viewHeight}" rx="${borderRadius}" fill="url(#${redGradId})" />
        <rect x="0" y="0" width="${viewWidth}" height="${viewHeight}" rx="${borderRadius}" fill="url(#${blueGradId})" style="mix-blend-mode: ${mixBlendMode}" />
        <rect x="${edgeSize}" y="${edgeSize}" width="${viewWidth - edgeSize * 2}" height="${viewHeight - edgeSize * 2}" rx="${borderRadius}" fill="hsl(0 0% ${brightness}% / ${opacity})" filter="url(#${softId})" />
      </svg>
    `
}

/** 贴图的 SVG data URL（GlassSurface 直接挂给 feImage，WebGL 先光栅化再用） */
export function buildDisplacementDataUrl(options: DisplacementMapOptions): string {
  return `data:image/svg+xml,${encodeURIComponent(buildDisplacementSvg(options))}`
}

/** 把贴图 SVG 光栅化成一张位图（WebGL 纹理源） */
export function rasterizeDisplacement(options: DisplacementMapOptions): Promise<HTMLCanvasElement | null> {
  return new Promise((resolve) => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => {
      try {
        const width = Math.max(1, Math.round(options.rasterWidth))
        const height = Math.max(1, Math.round(options.rasterHeight))
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (!context) {
          resolve(null)
          return
        }
        context.drawImage(image, 0, 0, width, height)
        resolve(canvas)
      } catch {
        resolve(null)
      }
    }
    image.onerror = () => resolve(null)
    image.src = buildDisplacementDataUrl(options)
  })
}
