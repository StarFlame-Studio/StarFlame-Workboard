import { app, BrowserWindow, ipcMain, screen } from 'electron'
import { join } from 'node:path'
import { UPDATE_PAGE_HTML } from './updatePage'
import { getMainWindow } from './window'
import { getSavedNoticePosition } from './noticePopup'
import type { UpdateStatus } from './updater'

/**
 * 桌面端更新悬浮窗。
 *
 * 视觉与悬浮通知窗一致（暖色玻璃卡片、左侧品牌竖线、衬线标题），
 * 区别是它接收鼠标：用户可以直接点「立即更新 / 在非上课时段自动更新 / 稍后」。
 * 主进程在每次更新状态变化时调用 showUpdatePopup(status) 刷新内容，
 * 动作通过预加载脚本回传（sf:update:popup:action），由 ipc.ts 注入具体处理。
 */

/** 卡片 420×244，四周 24px 透明边距（与通知窗同参数，投影不会被窗口边缘裁断） */
const WIDTH = 468
const HEIGHT = 248
const MARGIN = 24
const SCALE_BASE_WIDTH = 1920
const SCALE_BASE_HEIGHT = 1080
const SCALE_BOOST = 1.1
const MIN_SCALE = 1
const MAX_SCALE = 2.2
/** 状态变成「安装中」后停留一会儿再收起，让用户看到「正在重启」 */
const INSTALL_HIDE_MS = 2500
/** 正常提示显示满 10 秒自动收起（后续进度更新不续期） */
const AUTO_HIDE_MS = 10000

export interface UpdatePopupActions {
  /** 立即更新（下载完顺手安装） */
  now: () => void
  /** 打开静默自动更新 */
  auto: () => void
  /** 稍后 */
  later: () => void
}

interface RenderedUpdate {
  theme: 'light' | 'dark'
  kicker: string
  title: string
  body: string
  progress: boolean
  percent: number
  showNow: boolean
  showAuto: boolean
  showLater: boolean
  nowLabel: string
}

let popupWindow: BrowserWindow | null = null
let pageReady = false
let actions: UpdatePopupActions | null = null
let hideTimer: NodeJS.Timeout | null = null
let lastPayload: RenderedUpdate | null = null
let silentAuto = true

/**
 * 用户点过「稍后」：同一个版本不再自动弹窗。
 *
 * 下载过程中 updater 每个进度都会 push 一次状态，如果只是 hide()，
 * 下一条进度消息会立刻把窗口再弹出来，看起来就是「点了稍后关不掉」。
 * 所以这里记住被忽略的版本，直到出现新版本或用户主动检查/更新才解除。
 */
let dismissed = false
let dismissedVersion: string | null = null
/** 上一次真正显示过的状态，用来判断「下载完成」是不是刚刚到达 */
let lastState = ''
/** 自动收起过的版本：同版本的进度不再弹，但「下载完成可安装」要再提示一次 */
let autoHiddenVersion: string | null = null
let currentVersion: string | null = null
/** 当前是否希望窗口可见：hide() 之后，尚未完成的 render 回调不允许再把它弹出来 */
let wantVisible = false

/**
 * 更新悬浮窗停靠位置跟随「通知悬浮窗的显示位置」设置。
 *
 * 位置来自网页端设置，通知窗每次弹出时会把它落盘到 notice-popup.json；
 * 主窗口所在的显示器工作区、2K/4K 缩放和通知窗用同一套算法，保证两扇窗叠在同一个角。
 */
function computeBounds(): { x: number; y: number; width: number; height: number } {
  const position = getSavedNoticePosition()
  const main = getMainWindow()
  let area = screen.getPrimaryDisplay().workArea
  try {
    area = main ? screen.getDisplayMatching(main.getBounds()).workArea : screen.getPrimaryDisplay().workArea
  } catch {
    // 取不到显示器就沿用主显示器
  }
  const ratio = Math.max(area.width / SCALE_BASE_WIDTH, area.height / SCALE_BASE_HEIGHT)
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(ratio * SCALE_BOOST * 100) / 100))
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
  }
}

function ensureWindow(): BrowserWindow {
  if (popupWindow && !popupWindow.isDestroyed()) return popupWindow
  const bounds = computeBounds()
  const win = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    thickFrame: false,
    roundedCorners: false,
    alwaysOnTop: true,
    // 不抢键盘焦点：课堂上老师正在打字时不该被更新窗抢走焦点
    focusable: false,
    webPreferences: {
      preload: join(__dirname, '../preload/updatePopup.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.webContents.once('did-finish-load', () => {
    pageReady = true
    if (lastPayload) void render(lastPayload)
  })
  win.webContents.on('did-fail-load', () => {
    pageReady = false
  })
  win.on('closed', () => {
    popupWindow = null
    pageReady = false
  })
  void win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(UPDATE_PAGE_HTML))
  popupWindow = win
  return win
}

function clearHideTimer(): void {
  if (hideTimer) {
    clearTimeout(hideTimer)
    hideTimer = null
  }
}

async function render(payload: RenderedUpdate): Promise<void> {
  lastPayload = payload
  const win = ensureWindow()
  if (!pageReady) return
  const script = `window.__render && window.__render(${JSON.stringify(payload)})`
  try {
    await win.webContents.executeJavaScript(script, true)
  } catch {
    // 页面尚未就绪时忽略，did-finish-load 会重放 lastPayload
  }
}

function describe(status: UpdateStatus): RenderedUpdate | null {
  const version = status.version ? `v${status.version}` : ''
  const base: RenderedUpdate = {
    theme: 'dark',
    kicker: '星焰作业板 · 更新',
    title: '发现新版本',
    body: '',
    progress: false,
    percent: 0,
    showNow: false,
    showAuto: false,
    showLater: true,
    nowLabel: '立即更新',
  }
  switch (status.state) {
    case 'available':
      return {
        ...base,
        title: version ? `发现新版本 ${version}` : '发现新版本',
        body:
          status.message ||
          (silentAuto
            ? '正在后台下载安装包，下载完成后会自动重启安装。'
            : '新版本已就绪，点「立即更新」现在下载并安装。'),
        showNow: true,
        // 静默关闭时才提供「在非上课时段自动更新」
        showAuto: !silentAuto,
      }
    case 'downloading':
      return {
        ...base,
        title: version ? `正在下载 ${version}` : '正在下载更新',
        body: status.message || '下载完成后会自动重启安装，也可以点「稍后」先继续上课。',
        progress: true,
        percent: typeof status.percent === 'number' ? status.percent : 0,
        showLater: true,
      }
    case 'downloaded':
      return {
        ...base,
        title: version ? `${version} 已下载` : '新版本已下载',
        body: status.message || '重启后将自动完成安装，现在点「立即安装」可以马上重启。',
        showNow: true,
        nowLabel: '立即安装',
        showLater: true,
      }
    case 'installing':
      return {
        ...base,
        title: '正在重启安装',
        body: status.message || '应用即将重启完成更新，请稍候。',
        showNow: false,
        showLater: false,
      }
    default:
      // 检查更新失败（error）以及 idle/checking/not-available 都不弹悬浮窗
      return null
  }
}

/**
 * 显示满 10 秒后自动收起，并把当前版本按「稍后」处理：
 * 否则下载进度会立刻再把窗口弹出来，变成关了又开。
 */
function autoHideUpdatePopup(): void {
  if (!popupWindow || popupWindow.isDestroyed() || !popupWindow.isVisible()) return
  autoHiddenVersion = currentVersion
  hideUpdatePopup()
}

/** 主进程每次状态变化都调用它；返回 null 的分支（idle/checking/not-available）会收起窗口 */
export function showUpdatePopup(status: UpdateStatus, silent = silentAuto): void {
  // 更新检查在 app ready 之后才启动；这里再兜一层，避免极早期调用创建窗口
  if (!app.isReady()) return
  silentAuto = silent
  if (status.version) currentVersion = status.version
  const payload = describe(status)
  if (!payload) {
    hideUpdatePopup()
    return
  }
  // 点过「稍后」的版本继续静默更新，但不再弹窗；只有换了新版本才重新提示
  if (dismissed) {
    const nextVersion = status.version || currentVersion
    if (nextVersion && dismissedVersion && nextVersion !== dismissedVersion) {
      dismissed = false
      dismissedVersion = null
    } else {
      hideUpdatePopup()
      return
    }
  }
  // 自动收起之后：同版本进度保持安静；但下载完成时再弹一次安装提示
  if (autoHiddenVersion) {
    const nextVersion = status.version || currentVersion
    const readyToInstall = status.state === 'downloaded' && lastState !== 'downloaded'
    if (!readyToInstall && nextVersion === autoHiddenVersion) {
      hideUpdatePopup()
      return
    }
    autoHiddenVersion = null
  }
  lastState = status.state
  wantVisible = true
  void render(payload).then(() => {
    const win = ensureWindow()
    if (!wantVisible || win.isDestroyed()) return
    // 只有新弹出的那一刻开始计时；之后的状态/进度更新不续期
    if (!win.isVisible()) {
      win.showInactive()
      clearHideTimer()
      hideTimer = setTimeout(autoHideUpdatePopup, status.state === 'installing' ? INSTALL_HIDE_MS : AUTO_HIDE_MS)
    }
  })
}

export function hideUpdatePopup(): void {
  wantVisible = false
  clearHideTimer()
  if (popupWindow && !popupWindow.isDestroyed()) popupWindow.hide()
}

/** 用户点了「稍后」：隐藏窗口，并让同一个版本不再自动弹出 */
export function dismissUpdatePopup(): void {
  dismissed = true
  dismissedVersion = currentVersion
  hideUpdatePopup()
}

/** 用户主动检查/更新时调用：解除「稍后」的静默，允许重新提示 */
export function resetUpdatePopupDismissal(): void {
  dismissed = false
  dismissedVersion = null
  autoHiddenVersion = null
}

/** 通知悬浮窗位置设置变化后，把正在显示的更新窗挪到同一个角 */
export function reflowUpdatePopup(): void {
  if (!popupWindow || popupWindow.isDestroyed() || !popupWindow.isVisible()) return
  const bounds = computeBounds()
  try {
    popupWindow.setBounds(bounds)
  } catch {
    // 忽略
  }
}

export function destroyUpdatePopup(): void {
  clearHideTimer()
  if (popupWindow && !popupWindow.isDestroyed()) popupWindow.destroy()
  popupWindow = null
  pageReady = false
}

export function setUpdatePopupActions(next: UpdatePopupActions): void {
  actions = next
}

/** 在 ipc.ts 中调用一次 */
export function registerUpdatePopupIpc(): void {
  ipcMain.on('sf:update:popup:action', (_event, name: unknown) => {
    const action = typeof name === 'string' ? name : ''
    if (action === 'later') {
      dismissUpdatePopup()
      actions?.later()
      return
    }
    if (action === 'auto') {
      hideUpdatePopup()
      actions?.auto()
      return
    }
    if (action === 'now') {
      hideUpdatePopup()
      actions?.now()
    }
  })
}
