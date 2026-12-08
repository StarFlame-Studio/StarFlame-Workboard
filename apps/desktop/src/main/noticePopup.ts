import { app, BrowserWindow, ipcMain, screen } from 'electron'
import { getMainWindow } from './window'
import { NOTICE_PAGE_HTML } from './noticePage'
import { readJson, writeJson } from './store'

/**
 * 桌面端内置悬浮通知窗。
 *
 * 网页端收到新通知时，通过 sf:notice:popup 把标题/正文交给主进程，
 * 主进程在这个无边框、置顶、跳过任务栏、不抢焦点的透明小窗里展示，
 * 到点自动隐藏，多个通知排队依次显示。
 *
 * 位置由网页端的「通知显示设置」按四角传入；主进程只负责按屏幕工作区定位，
 * 所以换显示器、改分辨率、调整任务栏都不会让悬浮窗跑到屏幕外。
 */

export type NoticePopupPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

/** 从网页端传来的通知内容（字段做运行时校验，不做类型信任） */
export interface NoticePopupPayload {
  title?: unknown
  content?: unknown
  urgent?: unknown
  position?: unknown
  theme?: unknown
  duration?: unknown
  /** 设置页的「预览」：立即替换当前内容，不进队列 */
  preview?: unknown
}

interface RenderedNotice {
  title: string
  content: string
  urgent: boolean
  position: NoticePopupPosition
  theme: 'light' | 'dark'
  duration: number
}

/**
 * 卡片 420×196，四周各留 24px 透明边距。
 *
 * 投影 blur 18px + 偏移 8px 时最长外扩约 17px，24px 的边距能让它完整淡出到
 * 透明，不会在窗口矩形处被硬切一条黑边/灰边（旧版留 18px，投影被窗口边缘裁断，
 * 深色主题下就是一圈看得见的黑边）。
 */
const WIDTH = 468
const HEIGHT = 244
const MARGIN = 24
/**
 * 缩放：按工作区宽高相对 1920×1080 的比例放大（DPI 缩放已体现在工作区的 DIP 尺寸里，
 * 所以 4K@150% 与 2K 得到同一档窗口，视觉占比一致）。再乘 1.1 让整体「偏大一点」。
 */
const SCALE_BASE_WIDTH = 1920
const SCALE_BASE_HEIGHT = 1080
const SCALE_BOOST = 1.1
const MIN_SCALE = 1
const MAX_SCALE = 2.2
/** 队列上限：大屏连发多条通知时只保留最近的，避免队列无限增长 */
const MAX_QUEUE = 6
const DEFAULT_DURATION = 10000
const URGENT_DURATION = 30000
const MIN_DURATION = 2000
const MAX_DURATION = 60000
/** 两条通知之间的间隔，给上一条的退场动画留时间 */
const QUEUE_GAP_MS = 320

const POSITIONS: NoticePopupPosition[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right']
const POSITION_FILE = 'notice-popup.json'
const DEFAULT_POSITION: NoticePopupPosition = 'top-right'

/**
 * 通知悬浮窗上次用的角落。
 *
 * 网页端「通知显示设置」里的悬浮窗位置只存在浏览器 localStorage 里，主进程这边
 * 每次弹通知时都把位置带过来。这里顺手落盘一份，让更新悬浮窗（用户没有配网页端
 * 位置时）也能跟随通知悬浮窗的显示位置，而不是写死右上角。
 */
export function getSavedNoticePosition(): NoticePopupPosition {
  try {
    const saved = readJson<{ position?: unknown }>(POSITION_FILE, {})
    const value = saved?.position
    return typeof value === 'string' && (POSITIONS as string[]).includes(value)
      ? (value as NoticePopupPosition)
      : DEFAULT_POSITION
  } catch {
    return DEFAULT_POSITION
  }
}

/** 记住通知悬浮窗位置；返回传入值是否合法 */
export function setNoticePosition(value: unknown): boolean {
  if (typeof value !== 'string' || !(POSITIONS as string[]).includes(value)) return false
  if (value !== getSavedNoticePosition()) writeJson(POSITION_FILE, { position: value })
  if (current && current.position !== value) current = { ...current, position: value as NoticePopupPosition }
  return true
}

/** 悬浮窗页面：透明背景 + 一张玻璃卡片，内容由 __render 写入，避免拼接 HTML 注入 */
let popupWindow: BrowserWindow | null = null
let screenHooked = false
let pageReady = false
let current: RenderedNotice | null = null
let queue: RenderedNotice[] = []
let hideTimer: NodeJS.Timeout | null = null
let nextTimer: NodeJS.Timeout | null = null

function clampText(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  const text = value.replace(/\s+/g, ' ').trim()
  return text.length > max ? text.slice(0, max - 1) + '…' : text
}

function pickPosition(value: unknown): NoticePopupPosition {
  return typeof value === 'string' && (POSITIONS as string[]).includes(value)
    ? (value as NoticePopupPosition)
    : getSavedNoticePosition()
}

function pickDuration(value: unknown, urgent: boolean): number {
  const fallback = urgent ? URGENT_DURATION : DEFAULT_DURATION
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(MAX_DURATION, Math.max(MIN_DURATION, Math.round(value)))
}

function normalizeNotice(source: Record<string, unknown>): RenderedNotice {
  const urgent = source.urgent === true
  return {
    title: clampText(source.title, 80) || '班级通知',
    content: clampText(source.content, 240),
    urgent,
    position: pickPosition(source.position),
    theme: source.theme === 'light' ? 'light' : 'dark',
    duration: pickDuration(source.duration, urgent),
  }
}

/** 按位置算窗口坐标：以主窗口所在显示器的工作区为准（自动避开任务栏） */
interface ScreenArea {
  x: number
  y: number
  width: number
  height: number
}

/** 以主窗口所在显示器的工作区为准（自动避开任务栏） */
function resolveScreen(): { area: ScreenArea; scale: number } {
  const main = getMainWindow()
  let area: ScreenArea
  try {
    area = main ? screen.getDisplayMatching(main.getBounds()).workArea : screen.getPrimaryDisplay().workArea
  } catch {
    area = { x: 0, y: 0, width: 1920, height: 1080 }
  }
  return { area, scale: computeScale(area) }
}

/** 2K / 4K 屏幕上按比例放大，输出保留两位小数，避免每次重排抖动 */
function computeScale(area: ScreenArea): number {
  const ratio = Math.max(area.width / SCALE_BASE_WIDTH, area.height / SCALE_BASE_HEIGHT)
  const raw = Math.min(MAX_SCALE, Math.max(MIN_SCALE, ratio * SCALE_BOOST))
  return Math.round(raw * 100) / 100
}

function computeBounds(position: NoticePopupPosition): {
  x: number
  y: number
  width: number
  height: number
  scale: number
} {
  const { area, scale } = resolveScreen()
  // 向上取整：窗口比内容略大一点，避免小数缩放把卡片底部裁掉 1px
  const width = Math.ceil(WIDTH * scale)
  const height = Math.ceil(HEIGHT * scale)
  const margin = Math.round(MARGIN * scale)
  const left = position === 'top-left' || position === 'bottom-left'
  const top = position === 'top-left' || position === 'top-right'
  const x = left ? area.x + margin : area.x + area.width - width - margin
  const y = top ? area.y + margin : area.y + area.height - height - margin
  return {
    x: Math.max(area.x, Math.round(x)),
    y: Math.max(area.y, Math.round(y)),
    width,
    height,
    scale,
  }
}

function formatTime(): string {
  try {
    return new Date().toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

/** 分辨率/显示器变化时，按新工作区重新摆放当前这条，避免停在屏幕外 */
function reflowCurrent(): void {
  if (!current || !popupWindow || popupWindow.isDestroyed() || !popupWindow.isVisible()) return
  try {
    const bounds = computeBounds(current.position)
    popupWindow.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height })
    render(popupWindow, current, bounds.scale)
  } catch {
    // 忽略
  }
}

function hookScreenChanges(): void {
  if (screenHooked) return
  screenHooked = true
  try {
    screen.on('display-metrics-changed', reflowCurrent)
    screen.on('display-added', reflowCurrent)
    screen.on('display-removed', reflowCurrent)
  } catch {
    // 个别平台不支持，忽略
  }
}

function ensureWindow(): BrowserWindow | null {
  if (popupWindow && !popupWindow.isDestroyed()) return popupWindow
  let created: BrowserWindow
  try {
    created = new BrowserWindow({
      width: WIDTH,
      height: HEIGHT,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      // 不启用 Windows 标准厚边框：厚边框会带一层系统绘制的窗框阴影/描边，
      // 在透明窗口上表现为卡片外沿的白色或黑色细边。
      thickFrame: false,
      // 关闭 Windows 11 的窗口圆角裁剪：透明窗口被 DWM 圆角裁切时，
      // 四角会露出锯齿状白边。
      roundedCorners: false,
      // 不抢焦点：大屏在投屏/上课时，悬浮窗绝不能把键盘焦点从看板抢走
      focusable: false,
      hasShadow: false,
      backgroundColor: '#00000000',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: false,
      },
    })
  } catch (err) {
    console.warn('[notice] 创建悬浮窗失败：', err instanceof Error ? err.message : err)
    return null
  }
  popupWindow = created
  pageReady = false
  hookScreenChanges()
  try {
    created.setAlwaysOnTop(true, 'screen-saver')
    created.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    created.setSkipTaskbar(true)
    // 完全穿透鼠标：悬浮窗只负责「亮出来」，不拦截大屏上的任何点击
    created.setIgnoreMouseEvents(true)
  } catch {
    // 个别平台不支持上面的增强设置，忽略即可
  }
  created.on('closed', () => {
    popupWindow = null
    pageReady = false
    current = null
    queue = []
    if (hideTimer) clearTimeout(hideTimer)
    if (nextTimer) clearTimeout(nextTimer)
    hideTimer = null
    nextTimer = null
  })
  created.webContents.on('did-finish-load', () => {
    pageReady = true
    if (queue.length > 0) flushNext()
  })
  created.webContents.on('render-process-gone', () => {
    pageReady = false
    if (created.isDestroyed()) return
    void created.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(NOTICE_PAGE_HTML)).catch(() => undefined)
  })
  void created.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(NOTICE_PAGE_HTML)).catch((err: unknown) => {
    pageReady = false
    console.warn('[notice] 悬浮窗页面加载失败：', err instanceof Error ? err.message : err)
  })
  return created
}

function render(win: BrowserWindow, notice: RenderedNotice, scale: number): void {
  const payload = {
    title: notice.title,
    content: notice.content,
    urgent: notice.urgent,
    theme: notice.theme,
    duration: notice.duration,
    time: formatTime(),
    scale,
  }
  win.webContents.executeJavaScript('window.__render && window.__render(' + JSON.stringify(payload) + ')').catch(() => undefined)
}

/** 立即展示一条通知（替换当前正在显示的内容）；返回是否已交给窗口展示 */
function present(notice: RenderedNotice): boolean {
  const win = ensureWindow()
  if (!win) return false
  if (!pageReady) {
    queue.unshift(notice)
    return true
  }
  if (hideTimer) {
    clearTimeout(hideTimer)
    hideTimer = null
  }
  current = notice
  const bounds = computeBounds(notice.position)
  try {
    win.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height })
    // 某些 Windows 显卡驱动在窗口重排后会掉出置顶层，这里再压一次
    win.setAlwaysOnTop(true, 'screen-saver')
  } catch {
    // 忽略
  }
  render(win, notice, bounds.scale)
  if (!win.isVisible()) win.showInactive()
  hideTimer = setTimeout(hideCurrent, notice.duration)
  hideTimer.unref?.()
  return true
}

/** 当前这条到点：隐藏窗口，稍后显示队列里的下一条 */
function hideCurrent(): void {
  hideTimer = null
  current = null
  if (popupWindow && !popupWindow.isDestroyed()) popupWindow.hide()
  if (queue.length === 0) return
  if (nextTimer) clearTimeout(nextTimer)
  nextTimer = setTimeout(() => {
    nextTimer = null
    flushNext()
  }, QUEUE_GAP_MS)
  nextTimer.unref?.()
}

/** 从队列取一条显示 */
function flushNext(): void {
  if (queue.length === 0) return
  const next = queue.shift() as RenderedNotice
  present(next)
}

function enqueue(notice: RenderedNotice): void {
  if (queue.length >= MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE + 1)
  queue.push(notice)
}

/** 被网页端调用：展示一条通知；preview 用于设置页试显示 */
export function showNoticePopup(raw: unknown): boolean {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  // 网页端每次都把当前生效的位置带过来，顺手记住供更新悬浮窗跟随
  if (source.position !== undefined) setNoticePosition(source.position)
  const notice = normalizeNotice(source)
  const preview = source.preview === true
  try {
    if (preview) {
      queue = []
      return present(notice)
    }
    const win = popupWindow
    const showing = Boolean(win && !win.isDestroyed() && win.isVisible())
    if (!showing) {
      // 没有在显示：清掉等待中的旧队列，直接显示最新一条
      queue = []
      return present(notice)
    }
    enqueue(notice)
    return true
  } catch (err) {
    console.warn('[notice] 显示悬浮窗失败：', err instanceof Error ? err.message : err)
    return false
  }
}

/** 隐藏悬浮窗并清空队列（退出登录/关闭桌面端时用） */
export function hideNoticePopup(): boolean {
  queue = []
  if (hideTimer) clearTimeout(hideTimer)
  if (nextTimer) clearTimeout(nextTimer)
  hideTimer = null
  nextTimer = null
  current = null
  if (popupWindow && !popupWindow.isDestroyed()) popupWindow.hide()
  return true
}

/** 位置设置变化后，把正在显示的通知窗挪到新位置 */
export function reflowNoticePopup(): void {
  if (!current || !popupWindow || popupWindow.isDestroyed() || !popupWindow.isVisible()) return
  const bounds = computeBounds(current.position)
  try {
    popupWindow.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height })
  } catch {
    // 忽略
  }
}

export function closeNoticePopup(): void {
  hideNoticePopup()
  if (popupWindow && !popupWindow.isDestroyed()) popupWindow.destroy()
  popupWindow = null
}

export function registerNoticePopupIpc(): void {
  ipcMain.handle('sf:notice:popup', (_event, payload: unknown) => showNoticePopup(payload))
  ipcMain.handle('sf:notice:popup:hide', () => hideNoticePopup())
  app.on('before-quit', () => closeNoticePopup())
}
