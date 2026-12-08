import { ref } from 'vue'
import type { TimerState } from './timeTools'

/** 计时器/秒表最小化后停靠的屏幕角落 */
export type BadgeCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

const CORNER_KEY = 'sf.timetools.badge.corner.v1'

function readCorner(): BadgeCorner {
  try {
    const raw = localStorage.getItem(CORNER_KEY)
    if (raw === 'top-left' || raw === 'top-right' || raw === 'bottom-left' || raw === 'bottom-right') {
      return raw
    }
  } catch {
    // 隐私模式下 localStorage 不可用，落到默认值
  }
  return 'top-right'
}

/** 最小化停靠位置（设置里可改） */
export const badgeCorner = ref<BadgeCorner>(readCorner())

export function setBadgeCorner(corner: BadgeCorner): void {
  badgeCorner.value = corner
  try {
    localStorage.setItem(CORNER_KEY, corner)
  } catch {
    // 存不下来只影响下次启动，不影响本次
  }
}

/** 当前最小化到角落的是哪个计时器（null 表示没有最小化） */
export type BadgeTarget = { kind: 'timer'; timer: TimerState } | { kind: 'stopwatch' }

export const badgeTarget = ref<BadgeTarget | null>(null)

export function minimizeToBadge(target: BadgeTarget): void {
  badgeTarget.value = target
}

export function restoreFromBadge(): void {
  badgeTarget.value = null
}
