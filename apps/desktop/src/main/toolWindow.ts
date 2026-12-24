import { BrowserWindow, ipcMain, screen } from 'electron'
import { join } from 'node:path'
import { APP_ENTRY_URL } from './protocol'
import { ICON_PATH } from './paths'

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

const WINDOW_EDGE = 8
const MIN_WIDTH = 300
const MIN_HEIGHT = 160

interface ToolWindowState {
  anchored: boolean
  subjectId?: string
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

/** 工具悬浮窗始终在屏幕正中央弹出（参考屏幕取当前鼠标所在显示器的可用工作区） */
function centeredPosition(width: number, height: number): { x: number; y: number } {
  const cursor = screen.getCursorScreenPoint()
  const area = screen.getDisplayNearestPoint(cursor).workArea
  const x = clamp(Math.round(area.x + (area.width - width) / 2), area.x + WINDOW_EDGE, Math.max(area.x + WINDOW_EDGE, area.x + area.width - width - WINDOW_EDGE))
  const y = clamp(Math.round(area.y + (area.height - height) / 2), area.y + WINDOW_EDGE, Math.max(area.y + WINDOW_EDGE, area.y + area.height - height - WINDOW_EDGE))
  return { x, y }
}

/** 渲染层量出卡片尺寸后调用：把窗口缩成卡片尺寸，首次定位在屏幕正中央 */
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
    const position = centeredPosition(nextWidth, nextHeight)
    if (state) state.anchored = true
    win.setBounds({ x: position.x, y: position.y, width: nextWidth, height: nextHeight })
    return
  }

  // 已居中过：尺寸变化时保持窗口中心不变，而不是固定左上角
  const centerX = current.x + current.width / 2
  const centerY = current.y + current.height / 2
  const x = clamp(Math.round(centerX - nextWidth / 2), area.x + WINDOW_EDGE, Math.max(area.x + WINDOW_EDGE, area.x + area.width - nextWidth - WINDOW_EDGE))
  const y = clamp(Math.round(centerY - nextHeight / 2), area.y + WINDOW_EDGE, Math.max(area.y + WINDOW_EDGE, area.y + area.height - nextHeight - WINDOW_EDGE))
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
    const state = toolStates.get(existing)
    // 布置作业窗按科目打开：已开着另一个科目时，重新加载为新科目，而不是继续显示旧内容
    if (kind === 'homework' && state && (subjectId ?? '') !== (state.subjectId ?? '')) {
      state.subjectId = subjectId
      const query = new URLSearchParams({ floatingTool: kind })
      if (subjectId) query.set('subjectId', subjectId)
      void existing.loadURL(`${APP_ENTRY_URL}?${query.toString()}`)
    }
    revealToolWindow(existing)
    return
  }

  const spec = TOOL_SPECS[kind]
  const initial = centeredPosition(spec.width, spec.height)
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
    // Windows 透明窗口默认会画一圈 1px 灰边（DWM 边框），关掉后才没有黑边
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
  toolStates.set(win, { anchored: false, subjectId })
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
