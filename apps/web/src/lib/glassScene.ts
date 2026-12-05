/**
 * 液态玻璃的**单上下文**渲染器。
 *
 * 为什么不用 GlassSurface 自带的 WebGL 路径：那是「每张卡一个 canvas = 一个 WebGL 上下文」，
 * 一屏二十多张玻璃直接超过浏览器上限（Chromium 每页约 16 个活动上下文），
 * 后建的上下文创建失败、静默退回 SVG，于是又掉回个位数帧率。
 *
 * 这里的做法：整块看板只用一个 canvas、一个 WebGL2 上下文，
 * 每帧把可见卡片各自的一块矩形（带圆角裁剪）画进去。上下文数恒为 1。
 *
 * 视觉上必须和 SVG 折射一致，所以位移贴图复用 lib/glassMap 的同一套剖面参数；
 * 仅补一处差异：WebGL 采到的是纯背景图，不含背景上那层黑色遮罩，
 * 由 uTint 按 1-alpha 压暗（数值来自看板的「遮罩暗色程度」）。
 */
import { ref } from 'vue'
import { buildDisplacementCanvas } from './glassMap'
import { glassBackdrop, glassBackdropBlur, glassBackdropTint, liquidGlassConfig } from './liquidGlass'

const VERTEX = `#version 300 es
in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uBackdrop;
uniform sampler2D uMap;
uniform vec2 uCanvas;   // canvas 的 CSS 尺寸
uniform vec2 uRect;     // 卡片左上角（canvas CSS 坐标，y 向下）
uniform vec2 uSize;     // 卡片尺寸
uniform vec2 uOrigin;   // 卡片在背景图中的归一化位置
uniform vec2 uStep;     // 每 CSS 像素对应的归一化步长
uniform vec3 uScale;
uniform ivec2 uChannel;
uniform float uSpread;
uniform float uTint;
uniform float uRadius;
uniform float uDpr;
uniform float uSaturation;
out vec4 outColor;

/** 圆角矩形有向距离：外部 discard，保证折射只画在卡片圆角内 */
float roundedBox(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - halfSize + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec4 bend(vec2 p) {
  vec4 map = texture(uMap, clamp(p / uSize, 0.0, 1.0));
  vec2 shift = vec2(map[uChannel.x], map[uChannel.y]) - 0.5;
  vec2 base = uOrigin + p * uStep;
  vec4 red = texture(uBackdrop, base + shift * uScale.r * uStep);
  vec4 green = texture(uBackdrop, base + shift * uScale.g * uStep);
  vec4 blue = texture(uBackdrop, base + shift * uScale.b * uStep);
  return vec4(red.r, green.g, blue.b, 1.0);
}

void main() {
  // 统一到 CSS 像素：x 直接除 dpr，y 由底部原点翻成顶部原点
  vec2 css = vec2(gl_FragCoord.x / uDpr, uCanvas.y - gl_FragCoord.y / uDpr);
  vec2 p = css - uRect;
  // 圆角必须夹到短边的一半：胶囊按钮的 border-radius 是 999px，
  // 超过半个高度时 SDF 会恒为正，整块被 discard —— 胶囊上就完全看不到玻璃了。
  float r = clamp(uRadius, 0.0, min(uSize.x, uSize.y) * 0.5);
  float d = roundedBox(p - uSize * 0.5, uSize * 0.5, r);
  if (d > 0.0) discard;

  vec4 color = vec4(0.0);
  // 每像素 3 次纹理采样已经够贵了；5x5 高斯（75 次采样）在手机 GPU 上能把
  // 绘制时间推到看门狗阈值，直接导致 WebGL 上下文被重置。只有明显的大模糊才走这条路。
  if (uSpread < 0.35) {
    color = bend(p);
  } else {
    float total = 0.0;
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 offset = vec2(float(i), float(j)) * uSpread * 0.8;
        float weight = exp(-dot(offset, offset) / (2.0 * uSpread * uSpread));
        color += bend(p + offset) * weight;
        total += weight;
      }
    }
    color /= total;
  }
  vec3 rgb = color.rgb * (1.0 - uTint);
  // 折射饱和度（设置里的「折射饱和度」）
  float luma = dot(rgb, vec3(0.299, 0.587, 0.114));
  rgb = clamp(mix(vec3(luma), rgb, uSaturation), 0.0, 1.0);
  outColor = vec4(rgb, 1.0);
}`

interface Item {
  el: HTMLElement
  radius: number
}

/** 共享渲染器是否已挂载（GlassLayer 据此决定要不要自己画） */
export const sceneActive = ref(false)
/**
 * 共享渲染器是否已失效（WebGL 上下文丢失且没能恢复）。
 * 一旦失效，卡片会自动退回原来的逐卡 SVG 折射——宁可慢，也不能白屏。
 */
export const sceneFailed = ref(false)
/** 现场状态原因，调试角标用：ok / no-webgl / shader / lost / retry */
export const sceneStatus = ref('init')
/** 位移贴图加载状态，调试角标用：loaded 已就绪张数 / total 用到的总张数 */
export const mapStats = ref({ loaded: 0, total: 0, error: false })
/** 绘制统计：frames 实际完成的绘制帧数、items 最近一帧画了几张卡、errors 抛错次数 */
export const drawStats = ref({ frames: 0, items: 0, errors: 0 })

let canvas: HTMLCanvasElement | null = null
let gl: WebGL2RenderingContext | null = null
let program: WebGLProgram | null = null
const uniforms: Record<string, WebGLUniformLocation | null> = {}
let backdropTexture: WebGLTexture | null = null
let backdropKey = ''
let items: Item[] = []
let frame = 0
let dirty = true
let dpr = 1

const maps = new Map<string, WebGLTexture | null>()
function compile(g: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const s = g.createShader(type)
  if (!s) return null
  g.shaderSource(s, source)
  g.compileShader(s)
  if (g.getShaderParameter(s, g.COMPILE_STATUS)) return s
  return null
}

/**
 * 位移贴图画成一个 canvas 后直接上传（同步）。
 * 旧的 data URL + Image 方案要等解码，而且依赖 SVG 内的 mix-blend-mode；
 * 一旦混合没生效整图就是纯色，位移恒为 0，表现为「有玻璃、没折射」。 
 */
function ensureMapTexture(w: number, h: number, scale: number, bend: number): WebGLTexture | null {
  if (!gl) return null
  const key = Math.round(w) + 'x' + Math.round(h) + '|' + scale + '|' + bend
  const cached = maps.get(key)
  if (cached) return cached
  // 缓存上限：卡片尺寸/断点变化会不断产生新的键，不设上限会一直吃显存
  if (maps.size >= 48) {
    for (const texture of maps.values()) {
      if (texture) gl.deleteTexture(texture)
    }
    maps.clear()
  }
  const tex = gl.createTexture()
  maps.set(key, tex)
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  const canvasMap = buildDisplacementCanvas(w, h, scale, bend)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvasMap)
  if (debugOn) mapStats.value = { loaded: mapStats.value.loaded + 1, total: maps.size, error: mapStats.value.error }
  return tex
}

/** CORS 安全的纹理图副本：直接上传页面里的 <img> 时，跨域图会被标记 tainted 并抛 SecurityError */
const textureImages = new Map<string, HTMLImageElement>()

function ensureTextureImage(url: string): HTMLImageElement | null {
  if (!url) return null
  const cached = textureImages.get(url)
  if (cached) return cached.complete && cached.naturalWidth ? cached : null
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.onload = () => {
    markDirty()
  }
  img.onerror = () => {
    sceneStatus.value = 'wallpaper-cors'
    console.warn('[glass-scene] 背景图无法作为纹理（跨域或加载失败）')
  }
  img.src = url
  textureImages.set(url, img)
  return null
}

/** 视口尺寸的「拍平」背景纹理：按页面最终呈现（cover + 1.05 缩放）预先画好 */
let flatCanvas: HTMLCanvasElement | null = null

/** 调试角标是否开启（?glassdebug=1）：关着的时候不更新统计状态，避免每帧触发响应式通知 */
const debugOn = typeof window !== 'undefined' && window.location.search.includes('glassdebug')

/** 当前背景纹理用的像素倍率（先 1 后升级到 dpr） */
let currentRatio = 0
let upgradeScheduled = false

/** 背景/视口/模糊/倍率对应的缓存键 */
function backdropKeyFor(ratio: number): string {
  const node = glassBackdrop.value
  if (!node) return ''
  const url = node.currentSrc || node.src
  const cssW = Math.max(1, Math.round(window.innerWidth))
  const cssH = Math.max(1, Math.round(window.innerHeight))
  const blurPx = Math.min(40, Math.max(0, glassBackdropBlur.value))
  return url + '|' + cssW + 'x' + cssH + '@' + ratio + 'b' + blurPx
}

/** 真正把背景画成纹理并上传；ratio 为像素倍率 */
function buildBackdrop(ratio: number): boolean {
  if (!gl) return false
  const node = glassBackdrop.value
  if (!node || !node.complete || !node.naturalWidth) return false
  const url = node.currentSrc || node.src
  const img = ensureTextureImage(url)
  if (!img) return false

  const cssW = Math.max(1, Math.round(window.innerWidth))
  const cssH = Math.max(1, Math.round(window.innerHeight))
  const blurPx = Math.min(40, Math.max(0, glassBackdropBlur.value))
  const pw = Math.max(1, Math.round(cssW * ratio))
  const ph = Math.max(1, Math.round(cssH * ratio))
  if (!flatCanvas) flatCanvas = document.createElement('canvas')
  flatCanvas.width = pw
  flatCanvas.height = ph
  const ctx = flatCanvas.getContext('2d')
  if (!ctx) return false
  ctx.clearRect(0, 0, pw, ph)
  ctx.filter = blurPx > 0 ? 'blur(' + (blurPx * ratio).toFixed(2) + 'px)' : 'none'
  const nw = img.naturalWidth
  const nh = img.naturalHeight
  const cover = Math.max(pw / nw, ph / nh) * 1.05
  const dw = nw * cover
  const dh = nh * cover
  ctx.drawImage(img, (pw - dw) / 2, (ph - dh) / 2, dw, dh)
  ctx.filter = 'none'

  if (!backdropTexture) backdropTexture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, backdropTexture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  try {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, flatCanvas)
  } catch (error) {
    sceneStatus.value = 'wallpaper-tainted'
    console.warn('[glass-scene] 背景纹理上传失败', error)
    return false
  }
  currentRatio = ratio
  backdropKey = backdropKeyFor(ratio)
  return true
}

/** 空闲时把纹理升级到设备像素（首帧不等它，模糊一点也先能看） */
function scheduleUpgrade(): void {
  if (upgradeScheduled || currentRatio >= dpr || dpr <= 1) return
  upgradeScheduled = true
  const run = (): void => {
    upgradeScheduled = false
    if (buildBackdrop(dpr)) markDirty()
  }
  const idle = (window as any).requestIdleCallback
  if (typeof idle === 'function') idle(run, { timeout: 1500 })
  else window.setTimeout(run, 240)
}

/**
 * 背景纹理是否就绪。
 * 首次或尺寸变化时**同步**用 1 倍构建（很便宜），保证这一帧就能画出来；
 * 高清版交给空闲回调升级——上一版整个塞进空闲回调，主线程忙时迟迟不执行，
 * 表现为 draw 0/0、玻璃层根本不工作。
 */
function ensureBackdrop(): boolean {
  if (!gl) return false
  const node = glassBackdrop.value
  if (!node || !node.complete || !node.naturalWidth) return false
  if (backdropKey === backdropKeyFor(currentRatio)) return true
  if (!buildBackdrop(1)) return false
  scheduleUpgrade()
  return true
}

function draw(): void {
  try {
    drawInner()
  } catch (error) {
    drawStats.value = { ...drawStats.value, errors: drawStats.value.errors + 1 }
    const message = error instanceof Error ? error.name + ': ' + error.message : String(error)
    // 把异常原文塞进状态里，方便在 ?glassdebug=1 角标上直接看到
    sceneStatus.value = 'err ' + message.slice(0, 48)
    console.warn('[glass-scene] 绘制异常', error)
  }
}

/** 画布上是否还有上一帧的内容（用于「没有背景图时只清一次」） */
let canvasHasContent = false

function clearCanvasOnce(): void {
  if (!gl || !canvas || !canvasHasContent) return
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  gl.viewport(0, 0, canvas.width, canvas.height)
  gl.disable(gl.SCISSOR_TEST)
  gl.clearColor(0, 0, 0, 0)
  gl.clear(gl.COLOR_BUFFER_BIT)
  canvasHasContent = false
}

function drawInner(): void {
  if (!gl || !canvas || !program) return
  const img = glassBackdrop.value
  if (!img) {
    // 没有可采样的背景（删壁纸、关背景、采样图加载失败）时必须清屏，
    // 否则上一帧画上去的玻璃块会一直留在画布上变成残留色块
    clearCanvasOnce()
    return
  }
  // WebGL 上下文只有一个，背景纹理也只需要上传一次；换壁纸/换设备尺寸时自动重传
  if (!ensureBackdrop()) return
  const cfg = liquidGlassConfig.value
  const cssW = window.innerWidth
  const cssH = window.innerHeight
  const nextDpr = Math.min(2, window.devicePixelRatio || 1)
  if (dpr !== nextDpr || canvas.width !== Math.round(cssW * nextDpr) || canvas.height !== Math.round(cssH * nextDpr)) {
    dpr = nextDpr
    canvas.width = Math.max(1, Math.round(cssW * dpr))
    canvas.height = Math.max(1, Math.round(cssH * dpr))
  }
  // viewport 覆盖整块画布，具体每张卡用 scissor 裁
  gl.viewport(0, 0, canvas.width, canvas.height)
  gl.clearColor(0, 0, 0, 0)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.enable(gl.SCISSOR_TEST)
  gl.useProgram(program)
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, backdropTexture)
  gl.uniform1i(uniforms.uBackdrop, 0)
  gl.uniform1f(uniforms.uDpr, dpr)
  gl.uniform2f(uniforms.uCanvas, cssW, cssH)
  const tint = Number.isFinite(glassBackdropTint.value) ? glassBackdropTint.value : 0
  gl.uniform1f(uniforms.uTint, Math.min(1, Math.max(0, tint)))

  let drawn = 0
  for (const item of items) {
    const rect = item.el.getBoundingClientRect()
    if (!rect.width || !rect.height) continue
    if (rect.bottom <= 0 || rect.top >= cssH || rect.right <= 0 || rect.left >= cssW) continue
    // 先切到 1 号单元再建贴图：ensureMapTexture 内部会把新纹理绑到「当前激活单元」，
    // 若此刻还停在 0 号，就会把背景纹理顶掉，第一帧采到灰度贴图（表现为灰卡片，
    // 滚动一次重绘才恢复）。
    gl.activeTexture(gl.TEXTURE1)
    const mapTex = ensureMapTexture(rect.width, rect.height, cfg.distortionScale, cfg.edgeBend)
    if (!mapTex) continue
    // 背景纹理固定在 0 号，每张卡重绑一次，避免被其它绑定影响
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, backdropTexture)
    gl.uniform1i(uniforms.uBackdrop, 0)
    // 视口必须落在画布内：卡片部分滚出屏幕时 vy 会变负，
    // 负的 viewport 是非法值，整块不会再画（也是「满了帧但没画面」的成因之一）
    const vx = Math.max(0, Math.round(rect.left * dpr))
    const vy = Math.max(0, Math.round((cssH - rect.bottom) * dpr))
    const vw = Math.max(1, Math.min(Math.round(rect.width * dpr), Math.round(cssW * dpr) - vx))
    const vh = Math.max(1, Math.min(Math.round(rect.height * dpr), Math.round(cssH * dpr) - vy))
    // 只用 scissor 限定范围：viewport 每张卡切一次会做无谓的状态切换，
    // 而 gl_FragCoord 与 viewport 无关，裁剪交给 scissor 就够。
    gl.scissor(vx, vy, vw, vh)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, mapTex)
    gl.uniform1i(uniforms.uMap, 1)
    gl.uniform2f(uniforms.uRect, rect.left, rect.top)
    gl.uniform2f(uniforms.uSize, rect.width, rect.height)
    // 纹理是「视口大小的拍平背景」，所以屏幕坐标直接除以视口尺寸即可
    gl.uniform2f(uniforms.uOrigin, rect.left / cssW, rect.top / cssH)
    gl.uniform2f(uniforms.uStep, 1 / cssW, 1 / cssH)
    gl.uniform3f(
      uniforms.uScale,
      cfg.distortionScale + cfg.redOffset,
      cfg.distortionScale + cfg.greenOffset,
      cfg.distortionScale + cfg.blueOffset,
    )
    gl.uniform2i(
      uniforms.uChannel,
      cfg.xChannel === 'R' ? 0 : cfg.xChannel === 'G' ? 1 : cfg.xChannel === 'B' ? 2 : 3,
      cfg.yChannel === 'R' ? 0 : cfg.yChannel === 'G' ? 1 : cfg.yChannel === 'B' ? 2 : 3,
    )
    // NaN 进着色器在部分手机 GPU 上会渲染成整片白，所有数值先过一遍守卫
    const spread = Number.isFinite(cfg.displace) ? Math.max(0, cfg.displace) : 0
    const saturation = Number.isFinite(cfg.saturation) ? Math.max(0, cfg.saturation) : 1
    gl.uniform1f(uniforms.uSpread, spread)
    gl.uniform1f(uniforms.uSaturation, saturation)
    gl.uniform1f(uniforms.uRadius, Math.max(0, item.radius))
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    drawn += 1
  }
  gl.disable(gl.SCISSOR_TEST)
  canvasHasContent = drawn > 0
  if (debugOn) drawStats.value = { frames: drawStats.value.frames + 1, items: drawn, errors: drawStats.value.errors }
}

function loop(): void {
  frame = 0
  if (!dirty) return
  dirty = false
  draw()
  schedule()
}

function schedule(): void {
  if (frame) return
  frame = requestAnimationFrame(loop)
}

function markDirty(): void {
  dirty = true
  schedule()
}

function buildProgram(): boolean {
  if (!gl) return false
  const vs = compile(gl, gl.VERTEX_SHADER, VERTEX)
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT)
  if (!vs || !fs) {
    sceneStatus.value = 'shader'
    return false
  }
  const next = gl.createProgram()
  if (!next) return false
  gl.attachShader(next, vs)
  gl.attachShader(next, fs)
  gl.bindAttribLocation(next, 0, 'aPosition')
  gl.linkProgram(next)
  if (!gl.getProgramParameter(next, gl.LINK_STATUS)) {
    sceneStatus.value = 'program'
    return false
  }
  program = next
  ;['uBackdrop','uMap','uCanvas','uRect','uSize','uOrigin','uStep','uScale','uChannel','uSpread','uTint','uRadius','uDpr','uSaturation']
    .forEach((name) => { uniforms[name] = gl!.getUniformLocation(next, name) })
  return true
}

/** 把共享 canvas 挂到宿主元素上（由 GlassSceneLayer 调用） */
export function mountScene(el: HTMLCanvasElement): () => void {
  canvas = el
  gl = el.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false })
  if (!gl) {
    sceneStatus.value = 'no-webgl'
    sceneFailed.value = true
    return () => {}
  }
  // 新上下文里没有任何纹理：必须清掉上一轮上下文的缓存键，
  // 否则 ensureBackdrop/ensureMapTexture 会以为「已经传过」而跳过上传，
  // 采样空纹理的结果就是整块卡片变黑。
  backdropTexture = null
  backdropKey = ''
  maps.clear()
  if (!buildProgram()) {
    sceneFailed.value = true
    return () => {}
  }
  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

  // 上下文丢失（驱动重置、GPU 进程崩溃、上下文数量超限）时不要整块看板变空：
  // 标记失效，卡片退回原来的 SVG 折射，至少画面是对的。
  el.addEventListener('webglcontextlost', (event) => {
    event.preventDefault()
    sceneStatus.value = 'lost'
    sceneFailed.value = true
    console.warn('[glass-scene] WebGL 上下文丢失，液态玻璃已回退到 SVG 折射')
  })

  // 滚动时立即绘制：等到下一次 rAF 常常已经错过这一帧的合成，看起来就「跟不上」。
  // 用 drawing 标志防止重入。
  //
  // 起步那一帧要额外补画一次：从静止转滚动时，第一个 scroll 事件里读到的位置
  // 可能还是移动前的（合成器先动、主线程后收到），按旧位置画就会滞后一帧；
  // 连续滚动时每个事件都跟得上，所以只在「静默后第一次滚动」补一帧。
  let lastScrollAt = 0
  const onScroll = () => {
    const now = performance.now()
    const starting = now - lastScrollAt > 200
    lastScrollAt = now
    // 触屏/高刷屏一次滚动会派发多个事件，逐次同步绘制会在同一帧里重画好几遍；
    // 平时只置脏交给 rAF 合并，只有「从静止刚开始滚」时才同步补一帧消除起步延迟。
    if (starting) draw()
    markDirty()
  }
  const onResize = () => markDirty()
  window.addEventListener('scroll', onScroll, { capture: true, passive: true })
  window.addEventListener('resize', onResize)
  sceneActive.value = true
  sceneStatus.value = 'ok'
  markDirty()

  return () => {
    window.removeEventListener('scroll', onScroll, { capture: true })
    window.removeEventListener('resize', onResize)
    cancelAnimationFrame(frame)
    frame = 0
    // 注意：不要在这里清空 items。上下文丢失后会自动重建，
    // 重建时卡片仍然是那批 DOM，清空后它们不会重新登记，结果就是「帧数满、一张都没画」。
    program = null
    gl = null
    canvas = null
    sceneActive.value = false
  }
}

/** 注册一张卡片：返回注销函数 */
export function registerGlass(el: HTMLElement, radius: number): () => void {
  const item: Item = { el, radius }
  items.push(item)
  markDirty()
  return () => {
    items = items.filter((x) => x !== item)
    markDirty()
  }
}
