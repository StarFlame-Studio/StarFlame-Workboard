/**
 * 液态玻璃 · 单画布 WebGL 渲染器
 *
 * 为什么要有它：SVG 路径里每张卡各带一套 `backdrop-filter: url(#…)`，那三步
 * feDisplacementMap 是 CPU 光栅化，一屏十几张卡时滚动只有 20fps 上下
 * （styles/liquid-glass.scss 末尾有完整实测）。这里把同一套位移算法搬到 GPU：
 * 整块看板只有一个 canvas、一个上下文，背景（壁纸 + 模糊 + 遮罩）只拍平一次，
 * 滚动时按卡片当前的屏幕位置重新采样 —— 位移贴图仍是 glassDisplacement.ts 生成的那一张，
 * 折射带宽度、色散强度等参数也完全相同，所以观感一致。
 *
 * 与 SVG 路径唯一的差别是「背景从哪来」：这里采的是拍平的壁纸纹理，采不到实时 DOM。
 * 看板上卡片互不重叠、背后就是壁纸，成立；万一采不到（无 WebGL / 跨域壁纸 /
 * 上下文丢失）， glassWebglActive 会保持 false，卡片自动退回 SVG 路径。
 *
 * 渲染方式由设置项 liquid.renderer 控制，默认 svg（见 lib/liquidGlassSettings.ts）。
 */
import { ref, watch } from 'vue'
import { rasterizeDisplacement } from './glassDisplacement'
import { liquidGlassConfig } from './liquidGlassSettings'

/** 共享画布是否真的在出图：卡片据此决定走 GPU 还是退回 SVG */
export const glassWebglActive = ref(false)
/** 现场状态，排查用：init / ok / no-webgl / shader / no-backdrop / tainted / lost / disposed */
export const glassWebglStatus = ref('idle')

interface Item {
  uid: number
  el: HTMLElement
  /** 宿主实际的圆角（用于画布裁切）；量不到时退回注册时传入的 radius */
  clipRadius: number
  radius: number
  texture: WebGLTexture | null
  mapKey: string
  pendingKey: string
  signature: string
}

const items: Item[] = []
let canvas: HTMLCanvasElement | null = null
let gl: WebGL2RenderingContext | null = null
let program: WebGLProgram | null = null
let quadBuffer: WebGLBuffer | null = null
let backdropTexture: WebGLTexture | null = null
let uniforms: Record<string, WebGLUniformLocation | null> = {}
let configVersion = 0
let uidSeq = 0
let dirty = true
let rafId = 0
let pollTimer: number | null = null
let stopConfigWatch: (() => void) | null = null
let disposed = false
let backdropReady = false

const VERTEX = `#version 300 es
in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`

const FRAGMENT = `#version 300 es
precision highp float;

uniform sampler2D uBackdrop;
uniform sampler2D uMap;
uniform vec2 uCanvas;   // 画布 CSS 尺寸
uniform vec2 uRect;     // 卡片左上角（画布 CSS 坐标，y 向下）
uniform vec2 uSize;     // 卡片尺寸
uniform float uRadius;  // 圆角（会被夹到短边一半）
uniform vec3 uScale;    // 红/绿/蓝三通道的位移强度（CSS px）
uniform float uSaturation;
uniform float uDpr;
uniform float uFeather; // 圆角边缘的抗锯齿宽度

out vec4 outColor;

float sdRoundRect(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - halfSize + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

/** 与 SVG 滤镜等价：按贴图的 R/G 通道把背景像素推开，三通道各推一次 */
vec3 refraction(vec2 p) {
  vec2 uv = clamp(p / uSize, vec2(0.0), vec2(1.0));
  vec2 shift = texture(uMap, uv).rg - 0.5;
  vec2 base = (uRect + p) / uCanvas;
  vec3 color;
  color.r = texture(uBackdrop, base + (shift * uScale.r) / uCanvas).r;
  color.g = texture(uBackdrop, base + (shift * uScale.g) / uCanvas).g;
  color.b = texture(uBackdrop, base + (shift * uScale.b) / uCanvas).b;
  return color;
}

void main() {
  // 统一到 CSS 像素：x 除 dpr，y 由底部原点翻成顶部原点
  vec2 css = vec2(gl_FragCoord.x / uDpr, uCanvas.y - gl_FragCoord.y / uDpr);
  vec2 p = css - uRect;
  vec2 halfSize = uSize * 0.5;
  float radius = clamp(uRadius, 0.0, min(uSize.x, uSize.y) * 0.5);
  float distanceToEdge = sdRoundRect(p - halfSize, halfSize, radius);
  float alpha = 1.0 - smoothstep(-uFeather, uFeather, distanceToEdge);
  if (alpha <= 0.002) discard;
  vec3 color = refraction(p);
  // 对应 CSS filter 链里的 saturate()：在 sRGB 空间按亮度做一次饱和度缩放
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color = clamp(mix(vec3(luma), color, uSaturation), 0.0, 1.0);
  outColor = vec4(color, alpha);
}`

function compile(type: number, source: string): WebGLShader | null {
  if (!gl) return null
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('[glass-webgl] 着色器编译失败：', gl.getShaderInfoLog(shader))
    gl.deleteShader(shader)
    return null
  }
  return shader
}

function createProgram(): WebGLProgram | null {
  if (!gl) return null
  const vertex = compile(gl.VERTEX_SHADER, VERTEX)
  const fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT)
  if (!vertex || !fragment) return null
  const next = gl.createProgram()
  if (!next) return null
  gl.attachShader(next, vertex)
  gl.attachShader(next, fragment)
  gl.linkProgram(next)
  gl.deleteShader(vertex)
  gl.deleteShader(fragment)
  if (!gl.getProgramParameter(next, gl.LINK_STATUS)) {
    console.warn('[glass-webgl] 着色器链接失败：', gl.getProgramInfoLog(next))
    gl.deleteProgram(next)
    return null
  }
  return next
}

/** 当前页面的 CSS zoom（桌面端整棵树放大 1.15），位移强度要跟着换算 */
function pageZoom(): number {
  try {
    const raw = getComputedStyle(document.documentElement).zoom
    const value = Number.parseFloat(raw)
    return Number.isFinite(value) && value > 0 ? value : 1
  } catch {
    return 1
  }
}

/**
 * 画布裁切用的圆角：优先量宿主自己的 border-radius（卡片是 24px，比组件默认的 22 更准，
 * 否则画布会在卡片圆角外露出不到 1px 的斜角）。量不到（胶囊外层 span 没有圆角）时
 * 退回传入值 —— 胶囊传的是 999，着色器会按短边收敛成真正的胶囊形。
 */
function readClipRadius(el: HTMLElement, fallback: number): number {
  try {
    const value = Number.parseFloat(getComputedStyle(el).borderTopLeftRadius)
    return Number.isFinite(value) && value > 0 ? value : fallback
  } catch {
    return fallback
  }
}

function markDirty(): void {
  dirty = true
  if (rafId || disposed || !gl) return
  rafId = requestAnimationFrame(() => {
    rafId = 0
    if (!dirty) return
    draw()
  })
}

function syncCanvasSize(): void {
  if (!canvas || !gl) return
  const rect = canvas.getBoundingClientRect()
  const dpr = Math.max(1, window.devicePixelRatio || 1)
  const width = Math.max(2, Math.round(rect.width * dpr))
  const height = Math.max(2, Math.round(rect.height * dpr))
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
}

function bakeBackdrop(image: HTMLImageElement, blurPx: number, tint: number): HTMLCanvasElement | null {
  if (!canvas) return null
  const rect = canvas.getBoundingClientRect()
  const dpr = Math.max(1, window.devicePixelRatio || 1)
  const width = Math.max(2, Math.round(rect.width * dpr))
  const height = Math.max(2, Math.round(rect.height * dpr))
  const bake = document.createElement('canvas')
  bake.width = width
  bake.height = height
  const context = bake.getContext('2d')
  if (!context) return null

  // 与 .bg-image 一致：cover + transform: scale(1.05) + blur + 遮罩
  const scale = 1.05
  const zoom = pageZoom()
  const cover = Math.max(width / image.naturalWidth, height / image.naturalHeight) * scale
  const drawWidth = image.naturalWidth * cover
  const drawHeight = image.naturalHeight * cover
  if (blurPx > 0) context.filter = `blur(${(blurPx * zoom * scale * dpr).toFixed(2)}px)`
  context.drawImage(image, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight)
  context.filter = 'none'
  if (tint > 0) {
    context.fillStyle = `rgba(0, 0, 0, ${Math.min(1, Math.max(0, tint)).toFixed(3)})`
    context.fillRect(0, 0, width, height)
  }
  return bake
}

function uploadBackdrop(source: HTMLCanvasElement): boolean {
  if (!gl || !backdropTexture) return false
  gl.bindTexture(gl.TEXTURE_2D, backdropTexture)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return true
}

/** 设置/更新背景纹理。image 为空或上传失败时关掉 GPU 路径，卡片自动退回 SVG。 */
export function setGlassBackdrop(image: HTMLImageElement | null, blurPx: number, tint: number): void {
  if (!gl || !canvas) return
  if (!image || !image.naturalWidth) {
    backdropReady = false
    glassWebglActive.value = false
    glassWebglStatus.value = 'no-backdrop'
    markDirty()
    return
  }
  try {
    const bake = bakeBackdrop(image, blurPx, tint)
    if (!bake || !uploadBackdrop(bake)) throw new Error('bake 失败')
    backdropReady = true
    glassWebglActive.value = true
    glassWebglStatus.value = 'ok'
    markDirty()
  } catch (error) {
    backdropReady = false
    glassWebglActive.value = false
    glassWebglStatus.value = 'tainted'
    console.warn('[glass-webgl] 背景图无法作为纹理（跨域或加载失败），退回 SVG 渲染', error)
  }
}

function buildMapTexture(item: Item, width: number, height: number, key: string): void {
  if (!gl) return
  const config = liquidGlassConfig.value
  const id = `glass-map-${item.uid}`
  void rasterizeDisplacement({
    viewWidth: width,
    viewHeight: height,
    rasterWidth: width,
    rasterHeight: height,
    borderRadius: item.radius,
    borderWidth: config.borderWidth,
    blur: config.refractBlur,
    brightness: config.brightness,
    opacity: config.neutralOpacity,
    mixBlendMode: 'difference',
    redGradId: `${id}-red-${configVersion}`,
    blueGradId: `${id}-blue-${configVersion}`,
    softId: `${id}-soft-${configVersion}`,
  }).then((source) => {
    if (!source || !gl || disposed || !canvas) return
    const texture = gl.createTexture()
    if (!texture) return
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    if (item.texture) gl.deleteTexture(item.texture)
    item.texture = texture
    item.mapKey = key
    item.pendingKey = ''
    markDirty()
  })
}

function ensureMapTexture(item: Item, width: number, height: number): WebGLTexture | null {
  const key = `${Math.round(width)}x${Math.round(height)}|${configVersion}`
  if (item.texture && item.mapKey === key) return item.texture
  if (item.pendingKey !== key) {
    item.pendingKey = key
    buildMapTexture(item, width, height, key)
  }
  // 新贴图就绪前先用旧的，避免折射闪空
  return item.texture
}

function layoutChanged(): boolean {
  let changed = false
  for (const item of items) {
    const rect = item.el.getBoundingClientRect()
    const signature = `${Math.round(rect.left * 2) / 2},${Math.round(rect.top * 2) / 2},${Math.round(rect.width * 2) / 2},${Math.round(rect.height * 2) / 2}`
    if (signature !== item.signature) {
      item.signature = signature
      changed = true
    }
    // 换主题/换响应式断点会让圆角变，顺手刷新（这里 120ms 才跑一次，开销可忽略）
    const clipRadius = readClipRadius(item.el, item.radius)
    if (clipRadius !== item.clipRadius) {
      item.clipRadius = clipRadius
      changed = true
    }
  }
  return changed
}

function draw(): void {
  if (!gl || !program || !canvas || disposed || gl.isContextLost()) return
  dirty = false
  syncCanvasSize()
  const rect = canvas.getBoundingClientRect()
  const cssWidth = rect.width
  const cssHeight = rect.height
  if (cssWidth < 2 || cssHeight < 2) return
  const dpr = Math.max(1, gl.drawingBufferWidth / cssWidth)
  const zoom = pageZoom()
  const config = liquidGlassConfig.value

  gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
  gl.clearColor(0, 0, 0, 0)
  // 上一帧的 scissor 会限制 clear 的范围，清屏前必须先关掉
  gl.disable(gl.SCISSOR_TEST)
  gl.clear(gl.COLOR_BUFFER_BIT)
  // 背景还没就绪时整块画布保持透明，卡片看到的就是壁纸本身
  if (!backdropReady || !backdropTexture) return
  gl.enable(gl.SCISSOR_TEST)

  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer)
  const position = gl.getAttribLocation(program, 'aPosition')
  gl.enableVertexAttribArray(position)
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, backdropTexture)
  gl.uniform1i(uniforms.uBackdrop ?? null, 0)
  gl.uniform2f(uniforms.uCanvas ?? null, cssWidth, cssHeight)
  gl.uniform1f(uniforms.uDpr ?? null, dpr)
  gl.uniform1f(uniforms.uFeather ?? null, 0.75)
  gl.uniform1f(uniforms.uSaturation ?? null, config.saturation)

  const scaleR = (config.distortionScale + config.redOffset) * zoom
  const scaleG = (config.distortionScale + config.greenOffset) * zoom
  const scaleB = (config.distortionScale + config.blueOffset) * zoom
  gl.uniform3f(uniforms.uScale ?? null, scaleR, scaleG, scaleB)

  for (const item of items) {
    const box = item.el.getBoundingClientRect()
    if (box.width < 2 || box.height < 2) continue
    if (box.bottom <= rect.top || box.top >= rect.bottom || box.right <= rect.left || box.left >= rect.right) continue
    const texture = ensureMapTexture(item, box.width, box.height)
    if (!texture) continue

    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.uniform1i(uniforms.uMap ?? null, 1)
    gl.uniform2f(uniforms.uRect ?? null, box.left - rect.left, box.top - rect.top)
    gl.uniform2f(uniforms.uSize ?? null, box.width, box.height)
    gl.uniform1f(uniforms.uRadius ?? null, item.clipRadius)

    const x = Math.round((box.left - rect.left) * dpr)
    const y = Math.round((cssHeight - (box.top - rect.top) - box.height) * dpr)
    gl.scissor(x, y, Math.max(0, Math.round(box.width * dpr)), Math.max(0, Math.round(box.height * dpr)))
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
}

/** 注册一张玻璃卡：返回注销函数。渲染器每帧按它的屏幕矩形去画折射。 */
export function registerGlassHost(el: HTMLElement, radius: number): () => void {
  uidSeq += 1
  const item: Item = {
    uid: uidSeq,
    el,
    clipRadius: readClipRadius(el, radius),
    radius,
    texture: null,
    mapKey: '',
    pendingKey: '',
    signature: '',
  }
  items.push(item)
  markDirty()
  return () => {
    const index = items.indexOf(item)
    if (index >= 0) items.splice(index, 1)
    if (gl && item.texture) {
      gl.deleteTexture(item.texture)
      item.texture = null
    }
    markDirty()
  }
}

/** 挂载共享画布（由 components/ui/GlassWebglLayer.vue 调用） */
export function mountGlassWebgl(element: HTMLCanvasElement): () => void {
  canvas = element
  disposed = false
  glassWebglStatus.value = 'init'
  const context = element.getContext('webgl2', {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
  })
  if (!context) {
    glassWebglStatus.value = 'no-webgl'
    canvas = null
    return () => undefined
  }
  gl = context
  program = createProgram()
  if (!program) {
    glassWebglStatus.value = 'shader'
    gl = null
    canvas = null
    return () => undefined
  }
  uniforms = {
    uBackdrop: gl.getUniformLocation(program, 'uBackdrop'),
    uMap: gl.getUniformLocation(program, 'uMap'),
    uCanvas: gl.getUniformLocation(program, 'uCanvas'),
    uRect: gl.getUniformLocation(program, 'uRect'),
    uSize: gl.getUniformLocation(program, 'uSize'),
    uRadius: gl.getUniformLocation(program, 'uRadius'),
    uScale: gl.getUniformLocation(program, 'uScale'),
    uDpr: gl.getUniformLocation(program, 'uDpr'),
    uSaturation: gl.getUniformLocation(program, 'uSaturation'),
    uFeather: gl.getUniformLocation(program, 'uFeather'),
  }
  quadBuffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer)
  // 一个覆盖全屏的三角形：靠 scissor 把每张卡的绘制限制在自己的矩形里
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  backdropTexture = gl.createTexture()
  gl.disable(gl.DEPTH_TEST)
  gl.enable(gl.BLEND)
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.enable(gl.SCISSOR_TEST)

  const onScroll = (): void => markDirty()
  const onResize = (): void => {
    syncCanvasSize()
    markDirty()
  }
  document.addEventListener('scroll', onScroll, { capture: true, passive: true })
  window.addEventListener('resize', onResize)
  // 布局变化兜底：卡片换行/内容变高/悬停位移都不会触发 scroll
  pollTimer = window.setInterval(() => {
    if (layoutChanged()) markDirty()
  }, 120)
  stopConfigWatch = watch(
    liquidGlassConfig,
    () => {
      configVersion += 1
      markDirty()
    },
    { deep: true },
  )

  const onContextLost = (event: Event): void => {
    event.preventDefault()
    backdropReady = false
    glassWebglActive.value = false
    glassWebglStatus.value = 'lost'
  }
  element.addEventListener('webglcontextlost', onContextLost as EventListener)

  syncCanvasSize()
  markDirty()

  return () => {
    disposed = true
    glassWebglActive.value = false
    glassWebglStatus.value = 'disposed'
    document.removeEventListener('scroll', onScroll, { capture: true } as AddEventListenerOptions)
    window.removeEventListener('resize', onResize)
    element.removeEventListener('webglcontextlost', onContextLost as EventListener)
    if (pollTimer !== null) {
      window.clearInterval(pollTimer)
      pollTimer = null
    }
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
    stopConfigWatch?.()
    stopConfigWatch = null
    for (const item of items) {
      if (gl && item.texture) gl.deleteTexture(item.texture)
      item.texture = null
      item.mapKey = ''
      item.pendingKey = ''
    }
    if (gl) {
      if (backdropTexture) gl.deleteTexture(backdropTexture)
      if (quadBuffer) gl.deleteBuffer(quadBuffer)
      if (program) gl.deleteProgram(program)
    }
    backdropTexture = null
    quadBuffer = null
    program = null
    gl = null
    canvas = null
    backdropReady = false
  }
}
