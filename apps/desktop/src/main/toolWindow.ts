import { BrowserWindow, ipcMain, screen } from 'electron'
import { join } from 'node:path'
import { APP_ENTRY_URL } from './protocol'
import { ICON_PATH } from './paths'
import { getFloatingWindowBounds } from './floating'

export type ToolKind = 'random' | 'homework' | 'timer' | 'stopwatch'

interface ToolSpec {
  width: number
  height: number
  title: string
}

/** 渲染层最终会把悬浮窗缩到卡片尺寸；这里只是创建时、首帧到达前的初始值 */
const TOOL_SPECS: Record<ToolKind, ToolSpec> = {
  random: { width: 680, height: 720, title: '随机点名 · 星焰作业板' },
  homework: { width: 720, height: 540, title: '布置作业 · 星焰作业板' },
  timer: { width: 600, height: 540, title: '计时器 · 星焰作业板' },
  stopwatch: { width: 600, height: 500, title: '秒表 · 星焰作业板' },
}

/** 卡片四周给透明窗口留出的阴影空间（与 ToolPopupPage 的 CSS 保持一致） */
const PANEL_GUTTER = 20
const WINDOW_EDGE = 8
const ORB_GAP = 12
const MIN_WIDTH = 300
const MIN_HEIGHT = 160

interface ToolWindowState {
  anchored: boolean
}

const toolWindows = new Map<ToolKind, BrowserWindow>()
const toolStates = new WeakMap<BrowserWindow, ToolWindowState>()

let toolIpcReady = false

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

function workAreaAt(x: number, y: number): Electron.Rectangle {
  return screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).workArea
}

/** 贴着已收起的悬浮球摆：优先放在球的内侧，放不下就翻到另一侧，最后夹进工作区 */
function anchorNearOrb(width: number, height: number): { x: number; y: number } | null {
  const orb = getFloatingWindowBounds()
  if (!orb) return null
  const centerX = orb.x + orb.width / 2
  const centerY = orb.y + orb.height / 2
  const area = workAreaAt(centerX, centerY)
  const orbOnLeft = centerX < area.x + area.width / 2
  const fitMinX = area.x + WINDOW_EDGE
  const fitMaxX = area.x + area.width - width - WINDOW_EDGE
  let x = orbOnLeft ? orb.x + orb.width + ORB_GAP : orb.x - width - ORB_GAP
  if (x < fitMinX || x > fitMaxX) {
    x = orbOnLeft ? orb.x - width - ORB_GAP : orb.x + orb.width + ORB_GAP
  }
  x = clamp(x, fitMinX, fitMaxX)
  const y = clamp(Math.round(centerY - height / 2), area.y + WINDOW_EDGE, area.y + area.height - height - WINDOW_EDGE)
  return { x: Math.round(x), y }
}

/** 悬浮球被关掉时退化为跟随鼠标位置，保证工具页仍然能打开 */
function anchorNearCursor(width: number, height: number): { x: number; y: number } {
  const cursor = screen.getCursorScreenPoint()
  const area = screen.getDisplayNearestPoint(cursor).workArea
  const x = clamp(Math.round(cursor.x - width / 2), area.x + WINDOW_EDGE, area.x + area.width - width - WINDOW_EDGE)
  const y = clamp(cursor.y + 16, area.y + WINDOW_EDGE, area.y + area.height - height - WINDOW_EDGE)
  return { x, y }
}

/**
 * 渲染层量出卡片尺寸后调用：把窗口缩成卡片 + 阴影留白。
 * 第一次收到尺寸时贴着悬浮球定位；之后保持用户拖动后的位置，只做尺寸更新与边界夹取。
 */
function resizeToolWindow(win: BrowserWindow, width: number, height: number): void {
  if (win.isDestroyed()) return
  const current = win.getBounds()
  const area = workAreaAt(current.x + current.width / 2, current.y + current.height / 2)
  const maxWidth = Math.max(MIN_WIDTH, area.width - WINDOW_EDGE * 2)
  const maxHeight = Math.max(MIN_HEIGHT, area.height - WINDOW_EDGE * 2)
  const nextWidth = Math.min(maxWidth, Math.max(MIN_WIDTH, Math.round(width)))
  const nextHeight = Math.min(maxHeight, Math.max(MIN_HEIGHT, Math.round(height)))
  const state = toolStates.get(win)

  if (!state?.anchored) {
    const position = anchorNearOrb(nextWidth, nextHeight) ?? anchorNearCursor(nextWidth, nextHeight)
    if (state) state.anchored = true
    win.setBounds({ x: position.x, y: position.y, width: nextWidth, height: nextHeight })
    return
  }

  const x = clamp(current.x, area.x + WINDOW_EDGE, area.x + area.width - nextWidth - WINDOW_EDGE)
  const y = clamp(current.y, area.y + WINDOW_EDGE, area.y + area.height - nextHeight - WINDOW_EDGE)
  win.setBounds({ x, y, width: nextWidth, height: nextHeight })
}

/** 把旧窗口拉回当前工作区，并让它重新获得焦点 */
function revealToolWindow(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  const bounds = win.getBounds()
  const area = workAreaAt(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  const x = clamp(bounds.x, area.x + WINDOW_EDGE, area.x + area.width - bounds.width - WINDOW_EDGE)
  const y = clamp(bounds.y, area.y + WINDOW_EDGE, area.y + area.height - bounds.height - WINDOW_EDGE)
  if (x !== bounds.x || y !== bounds.y) win.setBounds({ ...bounds, x, y })
  if (!win.isVisible()) win.show()
  win.focus()
}

/**
 * 工具悬浮窗里的「关闭」：Chromium 对非脚本打开的窗口会忽略 window.close()，
 * 所以渲染层统一调 sf:tool:close，由主进程关掉发起请求的那个窗口。
 */
function ensureToolIpc(): void {
  if (toolIpcReady) return
  toolIpcReady = true
  ipcMain.handle('sf:tool:close', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win && !win.isDestroyed()) win.close()
  })
  ipcMain.handle('sf:tool:resize', (event, payload?: { width?: unknown; height?: unknown }) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed() || !toolStates.has(win)) return false
    const width = Number(payload?.width)
    const height = Number(payload?.height)
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return false
    resizeToolWindow(win, width, height)
    return true
  })
}

/**
 * 工具悬浮窗：透明无边框、跳过任务栏、始终置顶，内容尺寸自适应。
 *
 * 悬浮球菜单里的「布置作业 / 随机点名 / 计时器 / 秒表」都走这里，
 * 不再先把主窗口拉起来、再在主窗口里弹对话框；显示形态与通知悬浮窗一致，
 * 但保留交互能力，可以点按、输入并拖动卡片标题栏移动位置。
 */
export function openToolWindow(kind: ToolKind, subjectId?: string): void {
  ensureToolIpc()
  const existing = toolWindows.get(kind)
  if (existing && !existing.isDestroyed()) {
    revealToolWindow(existing)
    return
  }

  const spec = TOOL_SPECS[kind]
  const initial = anchorNearOrb(spec.width, spec.height) ?? anchorNearCursor(spec.width, spec.height)
  const win = new BrowserWindow({
    width: spec.width,
    height: spec.height,
    x: initial.x,
    y: initial.y,
    show: false,
    // 与通知悬浮窗一致：透明、无系统边框、无系统阴影，卡片圆角由网页自己绘制
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    thickFrame: false,
    roundedCorners: false,
    title: spec.title,
    autoHideMenuBar: true,
    icon: ICON_PATH,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  })

  toolWindows.set(kind, win)
  toolStates.set(win, { anchored: false })
  try {
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    win.setSkipTaskbar(true)
  } catch {
    // 个别平台不支持这些增强设置，忽略即可
  }
  // 页面里的 document.title 会盖掉窗口标题，工具窗始终用自己的标题
  win.on('page-title-updated', (event) => {
    event.preventDefault()
    win.setTitle(spec.title)
  })

  const query = new URLSearchParams({ floatingTool: kind })
  if (subjectId) query.set('subjectId', subjectId)
  void win.loadURL(`${APP_ENTRY_URL}?${query.toString()}`)

  const showOnce = (): void => {
    if (win.isDestroyed() || win.isVisible()) return
    win.show()
    win.focus()
  }
  win.once('ready-to-show', showOnce)
  const showFallback = setTimeout(showOnce, 4000)
  win.on('closed', () => {
    clearTimeout(showFallback)
    if (toolWindows.get(kind) === win) toolWindows.delete(kind)
  })
}

/** 退出前统一收掉工具窗，免得退出时还剩打不开的空白窗口 */
export function closeToolWindows(): void {
  for (const win of toolWindows.values()) {
    if (!win.isDestroyed()) win.destroy()
  }
  toolWindows.clear()
}
