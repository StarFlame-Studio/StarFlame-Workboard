/**
 * 液态玻璃的单上下文渲染器：整块看板只用 1 个 canvas。
 * 每卡一个 canvas 会撞浏览器上下文上限（约 16 个），超限后静默退回 SVG 的 CPU 光栅化，
 * 那才是滚动只有个位数帧率的根因。
 */
import { debugFlag } from './nav'
import { ref } from 'vue'
import { buildDisplacementCanvas } from './glassMap'
import { glassBackdrop, glassBackdropBlur, glassBackdropTint, liquidGlassConfig } from './liquidGlassSettings'

const VERTEX = `#version 300 es
in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uBackdrop;
uniform sampler2D uMap;
uniform sampler2D uBlurTex;
uniform vec2 uCanvas;   // canvas 的 CSS 尺寸
uniform vec2 uRect;     // 卡片左上角（canvas CSS 坐标，y 向下）
uniform vec2 uSize;     // 卡片尺寸
uniform vec2 uOrigin;   // 卡片在背景图中的归一化位置
uniform vec2 uStep;     // 每 CSS 像素对应的归一化步长
uniform vec3 uScale;
uniform ivec2 uChannel;
uniform float uSpread;
uniform float uBlur;
uniform float uBlurMix;
uniform float uTint;
uniform float uRadius;
uniform float uDpr;
uniform float uSaturation;
out vec4 outColor;

/** 圆角矩形有向距离：外部 discard，保证折射只画在卡片圆角内。 */
float roundedBox(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - halfSize + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec4 bend(vec2 p) {
  vec4 map = texture(uMap, clamp(p / uSize, 0.0, 1.0));
  vec2 shift = vec2(map[uChannel.x], map[uChannel.y]) - 0.5;
  vec2 base = uOrigin + p * uStep;
  // 关键：模糊用「低分辨率的同一张背景」来近似 —— 纹理放大 + 线性过滤本身就是平滑模糊，
  // 比在着色器里做多点赞样干净得多（后者会在高对比边缘复刻出块状鬼影）。
  vec2 oRed = base + shift * uScale.r * uStep;
  vec2 oGreen = base + shift * uScale.g * uStep;
  vec2 oBlue = base + shift * uScale.b * uStep;
  vec4 red = mix(texture(uBackdrop, oRed), texture(uBlurTex, oRed), uBlurMix);
  vec4 green = mix(texture(uBackdrop, oGreen), texture(uBlurTex, oGreen), uBlurMix);
  vec4 blue = mix(texture(uBackdrop, oBlue), texture(uBlurTex, oBlue), uBlurMix);
  return vec4(red.r, green.g, blue.b, 1.0);
}

void main() {
  // 统一到 CSS 像素：x 直接除 dpr，y 由底部原点翻成顶部原点
  vec2 css = vec2(gl_FragCoord.x / uDpr, uCanvas.y - gl_FragCoord.y / uDpr);
  vec2 p = css - uRect;
  // 圆角必须夹到短边的一半：胶囊按钮的 border-radius 是 999px， 超过半个高度时 SDF 会恒为正，整块被 discard —— 胶囊上就完全看不到玻璃了。
  float r = clamp(uRadius, 0.0, min(uSize.x, uSize.y) * 0.5);
  float d = roundedBox(p - uSize * 0.5, uSize * 0.5, r);
  if (d > 0.0) discard;

  vec4 color = vec4(0.0);
  // 每像素 3 次纹理采样已经够贵了；5x5 高斯（75 次采样）在手机 GPU 上会把
  // 绘制时间推到看门狗阈值，直接导致 WebGL 上下文被重置。
  // uBlur 用来对齐逐卡 SVG 版叠在折射结果上的 blur(refractBlur)。
  float radius = max(uSpread, uBlur);
  if (radius < 0.35) {
    color = bend(p);
  } else {
    float total = 0.0;
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 offset = vec2(float(i), float(j)) * radius * 0.8;
        float weight = exp(-dot(offset, offset) / (2.0 * radius * radius));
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

interface ClipAncestor {
  el: HTMLElement
  x: boolean
  y: boolean
}

interface Item {
  el: HTMLElement
  radius: number
  /** 会裁剪的祖先缓存（内部滚动容器等）；父节点变化时重算 */
  clips?: ClipAncestor[]
  clipParent?: HTMLElement | null
}

/** 共享渲染器是否已挂载（GlassLayer 据此决定要不要自己画）。 */
export const sceneActive = ref(false)
/** 共享渲染器是否已失效（WebGL 上下文丢失且没能恢复）。 */
export const sceneFailed = ref(false)

/** 失败原因：只有 context-lost 可恢复，其余永久失败（原先布尔值会被重试无条件清除） */
export type SceneFailReason =
  | 'none'
  | 'context-lost'
  | 'no-webgl'
  | 'shader'
  | 'wallpaper-cors'
  | 'texture-tainted'
  | 'stalled'
export const sceneFailReason = ref<SceneFailReason>('none')

/** 统一的失败入口：同时记录原因，并让角标显示出来 */
export function failScene(reason: Exclude<SceneFailReason, 'none'>): void {
  sceneFailReason.value = reason
  sceneFailed.value = true
  sceneStatus.value = reason
}
/** 现场状态原因，调试角标用：ok / no-webgl / shader / lost / retry。 */
export const sceneStatus = ref('init')
/** 位移贴图加载状态，调试角标用：loaded 已就绪张数 / total 用到的总张数。 */
export const mapStats = ref({ loaded: 0, total: 0, error: false })
/** 绘制统计：frames 实际完成的绘制帧数、items 最近一帧画了几张卡、errors 抛错次数。 */
export const drawStats = ref({ frames: 0, items: 0, errors: 0 })

/**
 * 绘制性能统计（?debug=1 下才更新，避免平时每帧触发响应式通知）：
 * 单次 draw 耗时（平均/最大）、实际绘制频率、最近一帧画出的卡片数、
 * 以及「滚动事件 → 实际开始绘制」的延迟（平均/最大）。
 * 用来区分「看起来不卡但绘制很慢」和「绘制很快但滚动合成不同步」。
 */
export const perfStats = ref({
  drawAvgMs: 0,
  drawMaxMs: 0,
  drawsPerSec: 0,
  visible: 0,
  scrollDelayAvgMs: 0,
  scrollDelayMaxMs: 0,
  backdropMaxMs: 0,
  mapMaxMs: 0,
  glMaxMs: 0,
  domMaxMs: 0,
  clearMaxMs: 0,
  predictLeadMs: 0,
  predictPx: 0,
  scrollVelocity: 0,
  canvasW: 0,
  canvasH: 0,
  canvasPx: 0,
  bufferW: 0,
  bufferH: 0,
})

/** 性能统计累加器：每 500ms 结算一次写入 perfStats */
const perf = {
  drawSum: 0,
  drawCount: 0,
  drawMax: 0,
  windowStart: 0,
  windowDraws: 0,
  visible: 0,
  /** 第一次滚动事件的时间（还没绘制前）；绘制开始时清 0 */
  scrollAt: 0,
  scrollDelaySum: 0,
  scrollDelayCount: 0,
  scrollDelayMax: 0,
  /** 分项耗时最大值（debug）：背景纹理、位移贴图、gl 调用 */
  backdropMax: 0,
  mapMax: 0,
  glMax: 0,
  domMax: 0,
  clearMax: 0,
  predictLeadMs: 0,
  predictPx: 0,
  scrollVelocity: 0,
  canvasW: 0,
  canvasH: 0,
  canvasPx: 0,
  bufferW: 0,
  bufferH: 0,
}

let canvas: HTMLCanvasElement | null = null
let gl: WebGL2RenderingContext | null = null
let program: WebGLProgram | null = null
const uniforms: Record<string, WebGLUniformLocation | null> = {}
let backdropTexture: WebGLTexture | null = null
let backdropBlurTexture: WebGLTexture | null = null
/** 当前模糊纹理对应的半径（参数变化时重建） */
let blurKey = ''
/** 拍平背景的版本号：换壁纸/尺寸后模糊纹理要跟着重建 */
let backdropVersion = 0
let backdropKey = ''
let items: Item[] = []
let frame = 0
let dirty = true
let dpr = 1
/** WebGL 设备限制：内容坐标画布可能很长，renderScale 必须同时受面积预算与设备最大尺寸约束 */
let glMaxRenderSize = 4096
let glMaxViewportW = 4096
let glMaxViewportH = 4096
/** 滚动活跃到期时间：期间每帧都绘制（滚动事件可能被浏览器合并/降频，只靠 scroll 事件会少画） */
let scrollUntil = 0

/* ----------------------------------------------------------------------------
 * A3 方案 A：滚动预测（只用于背景采样，不用于几何）
 * --------------------------------------------------------------------------
 * 内容坐标模式下画布随合成器滚动，几何已经同步；壁纸固定视口，玻璃内采样
 * uOrigin 仍依赖当前 scrollTop。WebGL 画布提交会比合成器滚动晚一帧，
 * 所以按「当前 scrollTop」采样会晚一帧 → 滚动中玻璃内壁纸画面抖动。
 * 这里根据连续 RAF 采样到的 scrollTop 变化估算速度，用 lead 毫秒预测下一帧
 * 显示时卡片的视口位置（只改采样 uOrigin，不改 uRect），试图抵消一帧延迟。
 * lead 默认关闭（0）；真机可用 ?glasslead=8/16/24/32 对比标定。
 */
let contentScrollVelocity = 0
let lastScrollTopSample = 0
let lastScrollSampleAt = 0
let lastMovingAt = 0
const predictLeadMs = (() => {
  if (typeof window === 'undefined') return 0
  try {
    const matched = String(window.location.search).match(/[?&]glasslead=(-?\d+(?:\.\d+)?)/)
    if (matched) {
      const value = Number(matched[1])
      if (Number.isFinite(value)) return Math.max(0, Math.min(64, value))
    }
  } catch {
    // 忽略解析失败
  }
  return 0
})()

/**
 * 根据连续 RAF 采样到的 scrollTop 变化估算滚动速度（px/ms）。
 * 不能用「距上次 scroll 事件超过 80ms」来归零：浏览器会合并/延迟 scroll 事件，
 * 主线程 rAF 持续在跑时 scrollTop 仍可能在变化，按事件时间归零会让预测突然失效。
 * 只有连续采样发现 scrollTop 确实没变（<0.05px）超过 80ms 才归零。
 */
function sampleContentScrollVelocity(now: number): void {
  const scroller = contentScroller
  if (!scroller) return
  const top = scroller.scrollTop
  const dt = now - lastScrollSampleAt
  const delta = top - lastScrollTopSample
  if (lastScrollSampleAt > 0 && dt > 0.5 && Math.abs(delta) > 0.05) {
    const instant = delta / dt
    contentScrollVelocity = contentScrollVelocity * 0.3 + instant * 0.7
    lastMovingAt = now
  } else if (now - lastMovingAt > 80) {
    contentScrollVelocity = 0
  }
  lastScrollTopSample = top
  lastScrollSampleAt = now
}

const maps = new Map<string, WebGLTexture | null>()
function compile(g: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const s = g.createShader(type)
  if (!s) return null
  g.shaderSource(s, source)
  g.compileShader(s)
  if (g.getShaderParameter(s, g.COMPILE_STATUS)) return s
  console.warn('[glass-scene] 着色器编译失败', g.getShaderInfoLog(s))
  return null
}

/** 位移贴图画成一个 canvas 后直接上传（同步）。 */
function ensureMapTexture(
  w: number,
  h: number,
  scale: number,
  borderWidth: number,
  blur: number,
  brightness: number,
  neutralOpacity: number,
  radius: number,
): WebGLTexture | null {
  if (!gl) return null
  const key =
    Math.round(w) + 'x' + Math.round(h) + '|' + scale + '|' + borderWidth + '|' + blur + '|' + brightness + '|' + neutralOpacity + '|' + Math.round(radius)
  const cached = maps.get(key)
  if (cached) return cached
  // 缓存上限：卡片尺寸/断点变化会不断产生新的键，不设上限会一直吃显存
  if (maps.size >= 48) {
    for (const texture of maps.values()) {
      if (texture) gl.deleteTexture(texture)
    }
    maps.clear()
  mapStats.value = { loaded: 0, total: 0, error: false }
  }
  const tex = gl.createTexture()
  maps.set(key, tex)
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  const mapScale = Math.min(2, Math.max(1, dpr))
  const canvasMap = buildDisplacementCanvas(
    w * mapScale,
    h * mapScale,
    scale,
    borderWidth,
    blur * mapScale,
    brightness,
    neutralOpacity,
    radius * mapScale,
  )
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvasMap)
  if (debugOn) mapStats.value = { loaded: mapStats.value.loaded + 1, total: maps.size, error: mapStats.value.error }
  return tex
}

/** CORS 安全的纹理图副本：直接上传页面里的 <img> 时，跨域图会被标记 tainted 并抛 SecurityError。 */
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
    // 坏图不能留在缓存里，否则下次检查直接返回 null，连失败事件都不会再触发
    textureImages.delete(url)
    failScene('wallpaper-cors')
    console.warn('[glass-scene] 背景图无法作为纹理（跨域或加载失败），回退逐卡折射')
  }
  img.src = url
  textureImages.set(url, img)
  return null
}

/** 视口尺寸的「拍平」背景纹理：按页面最终呈现（cover + 1.05 缩放）预先画好。 */
let flatCanvas: HTMLCanvasElement | null = null
let blurCanvas: HTMLCanvasElement | null = null

/** 调试角标是否开启（?debug=1）：关着的时候不更新统计状态，避免每帧触发响应式通知。 */
const debugOn = typeof window !== 'undefined' && debugFlag()

/** 当前背景纹理用的像素倍率（先 1 后升级到 dpr）。 */
let currentRatio = 0
let upgradeScheduled = false

/**
 * 画布的「实际渲染尺寸」（CSS 像素，含页面 zoom 后的视觉尺寸）。
 *
 * 不能用 window.innerWidth / innerHeight：它们包含纵向滚动条的宽度，
 * 而固定定位的玻璃画布 / 壁纸只占 clientWidth 宽。4K 三列卡片时这个差值
 * 会按 x 比例放大 —— 第 2 列玻璃整体左移几 px，第 3 列更明显（约 10px）。
 * getBoundingClientRect() 与卡片 rect 同一坐标系，直接用它。
 */
function sceneSize(): { cssW: number; cssH: number } {
  if (canvas) {
    const rect = canvas.getBoundingClientRect()
    if (rect.width > 0.5 && rect.height > 0.5) {
      return { cssW: Math.max(1, Math.round(rect.width)), cssH: Math.max(1, Math.round(rect.height)) }
    }
  }
  return {
    cssW: Math.max(1, Math.round(window.innerWidth)),
    cssH: Math.max(1, Math.round(window.innerHeight)),
  }
}

/* ----------------------------------------------------------------------------
 * A3：内容坐标玻璃画布（把画布放进滚动内容里，让浏览器合成器带着它一起滚）
 * --------------------------------------------------------------------------
 * 固定画布必须靠 JS 在 rAF 里按卡片新位置重画，而合成器滚动不等待 JS：
 * 即使滚动期间我们 58 次/s 都在画（接近 fps），WebGL 画布提交仍会晚一帧，
 * 快速滚动时玻璃边缘会比卡片滞后 20~30px。
 * 把同一个画布作为 .board-content 的绝对定位子元素、尺寸设为整段滚动内容高度，
 * 画布就会随内容一起被合成器滚动：
 *  · 卡片与玻璃在任何滚动速度下都严格同层同帧移动（不再依赖 JS 重画位置）；
 *  · JS 仍按滚动位置重画，但只影响「玻璃里折射的壁纸内容」是否最新，不再影响边界对齐；
 *  · 壁纸仍是 fixed 视口，所以采样 uOrigin 仍传卡片当前视口坐标（见 drawInner）。
 * 高度按内容总高算（排除画布自身），并限制总像素预算避免 4K 显存过大；
 * 找不到 .board-content 或内容尺寸异常时保持旧的固定画布实现。
 */
let contentMode = false
let contentScroller: HTMLElement | null = null
let canvasHome: HTMLElement | null = null
let contentCssW = 0
let contentCssH = 0
/** 内容高度只在布局可能变化时重算（滚动中每帧重算可能因小数舍入让 canvas 高度抖动 1px，
 *  canvas 高度一变 scrollHeight 就变 → 整页抖/底部多出黑边/滚动条）。 */
let contentBoxDirty = true
/** 固定定位的 0 内容探针：用来量「旧版固定画布 / 壁纸」实际占的视口尺寸。
 *  不能用 .bg-image 的 rect：它有 transform: scale(1.05)，量出来会大 5%，导致折射背景缩放错位；
 *  也不建议 window.innerWidth：桌面端 html zoom 后与布局坐标不一致（4K 偏移就是这么来的）。 */
let viewportProbe: HTMLDivElement | null = null

/** 是否启用内容坐标画布。?glassscroll=fixed 或 localStorage 可回退旧实现对比用 */
function contentScrollEnabled(): boolean {
  if (typeof window === 'undefined') return false
  try {
    if (window.location.search.includes('glassscroll=fixed')) return false
    if (localStorage.getItem('sf.experiment.glassScroll') === 'fixed') return false
  } catch {
    // 隐私模式 / 无 localStorage：用默认值
  }
  return true
}

/** 画布采样用的「视口尺寸」：固定壁纸/背景图实际占的区域（内容坐标模式下与画布尺寸不同） */
function viewportSize(): { cssW: number; cssH: number } {
  if (contentMode) {
    if (typeof document !== 'undefined') {
      if (!viewportProbe || !viewportProbe.isConnected) {
        const probe = document.createElement('div')
        probe.setAttribute('aria-hidden', 'true')
        probe.style.cssText =
          'position:fixed;inset:0;width:100%;height:100%;visibility:hidden;pointer-events:none;z-index:-1;'
        document.body.appendChild(probe)
        viewportProbe = probe
      }
      const rect = viewportProbe.getBoundingClientRect()
      if (rect.width > 0.5 && rect.height > 0.5) {
        return { cssW: Math.max(1, Math.round(rect.width)), cssH: Math.max(1, Math.round(rect.height)) }
      }
    }
    return {
      cssW: Math.max(1, Math.round(document.documentElement.clientWidth)),
      cssH: Math.max(1, Math.round(window.innerHeight)),
    }
  }
  return sceneSize()
}

/** 把共享画布挂到滚动容器里，改成内容坐标（绝对定位、随内容滚动） */
function attachCanvasToScroller(scroller: HTMLElement): void {
  if (!canvas) return
  if (!canvasHome || !canvasHome.isConnected) canvasHome = canvas.parentElement
  if (canvas.parentElement !== scroller) scroller.prepend(canvas)
  canvas.classList.add('glass-scene--content')
  // 内联样式优先于组件 scoped 的 fixed/inset/100% 样式
  canvas.style.position = 'absolute'
  canvas.style.inset = 'auto'
  canvas.style.left = '0'
  canvas.style.top = '0'
  canvas.style.zIndex = '0'
  canvas.style.width = '0px'
  canvas.style.height = '0px'
  document.documentElement.classList.add('sf-glass-scroll-content')
  contentScroller = scroller
  contentMode = true
  contentCssW = 0
  contentCssH = 0
  contentBoxDirty = true
}

/** 退出内容坐标模式：恢复固定画布样式（回退/卸载/切换渲染方式时用） */
function detachContentCanvas(): void {
  document.documentElement.classList.remove('sf-glass-scroll-content')
  contentScroller = null
  contentMode = false
  contentCssW = 0
  contentCssH = 0
  contentBoxDirty = true
  if (!canvas) return
  canvas.classList.remove('glass-scene--content')
  for (const prop of ['position', 'inset', 'left', 'top', 'zIndex', 'width', 'height']) {
    canvas.style.removeProperty(prop)
  }
  if (canvasHome && canvas.parentElement !== canvasHome && canvasHome.isConnected) {
    canvasHome.appendChild(canvas)
  }
}

/** 背景/视口/模糊/倍率对应的缓存键。 */
function backdropKeyFor(ratio: number): string {
  const node = glassBackdrop.value
  if (!node) return ''
  const url = node.currentSrc || node.src
  const { cssW, cssH } = viewportSize()
  const blurPx = Math.min(40, Math.max(0, glassBackdropBlur.value))
  return url + '|' + cssW + 'x' + cssH + '@' + ratio + 'b' + blurPx
}

/** 真正把背景画成纹理并上传；ratio 为像素倍率。 */
function buildBackdrop(ratio: number): boolean {
  if (!gl) return false
  const node = glassBackdrop.value
  if (!node) return false
  if (!node.complete || !node.naturalWidth) {
    // 壁纸刚挂载时还没解码完：等它就绪后主动重绘一次，
    // 否则首屏会停在「画布已挂载但一张都没画」的状态，直到用户滚动才出图
    if (!node.dataset.glassWait) {
      node.dataset.glassWait = '1'
      node.addEventListener(
        'load',
        () => {
          delete node.dataset.glassWait
          markDirty()
        },
        { once: true },
      )
    }
    return false
  }
  const url = node.currentSrc || node.src
  const img = ensureTextureImage(url)
  if (!img) return false

  const { cssW, cssH } = viewportSize()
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
    failScene('texture-tainted')
    console.warn('[glass-scene] 背景纹理上传失败，回退逐卡折射', error)
    return false
  }
  currentRatio = ratio
  backdropVersion += 1
  backdropKey = backdropKeyFor(ratio)
  return true
}

/** 空闲时把纹理升级到设备像素（首帧不等它，模糊一点也先能看）。 */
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

/** 背景纹理是否就绪。 */
function ensureBackdrop(): boolean {
  if (!gl) return false
  const node = glassBackdrop.value
  if (!node || !node.complete || !node.naturalWidth) return false
  if (backdropKey === backdropKeyFor(currentRatio)) return true
  // 直接按设备像素建：先建 1 倍再等空闲升级，升级一旦没跑，
  // 纹理就会被放大约 dpr 倍 —— 观感就是「模糊里有马赛克/方块」
  if (!buildBackdrop(Math.min(2, Math.max(1, dpr)))) return false
  scheduleUpgrade()
  return true
}

function draw(): void {
  const started = debugOn ? performance.now() : 0
  // 滚动事件到实际开始绘制的延迟：只在 debug 下统计
  if (debugOn && perf.scrollAt) {
    const delay = Math.max(0, started - perf.scrollAt)
    perf.scrollAt = 0
    perf.scrollDelaySum += delay
    perf.scrollDelayCount += 1
    perf.scrollDelayMax = Math.max(perf.scrollDelayMax, delay)
  }
  try {
    drawInner()
  } catch (error) {
    drawStats.value = { ...drawStats.value, errors: drawStats.value.errors + 1 }
    const message = error instanceof Error ? error.name + ': ' + error.message : String(error)
    // 把异常原文塞进状态里，方便在 ?debug=1 角标上直接看到
    sceneStatus.value = 'err ' + message.slice(0, 48)
    console.warn('[glass-scene] 绘制异常', error)
  }
  if (!debugOn || !started) return
  const cost = Math.max(0, performance.now() - started)
  perf.drawSum += cost
  perf.drawCount += 1
  perf.drawMax = Math.max(perf.drawMax, cost)
  perf.windowDraws += 1
  const now = performance.now()
  if (!perf.windowStart) perf.windowStart = now
  if (now - perf.windowStart >= 500) {
    const elapsed = now - perf.windowStart
    perfStats.value = {
      drawAvgMs: perf.drawCount ? perf.drawSum / perf.drawCount : 0,
      drawMaxMs: perf.drawMax,
      drawsPerSec: (perf.windowDraws * 1000) / elapsed,
      visible: perf.visible,
      scrollDelayAvgMs: perf.scrollDelayCount ? perf.scrollDelaySum / perf.scrollDelayCount : 0,
      scrollDelayMaxMs: perf.scrollDelayMax,
      backdropMaxMs: perf.backdropMax,
      mapMaxMs: perf.mapMax,
      glMaxMs: perf.glMax,
      domMaxMs: perf.domMax,
      clearMaxMs: perf.clearMax,
      predictLeadMs: perf.predictLeadMs,
      predictPx: perf.predictPx,
      scrollVelocity: perf.scrollVelocity,
      canvasW: perf.canvasW,
      canvasH: perf.canvasH,
      canvasPx: perf.canvasPx,
      bufferW: perf.bufferW,
      bufferH: perf.bufferH,
    }
    perf.drawSum = 0
    perf.drawCount = 0
    perf.drawMax = 0
    perf.windowStart = now
    perf.windowDraws = 0
    perf.scrollDelaySum = 0
    perf.scrollDelayCount = 0
    perf.scrollDelayMax = 0
    perf.backdropMax = 0
    perf.mapMax = 0
    perf.glMax = 0
    perf.domMax = 0
    perf.clearMax = 0
  }
}

/** 画布上是否还有上一帧的内容（用于「没有背景图时只清一次」）。 */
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

/** 按真实高斯半径生成模糊背景纹理；半径变化时重建 */
function ensureBlurBackdrop(radiusCss: number): void {
  if (!gl || !flatCanvas) return
  const key = radiusCss.toFixed(2) + '|' + flatCanvas.width + 'x' + flatCanvas.height + '|' + backdropVersion
  if (key === blurKey && backdropBlurTexture) return
  blurKey = key
  const w = flatCanvas.width
  const h = flatCanvas.height
  if (!blurCanvas) blurCanvas = document.createElement('canvas')
  blurCanvas.width = w
  blurCanvas.height = h
  const bctx = blurCanvas.getContext('2d')
  if (!bctx) return
  bctx.clearRect(0, 0, w, h)
  bctx.filter = radiusCss > 0.05 ? 'blur(' + (radiusCss * dpr).toFixed(2) + 'px)' : 'none'
  // 画两遍让边缘也吃到大半径模糊（单遍 drawImage 靠边缘的模糊会变弱）
  bctx.drawImage(flatCanvas, 0, 0)
  bctx.drawImage(flatCanvas, 0, 0)
  bctx.filter = 'none'
  if (!backdropBlurTexture) backdropBlurTexture = gl.createTexture()
  gl.activeTexture(gl.TEXTURE2)
  gl.bindTexture(gl.TEXTURE_2D, backdropBlurTexture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, blurCanvas)
  gl.activeTexture(gl.TEXTURE0)
}

/** 看门狗：页面可见 + 图片已解码仍建不出纹理时计时（用时间，后台 RAF 暂停也不误判） */
let stallSince = 0
const STALL_MS = 3000

function noteStall(): void {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
    stallSince = 0
    return
  }
  const now = performance.now()
  if (!stallSince) {
    stallSince = now
    return
  }
  if (now - stallSince > STALL_MS) {
    failScene('stalled')
  }
}

function noteDrawn(): void {
  stallSince = 0
}

/**
 * 收集一张玻璃元素的「裁剪祖先」：overflowX / overflowY 为 hidden|clip|auto|scroll 的元素。
 *
 * 共享画布是 position: fixed，不在卡片祖先的 DOM 裁剪层级里：只看 .board-content 的可见区
 * 不够——作业墙左侧考试列表（.wall-rail-exams-scroll）等内部滚动容器里的玻璃卡片滚出去后，
 * 玻璃还会画到容器外面。这里在注册时缓存裁剪链（getComputedStyle 不放在每帧热路径里），
 * 每帧只读这些祖先的 getBoundingClientRect 求交。
 * 父节点变化（重新挂载/移动卡片）时在 draw 里重算。
 */
function collectClipAncestors(el: HTMLElement): ClipAncestor[] {
  const out: ClipAncestor[] = []
  let node = el.parentElement
  while (node && node !== document.body && node !== document.documentElement) {
    let style: CSSStyleDeclaration | null = null
    try {
      style = getComputedStyle(node)
    } catch {
      style = null
    }
    if (style) {
      const x = /^(hidden|clip|auto|scroll)$/.test(style.overflowX)
      const y = /^(hidden|clip|auto|scroll)$/.test(style.overflowY)
      if (x || y) out.push({ el: node, x, y })
    }
    node = node.parentElement
  }
  return out
}

/**
 * 是否处在「主滚动容器之外」的内部滚动容器里（例如作业墙左侧考试列表 .wall-rail-exams-scroll）。
 *
 * 单共享画布只能挂在 .board-content 的合成变换里跟随主滚动；内部滚动容器滚动时，
 * 画布不会跟着它的内容滚动，几何仍然要靠 JS 重画（会像旧固定画布一样滞后）。
 * 这些少量卡片交给 LiquidGlass 走逐卡 SVG（浏览器原生 backdrop-filter 自己同步滚动）。
 */
export function hasNestedScrollAncestor(el: HTMLElement): boolean {
  let node = el.parentElement
  while (node && node !== document.body && node !== document.documentElement) {
    if (node.classList.contains('board-content')) return false
    let style: CSSStyleDeclaration | null = null
    try {
      style = getComputedStyle(node)
    } catch {
      style = null
    }
    if (style && (/^(auto|scroll)$/.test(style.overflowY) || /^(auto|scroll)$/.test(style.overflowX))) return true
    node = node.parentElement
  }
  return false
}

function drawInner(): void {
  if (!gl || !canvas || !program) return
  if (debugOn) perf.visible = 0
  // 先清屏再做其它判断：画布在 DOM 里排在壁纸之后（z-index 相同），
  // 只要某一帧没清，未初始化的绘制缓冲在真机上会合成成整块黑色，
  // 表现为「背景全没了」——哪怕这一帧根本没打算画任何卡片。
  const dbgClear = debugOn ? performance.now() : 0
  // A3：内容坐标画布。画布被 DOM 移除/滚动容器换了就退回固定模式再重新挂
  if (contentMode && (!contentScroller || !contentScroller.isConnected || canvas.parentElement !== contentScroller)) {
    detachContentCanvas()
  }
  if (!contentMode && contentScrollEnabled()) {
    const sc = document.querySelector('.board-content') as HTMLElement | null
    if (sc) attachCanvasToScroller(sc)
  }
  let cssW = 1
  let cssH = 1
  let renderScale = 1
  if (contentMode && contentScroller) {
    const scroller = contentScroller
    if (contentBoxDirty || contentCssW === 0 || contentCssH === 0) {
      // 用布局单位的 offsetTop/offsetHeight 求和，不受 scrollTop 小数影响；
      // offsetTop 已包含容器 padding-top，最后补上 padding-bottom 与 scroller.scrollHeight 一致
      let bottom = 0
      for (const child of Array.from(scroller.children)) {
        if (child === canvas) continue
        const el = child as HTMLElement
        const b = el.offsetTop + el.offsetHeight
        if (b > bottom) bottom = b
      }
      let padBottom = 0
      try {
        padBottom = Number.parseFloat(getComputedStyle(scroller).paddingBottom) || 0
      } catch {
        padBottom = 0
      }
      const w = Math.max(1, Math.round(scroller.clientWidth))
      const h = Math.max(scroller.clientHeight, Math.round(bottom + padBottom))
      if (contentCssW !== w || contentCssH !== h) {
        contentCssW = w
        contentCssH = h
        canvas.style.width = w + 'px'
        canvas.style.height = h + 'px'
      }
      contentBoxDirty = false
    }
    cssW = contentCssW
    cssH = contentCssH
    // 单画布覆盖整段内容：限制总像素（8M ≈ 32MB RGBA）并受设备最大绘制缓冲/视口尺寸约束，
    // 避免长内容/4K 下超限被浏览器悄悄截断（drawingBuffer 与请求尺寸不一致会导致采样错位）
    const base = Math.min(2, window.devicePixelRatio || 1)
    const budget = Math.sqrt(8_000_000 / Math.max(1, cssW * cssH))
    const dimLimit = Math.min(
      glMaxRenderSize / Math.max(1, cssW),
      glMaxRenderSize / Math.max(1, cssH),
      glMaxViewportW / Math.max(1, cssW),
      glMaxViewportH / Math.max(1, cssH),
    )
    renderScale = Math.max(0.05, Math.min(base, budget, dimLimit))
  } else {
    const sz = sceneSize()
    cssW = sz.cssW
    cssH = sz.cssH
    renderScale = Math.min(2, window.devicePixelRatio || 1)
  }
  const nextDpr = Math.min(2, window.devicePixelRatio || 1)
  const wantW = Math.max(1, Math.round(cssW * renderScale))
  const wantH = Math.max(1, Math.round(cssH * renderScale))
  if (dpr !== nextDpr || canvas.width !== wantW || canvas.height !== wantH) {
    dpr = nextDpr
    canvas.width = wantW
    canvas.height = wantH
  }
  gl.viewport(0, 0, canvas.width, canvas.height)
  gl.clearColor(0, 0, 0, 0)
  if (debugOn) {
    perf.canvasW = canvas.width
    perf.canvasH = canvas.height
    perf.canvasPx = canvas.width * canvas.height
    perf.bufferW = gl.drawingBufferWidth
    perf.bufferH = gl.drawingBufferHeight
  }
  if (contentMode && contentScroller) {
    // 内容坐标模式：画布是整段内容高度，不能每帧全画布清屏；
    // 只清「当前视口对应的内容坐标区域」，其余区域的旧玻璃像素本来也随内容滚动，
    // 下一帧可见时会先清再画（避免长内容每帧 clear 整张显存缓冲）。
    const st = contentScroller.scrollTop
    const ch = contentScroller.clientHeight
    const y0 = Math.max(0, Math.min(cssH, st))
    const y1 = Math.max(0, Math.min(cssH, st + ch))
    if (y1 > y0) {
      gl.enable(gl.SCISSOR_TEST)
      gl.scissor(
        0,
        Math.max(0, Math.round((cssH - y1) * renderScale)),
        canvas.width,
        Math.max(1, Math.round((y1 - y0) * renderScale)),
      )
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.disable(gl.SCISSOR_TEST)
    }
  } else {
    gl.disable(gl.SCISSOR_TEST)
    gl.clear(gl.COLOR_BUFFER_BIT)
  }
  canvasHasContent = false
  if (debugOn && dbgClear) {
    // 包含 sceneSize() 测量、画布尺寸分配（canvas.width 变化会重新分配显存缓冲）与清屏
    perf.clearMax = Math.max(perf.clearMax, performance.now() - dbgClear)
  }

  // 没有任何玻璃卡片（普通/磨砂主题）时直接返回：不要为它拍平纹理、传 GPU
  if (!items.length) {
    noteDrawn()
    return
  }

  const img = glassBackdrop.value
  if (!img) {
    return
  }
  // WebGL 上下文只有一个，背景纹理也只需要上传一次；换壁纸/换设备尺寸时自动重传
  const dbgBackdrop = debugOn ? performance.now() : 0
  if (!ensureBackdrop()) {
    // 图已解码却建不出纹理，才是真的异常
    if (img.complete && img.naturalWidth) noteStall()
    return
  }
  if (debugOn && dbgBackdrop) {
    perf.backdropMax = Math.max(perf.backdropMax, performance.now() - dbgBackdrop)
  }
  const cfg = liquidGlassConfig.value
  gl.enable(gl.SCISSOR_TEST)
  gl.useProgram(program)
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, backdropTexture)
  gl.uniform1i(uniforms.uBackdrop, 0)
  gl.activeTexture(gl.TEXTURE2)
  gl.bindTexture(gl.TEXTURE_2D, backdropBlurTexture)
  gl.uniform1i(uniforms.uBlurTex, 2)
  // 模糊在着色器里做：取一张 1/8 分辨率的背景纹理，线性放大即平滑模糊。
  // 放在 SDF 裁剪之内 —— 卡片边缘保持清晰，只有内部发雾（和逐卡 SVG 版一致）
  // 纹理没建成功时退回 0，否则会采样到空纹理（整块变黑）
  // 真正的高斯模糊：按 backdropBlur（CSS px × dpr）把拍平背景模糊一遍后上传。
  // 之前只是把图缩到 1/8，等于「重采样」而不是「按设置半径模糊」，
  // 所以拖动设置几乎看不出差别。
  const blurRadius = Number.isFinite(cfg.backdropBlur) ? Math.max(0, Math.min(12, cfg.backdropBlur)) : 0
  const dbgBlur = debugOn ? performance.now() : 0
  ensureBlurBackdrop(blurRadius)
  if (debugOn && dbgBlur) {
    perf.backdropMax = Math.max(perf.backdropMax, performance.now() - dbgBlur)
  }
  const blurMix = backdropBlurTexture && blurRadius > 0.05 ? 1 : 0
  if (debugOn) {
    ;(window as unknown as Record<string, unknown>).__glassBlur = {
      mix: blurMix,
      hasTexture: !!backdropBlurTexture,
      hasUniform: uniforms.uBlurMix !== null,
    }
  }
  gl.uniform1f(uniforms.uBlurMix, blurMix)
  gl.activeTexture(gl.TEXTURE0)
  gl.uniform1f(uniforms.uDpr, renderScale)
  gl.uniform2f(uniforms.uCanvas, cssW, cssH)
  const tint = Number.isFinite(glassBackdropTint.value) ? glassBackdropTint.value : 0
  gl.uniform1f(uniforms.uTint, Math.min(1, Math.max(0, tint)))

  // 只画在滚动容器的可见区域里（朋友那版由 backdrop-filter 自动按卡片/容器裁剪）：
  // 不裁的话卡片滚出内容区后，玻璃还会画在顶栏和底部空白上
  const vp = viewportSize()
  const vpW = vp.cssW
  const vpH = vp.cssH
  const scroller = (contentMode ? contentScroller : null) ?? (document.querySelector('.board-content') as HTMLElement | null)
  const srect = scroller ? scroller.getBoundingClientRect() : null
  const clipLeft = Math.max(0, srect ? srect.left : 0)
  const clipTop = Math.max(0, srect ? srect.top : 0)
  const clipRight = Math.min(vpW, srect ? srect.right : vpW)
  const clipBottom = Math.min(vpH, srect ? srect.bottom : vpH)
  // 内容坐标模式下画布随内容滚动：画布左上角的视口位置（随 scrollTop 变化）
  const cvLeft = contentMode && scroller ? (srect ? srect.left : 0) + scroller.clientLeft : 0
  const cvTop = contentMode && scroller ? (srect ? srect.top : 0) + scroller.clientTop - scroller.scrollTop : 0
  // A3 方案 A：只预测「背景采样」用的视口偏移；几何 rect 仍用内容坐标，不受影响
  let sampleLeadPx = 0
  if (contentMode && contentScroller && predictLeadMs > 0) {
    const now = performance.now()
    sampleContentScrollVelocity(now)
    const actual = contentScroller.scrollTop
    const maxScroll = Math.max(0, contentCssH - contentScroller.clientHeight)
    const predicted = Math.max(0, Math.min(maxScroll, actual + contentScrollVelocity * predictLeadMs))
    sampleLeadPx = predicted - actual
  }
  if (debugOn) {
    perf.predictLeadMs = predictLeadMs
    perf.predictPx = sampleLeadPx
    perf.scrollVelocity = contentMode ? contentScrollVelocity : 0
  }

  let drawn = 0
  let domSpent = 0
  // 同一帧内多个卡片共享祖先（board-content 等）只读一次 rect
  const clipRects = new Map<HTMLElement, DOMRect>()
  const clipRectOf = (node: HTMLElement): DOMRect => {
    let r = clipRects.get(node)
    if (!r) {
      r = node.getBoundingClientRect()
      clipRects.set(node, r)
    }
    return r
  }
  for (const item of items) {
    const dbgDom = debugOn ? performance.now() : 0
    const raw = item.el.getBoundingClientRect()
    // 胶囊内缩 1px：玻璃画得比按钮略小，边缘不会露出画布本身的一圈「描边」
    const pad = item.radius >= 100 ? 1 : 0
    // 内容坐标模式：卡片绘制坐标相对画布（内容坐标）；采样仍用视口坐标 raw（壁纸固定视口）
    const bx = contentMode ? raw.left - cvLeft : raw.left
    const by = contentMode ? raw.top - cvTop : raw.top
    const rect = {
      left: bx + pad,
      top: by + pad,
      width: Math.max(1, raw.width - pad * 2),
      height: Math.max(1, raw.height - pad * 2),
      right: bx + raw.width - pad,
      bottom: by + raw.height - pad,
    }
    if (!rect.width || !rect.height) continue
    // 裁剪链：父节点变了（重新挂载/布局编辑移动）就重算
    const parent = item.el.parentElement
    if (!item.clips || item.clipParent !== parent) {
      item.clips = collectClipAncestors(item.el)
      item.clipParent = parent
    }
    // 与所有会裁剪的祖先求交（主滚动容器 .board-content 也在其中；内部滚动容器另算）
    let clipL = Math.max(rect.left, contentMode ? clipLeft - cvLeft : clipLeft)
    let clipT = Math.max(rect.top, contentMode ? clipTop - cvTop : clipTop)
    let clipR = Math.min(rect.right, contentMode ? clipRight - cvLeft : clipRight)
    let clipB = Math.min(rect.bottom, contentMode ? clipBottom - cvTop : clipBottom)
    for (const anc of item.clips) {
      const ar = clipRectOf(anc.el)
      const al = contentMode ? ar.left - cvLeft : ar.left
      const at = contentMode ? ar.top - cvTop : ar.top
      const aright = contentMode ? ar.right - cvLeft : ar.right
      const ab = contentMode ? ar.bottom - cvTop : ar.bottom
      if (anc.x) {
        clipL = Math.max(clipL, al)
        clipR = Math.min(clipR, aright)
      }
      if (anc.y) {
        clipT = Math.max(clipT, at)
        clipB = Math.min(clipB, ab)
      }
    }
    // 完全不可见时直接跳过：既不建贴图也不提交 draw
    if (debugOn && dbgDom) domSpent += performance.now() - dbgDom
    if (clipR - clipL < 1 || clipB - clipT < 1) continue
    // 先切到 1 号单元再建贴图：ensureMapTexture 内部会把新纹理绑到「当前激活单元」， 若此刻还停在 0 号，就会把背景纹理顶掉，第一帧采到灰度贴图（表现为灰卡片， 滚动一次重绘才恢复）。
    gl.activeTexture(gl.TEXTURE1)
    const dbgMap = debugOn ? performance.now() : 0
    const mapTex = ensureMapTexture(
      rect.width,
      rect.height,
      cfg.distortionScale,
      cfg.borderWidth,
      cfg.refractBlur,
      cfg.brightness,
      cfg.neutralOpacity,
      item.radius,
    )
    if (debugOn && dbgMap) {
      perf.mapMax = Math.max(perf.mapMax, performance.now() - dbgMap)
    }
    if (!mapTex) continue
    // 背景纹理固定在 0 号，每张卡重绑一次，避免被其它绑定影响
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, backdropTexture)
    gl.uniform1i(uniforms.uBackdrop, 0)
    // 视口必须落在画布内：卡片部分滚出屏幕时 vy 会变负， 负的 viewport 是非法值，整块不会再画（也是「满了帧但没画面」的成因之一）。
    // 上面已经与「视口 + 主滚动容器 + 内部裁剪祖先」求过交，直接用交集绘制
    const left = clipL
    const top = clipT
    const right = clipR
    const bottom = clipB
    const vx = Math.max(0, Math.round(left * renderScale))
    const vy = Math.max(0, Math.round((cssH - bottom) * renderScale))
    const vw = Math.max(1, Math.round((right - left) * renderScale))
    const vh = Math.max(1, Math.round((bottom - top) * renderScale))
    // 只用 scissor 限定范围：viewport 每张卡切一次会做无谓的状态切换， 而 gl_FragCoord 与 viewport 无关，裁剪交给 scissor 就够。
    gl.scissor(vx, vy, vw, vh)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, mapTex)
    gl.uniform1i(uniforms.uMap, 1)
    gl.uniform2f(uniforms.uRect, rect.left, rect.top)
    gl.uniform2f(uniforms.uSize, rect.width, rect.height)
    // 纹理是「视口大小的拍平背景」，采样用卡片当前视口坐标（内容坐标模式下壁纸仍固定视口）
    // 内容模式再减去预测的下一帧滚动增量（sampleLeadPx），补偿 WebGL 提交比合成器晚一帧
    gl.uniform2f(uniforms.uOrigin, raw.left / vpW, (raw.top - sampleLeadPx) / vpH)
    gl.uniform2f(uniforms.uStep, 1 / vpW, 1 / vpH)
    gl.uniform3f(
      uniforms.uScale,
      cfg.distortionScale + cfg.redOffset,
      cfg.distortionScale + cfg.greenOffset,
      cfg.distortionScale + cfg.blueOffset,
    )
    // 不做额外的采样模糊：3x3 九个点会在高对比内容上复刻出块状鬼影。
    // 背景的柔化已经由 background.blur 在拍平纹理时做过，这里保持和页面一致即可。
    gl.uniform1f(uniforms.uBlur, 0)
    gl.uniform2i(
      uniforms.uChannel,
      // 新版贴图固定 R 随 x、G 随 y（与 SVG 版的渐变方向一致）
      0,
      1,
    )
    // NaN 进着色器在部分手机 GPU 上会渲染成整片白，所有数值先过一遍守卫
    const spread = Number.isFinite(cfg.displace) ? Math.max(0, cfg.displace) : 0
    const saturation = Number.isFinite(cfg.saturation) ? Math.max(0, cfg.saturation) : 1
    gl.uniform1f(uniforms.uSpread, spread)
    gl.uniform1f(uniforms.uSaturation, saturation)
    gl.uniform1f(uniforms.uRadius, Math.max(0, item.radius))
    const dbgGl = debugOn ? performance.now() : 0
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (debugOn && dbgGl) {
      perf.glMax = Math.max(perf.glMax, performance.now() - dbgGl)
    }
    drawn += 1
  }
  if (debugOn) perf.domMax = Math.max(perf.domMax, domSpent)
  gl.disable(gl.SCISSOR_TEST)
  noteDrawn()
  canvasHasContent = drawn > 0
  if (debugOn) {
    drawStats.value = { frames: drawStats.value.frames + 1, items: drawn, errors: drawStats.value.errors }
    perf.visible = drawn
  }
}

function loop(): void {
  frame = 0
  if (!dirty) return
  dirty = false
  draw()
  // 不在这里再 schedule()：draw 内部如果因为贴图/布局又 markDirty 会自己排下一帧，
  // 无条件再排一次只会产生一个什么都不画的空 RAF。
  // 滚动期间保持逐帧绘制：浏览器对 scroll 事件可能合并/降频（真机录屏里出现过
  // 14~28 次/s，而页面合成 50fps 的情况），只靠 scroll 事件标脏会让玻璃少更新几帧、
  // 看起来明显滞后。用 scroll 事件续期一个短暂的「滚动活跃窗口」，窗口内每帧都画，
  // 停止滚动约 320ms 后自动停（不常驻空转）。
  if (scrollUntil > performance.now()) {
    dirty = true
    schedule()
  }
}

function schedule(): void {
  if (frame) return
  frame = requestAnimationFrame(loop)
}

/** 组件在布局变化（尺寸/内容更新）后请求重绘 */
export function requestRedraw(): void {
  contentBoxDirty = true
  markDirty()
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
  ;['uBackdrop','uMap','uCanvas','uRect','uSize','uOrigin','uStep','uScale','uChannel','uSpread','uBlur','uBlurTex','uBlurMix','uTint','uRadius','uDpr','uSaturation']
    .forEach((name) => { uniforms[name] = gl!.getUniformLocation(next, name) })
  return true
}

/** 把共享 canvas 挂到宿主元素上（由 GlassSceneLayer 调用）。 */
export function mountScene(el: HTMLCanvasElement): () => void {
  // 全新一次挂载：允许重新尝试
  sceneFailReason.value = 'none'
  sceneFailed.value = false
  scrollUntil = 0
  contentScrollVelocity = 0
  lastScrollTopSample = 0
  lastScrollSampleAt = 0
  lastMovingAt = 0
  detachContentCanvas()
  canvas = el
  canvasHome = el.parentElement
  gl = el.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false })
  if (!gl) {
    failScene('no-webgl')
    return () => {}
  }
  try {
    const maxRb = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE))
    const maxVp = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as ArrayLike<number> | null
    glMaxRenderSize = maxRb > 0 ? maxRb : 4096
    glMaxViewportW = maxVp && maxVp.length >= 2 && Number(maxVp[0]) > 0 ? Number(maxVp[0]) : glMaxRenderSize
    glMaxViewportH = maxVp && maxVp.length >= 2 && Number(maxVp[1]) > 0 ? Number(maxVp[1]) : glMaxRenderSize
  } catch {
    glMaxRenderSize = 4096
    glMaxViewportW = 4096
    glMaxViewportH = 4096
  }
  // 新上下文里没有任何纹理：必须清掉上一轮上下文的缓存键， 否则 ensureBackdrop/ensureMapTexture 会以为「已经传过」而跳过上传， 采样空纹理的结果就是整块卡片变黑。
  backdropTexture = null
  backdropBlurTexture = null
  backdropKey = ''
  blurKey = ''
  maps.clear()
  mapStats.value = { loaded: 0, total: 0, error: false }
  if (!buildProgram()) {
    failScene('shader')
    return () => {}
  }
  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

  // 上下文丢失（驱动重置、GPU 进程崩溃、上下文数量超限）时不要整块看板变空： 标记失效，卡片退回原来的 SVG 折射，至少画面是对的。
  el.addEventListener('webglcontextlost', (event) => {
    event.preventDefault()
    failScene('context-lost')
    console.warn('[glass-scene] WebGL 上下文丢失，液态玻璃已回退到 SVG 折射')
  })

  // 上下文被浏览器自动恢复（如切后台回来）时，上一轮的程序/纹理/缓冲全部失效。
  // 不清缓存键就会「以为已经上传过」而跳过重建，采样空纹理 → 卡片整块变黑。
  el.addEventListener('webglcontextrestored', () => {
    if (!gl || gl.isContextLost()) return
    program = null
    backdropTexture = null
    backdropBlurTexture = null
    backdropKey = ''
    blurKey = ''
    maps.clear()
    mapStats.value = { loaded: 0, total: 0, error: false }
    canvasHasContent = false
    if (!buildProgram()) {
      failScene('shader')
      return
    }
    // 缓冲对象同样失效，重建顶点缓冲
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    sceneStatus.value = 'ok'
    sceneFailed.value = false
    markDirty()
  })

  // 滚动事件只标脏，统一交给 rAF 合并绘制：
  // · 不要在 scroll 回调里直接 draw()：清画布、遍历卡片、读 DOM、上传贴图都在主线程，
  //   滚动事件高频触发时会阻塞主线程；而且滚动合成是独立进行的，同步画不等于同帧。
  // · 6ms 阈值也不对应任何刷新率，统一 rAF 更简单、可预测。
  // 滚动事件到开始绘制的延迟记录到 perf（?debug=1 角标可见），用来在真机上判断是否跟手。
  // capture: true 是为了监听内部滚动容器（scroll 不冒泡，但捕获阶段能收到）。
  const onScroll = () => {
    const now = performance.now()
    scrollUntil = now + 320
    if (debugOn && !perf.scrollAt) perf.scrollAt = now
    markDirty()
  }
  const onResize = () => {
    contentBoxDirty = true
    markDirty()
  }
  // CSS transition / animation 运行时（例如 .wall-card:hover 的 translateY）不会改 DOM 属性，
  // MutationObserver 收不到；用 transitionrun / animationstart 临时续期逐帧重绘，
  // 动画结束后约 450ms 自动停止，不做常驻轮询。
  const onMotion = () => {
    scrollUntil = Math.max(scrollUntil, performance.now() + 450)
    markDirty()
  }
  window.addEventListener('scroll', onScroll, { capture: true, passive: true })
  window.addEventListener('resize', onResize)
  window.addEventListener('transitionrun', onMotion, { capture: true, passive: true })
  window.addEventListener('animationstart', onMotion, { capture: true, passive: true })

  // 位置变化不一定触发玻璃宿主自己的 ResizeObserver（上方内容撑开、展开/收起等）。
  // 监听看板内容的 DOM 变化（MutationObserver 合并后只标脏一次）与滚动容器尺寸，
  // 不做全量轮询；字体加载完成也补一次重绘。
  let layoutObserver: MutationObserver | null = null
  let contentResize: ResizeObserver | null = null
  const scrollerEl = document.querySelector('.board-content') as HTMLElement | null
  if (scrollerEl && typeof MutationObserver !== 'undefined') {
    layoutObserver = new MutationObserver(() => {
      contentBoxDirty = true
      markDirty()
    })
    layoutObserver.observe(scrollerEl, { childList: true, subtree: true, characterData: true })
  }
  if (scrollerEl && typeof ResizeObserver !== 'undefined') {
    contentResize = new ResizeObserver(() => {
      contentBoxDirty = true
      markDirty()
    })
    contentResize.observe(scrollerEl)
  }
  try {
    const fonts = (document as unknown as { fonts?: { ready?: Promise<unknown> } }).fonts
    fonts?.ready?.then(() => {
      contentBoxDirty = true
      markDirty()
    }).catch(() => undefined)
  } catch {
    // 旧浏览器没有 document.fonts
  }

  // 切后台回来：上下文可能已被系统丢掉。若丢了，走「丢失→重建」这条路；
  // 否则至少重绘一帧，避免画布内容停留在后台前的状态（缓存键失效时会重新上传纹理）。
  const onVisible = () => {
    if (document.visibilityState !== 'visible') return
    if (!gl) return
    if (gl.isContextLost()) {
      failScene('context-lost')
      return
    }
    markDirty()
  }
  document.addEventListener('visibilitychange', onVisible)
  sceneActive.value = true
  sceneStatus.value = 'ok'
  markDirty()

  return () => {
    window.removeEventListener('scroll', onScroll, { capture: true })
    window.removeEventListener('resize', onResize)
    window.removeEventListener('transitionrun', onMotion, { capture: true })
    window.removeEventListener('animationstart', onMotion, { capture: true })
    document.removeEventListener('visibilitychange', onVisible)
    layoutObserver?.disconnect()
    layoutObserver = null
    contentResize?.disconnect()
    contentResize = null
    scrollUntil = 0
    contentScrollVelocity = 0
    lastScrollSampleAt = 0
    lastMovingAt = 0
    detachContentCanvas()
    cancelAnimationFrame(frame)
    frame = 0
    // 注意：不要在这里清空 items。
    program = null
    gl = null
    canvas = null
    sceneActive.value = false
  }
}

/** 注册一张卡片：返回注销函数。 */
export function registerGlass(el: HTMLElement, radius: number): () => void {
  const item: Item = { el, radius }
  items.push(item)
  markDirty()
  return () => {
    items = items.filter((x) => x !== item)
    markDirty()
  }
}
