/**
 * 桌面端通知显示设置（本机保存，不参与班级云端同步）。
 *
 * - 显示方式可多选：内置悬浮窗 / 系统通知；
 * - 悬浮窗可选四个角落；同时开启系统通知时右下角要留给系统横幅，不开放给悬浮窗。
 *
 * 网页端没有 Electron 桥，悬浮窗不可用，统一退回系统通知（保持原有行为）。
 */
import type { NoticePopupPosition } from './platform/desktop'

export type { NoticePopupPosition }

export type NoticeDisplayMode = 'popup' | 'system'

export const NOTICE_DISPLAY_MODES_KEY = 'notification.displayModes'
export const NOTICE_POPUP_POSITION_KEY = 'notification.popupPosition'

export const DEFAULT_NOTICE_DISPLAY_MODES: NoticeDisplayMode[] = ['popup']
export const DEFAULT_NOTICE_POPUP_POSITION: NoticePopupPosition = 'top-right'

export interface NoticeDisplayModeOption {
  value: NoticeDisplayMode
  title: string
  desc: string
}

export const NOTICE_DISPLAY_MODE_OPTIONS: NoticeDisplayModeOption[] = [
  {
    value: 'popup',
    title: '悬浮窗显示',
    desc: '在屏幕选定角落弹出内置悬浮窗，直接显示通知标题和正文；不抢鼠标、不抢键盘焦点',
  },
  {
    value: 'system',
    title: '系统通知',
    desc: '交给 Windows 通知中心弹出横幅；需要系统里允许星焰作业板发送通知',
  },
]

export interface NoticePopupPositionOption {
  value: NoticePopupPosition
  title: string
}

export const NOTICE_POPUP_POSITION_OPTIONS: NoticePopupPositionOption[] = [
  { value: 'top-left', title: '左上' },
  { value: 'top-right', title: '右上' },
  { value: 'bottom-left', title: '左下' },
  { value: 'bottom-right', title: '右下' },
]

const MODES: NoticeDisplayMode[] = ['popup', 'system']
const POSITIONS: NoticePopupPosition[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right']

function isMode(value: unknown): value is NoticeDisplayMode {
  return typeof value === 'string' && (MODES as string[]).includes(value)
}

function isPosition(value: unknown): value is NoticePopupPosition {
  return typeof value === 'string' && (POSITIONS as string[]).includes(value)
}

/** 读取显示方式：脏数据/空数组一律退回默认，并保证至少一种方式 */
export function normalizeNoticeDisplayModes(value: unknown): NoticeDisplayMode[] {
  const list = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : []
  const out: NoticeDisplayMode[] = []
  for (const item of list) {
    const mode = typeof item === 'string' ? item.trim() : item
    if (isMode(mode) && !out.includes(mode)) out.push(mode)
  }
  return out.length > 0 ? out : [...DEFAULT_NOTICE_DISPLAY_MODES]
}

export function normalizeNoticePopupPosition(value: unknown): NoticePopupPosition {
  return isPosition(value) ? value : DEFAULT_NOTICE_POPUP_POSITION
}

/** 同时开启悬浮窗与系统通知时，右下角被系统横幅占用 */
export function isNoticePositionBlocked(
  position: NoticePopupPosition,
  modes: NoticeDisplayMode[],
): boolean {
  return position === 'bottom-right' && modes.includes('popup') && modes.includes('system')
}

/** 实际生效的位置：被占用的右下角自动退回右上角 */
export function resolveNoticePopupPosition(
  modes: NoticeDisplayMode[],
  position: NoticePopupPosition,
): NoticePopupPosition {
  return isNoticePositionBlocked(position, modes) ? DEFAULT_NOTICE_POPUP_POSITION : position
}
