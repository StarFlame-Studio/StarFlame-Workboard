/**
 * 放学倒计时（时间卡片右侧板块 + 独立的「放学倒计时」功能卡共用）。
 *
 * 抽成纯函数而不是塞在 TimeCard 里：编辑模式允许把「放学倒计时」单独放成一张卡片，
 * 那时时间卡片要隐藏自己的倒计时板块，但两处的算法必须完全一致（课铃偏移、住宿第二段、
 * 进度百分比都一样），否则同屏出现两个不一样的时间会被当成 bug。
 */
import { computed, type ComputedRef, type Ref } from 'vue'
import { describeBellOffset, type BellOffsetConfig } from './bellOffset'

export interface DaySchedule {
  start: string
  end: string
  /** 住宿生放学时间；为空或不晚于走读放学时不显示第二段 */
  endBoarding?: string | null
}

export type WeeklySchedule = Record<string, DaySchedule | null>

export interface SchoolCountdown {
  enabled: boolean
  label: string
  countdown: string
  percent: number
  startText: string
  endText: string
  color: string
  hasBoarding: boolean
  bellHint: string
}

export const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const

export function parseTime(value: string): { h: number; m: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec((value || '').trim())
  if (!match) return null
  const h = Number(match[1])
  const m = Number(match[2])
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return null
  return { h, m }
}

export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return h + ' 时 ' + String(m).padStart(2, '0') + ' 分'
  if (m > 0) return m + ' 分 ' + String(s).padStart(2, '0') + ' 秒'
  return s + ' 秒'
}

/** 当前阶段：上学前 → 走读 → 住宿 → 全部结束 */
export function useSchoolCountdown(
  now: Ref<Date>,
  weekly: Ref<WeeklySchedule | undefined>,
  bell: Ref<BellOffsetConfig | undefined>,
): ComputedRef<SchoolCountdown> {
  return computed(() => {
    const disabled: SchoolCountdown = {
      enabled: false,
      label: '',
      countdown: '',
      percent: 0,
      startText: '',
      endText: '',
      color: 'primary',
      hasBoarding: false,
      bellHint: '',
    }

    const dayKey = DAY_KEYS[now.value.getDay()] ?? 'mon'
    const day = weekly.value?.[dayKey]
    if (!day || !day.start || !day.end) return disabled

    const startT = parseTime(day.start)
    const endT = parseTime(day.end)
    if (!startT || !endT) return disabled

    const d = now.value
    const startAt = new Date(d.getFullYear(), d.getMonth(), d.getDate(), startT.h, startT.m, 0, 0)

    /** 课铃偏移（秒）：正数提前，负数延后；只影响倒计时的终点，时间文字仍显示作息原值 */
    const bellOffset = bell.value?.seconds ?? 0
    const dayEndAt = new Date(d.getFullYear(), d.getMonth(), d.getDate(), endT.h, endT.m, 0, 0)
    // 偏移支持小数秒：直接按毫秒扣，避免 setSeconds 把 0.15 秒截掉
    dayEndAt.setTime(dayEndAt.getTime() - bellOffset * 1000)

    // 住宿生放学：只有晚于走读放学时间时才作为第二阶段
    const boardingT = day.endBoarding ? parseTime(day.endBoarding) : null
    const hasBoarding = Boolean(boardingT) && endT.h * 60 + endT.m < (boardingT as { h: number; m: number }).h * 60 + (boardingT as { h: number; m: number }).m
    const boardEndAt = hasBoarding
      ? new Date(
          d.getFullYear(),
          d.getMonth(),
          d.getDate(),
          (boardingT as { h: number }).h,
          (boardingT as { m: number }).m,
          0,
          0,
        )
      : null
    // 住宿生放学同样跟随课铃偏移
    if (boardEndAt) boardEndAt.setTime(boardEndAt.getTime() - bellOffset * 1000)

    const t = d.getTime()
    const startMs = startAt.getTime()
    const dayEndMs = dayEndAt.getTime()
    const boardEndMs = boardEndAt ? boardEndAt.getTime() : dayEndMs

    const stagePercent = (from: number, to: number): number => {
      if (to <= from) return 100
      return Math.min(100, Math.max(0, Math.round(((t - from) / (to - from)) * 100)))
    }

    let label = '距离放学'
    let countdown = ''
    let color = 'primary'
    let percent = 0
    let startText = day.start
    let endText = day.end

    if (t < startMs) {
      label = '距离上学'
      color = 'info'
      countdown = formatDuration(startMs - t)
      percent = stagePercent(startMs, dayEndMs)
    } else if (t < dayEndMs) {
      label = hasBoarding ? '距离走读生放学还有' : '距离放学'
      countdown = formatDuration(dayEndMs - t)
      percent = stagePercent(startMs, dayEndMs)
      color = percent >= 85 ? 'warning' : 'primary'
    } else if (hasBoarding && t < boardEndMs) {
      label = '距离住宿生放学还有'
      countdown = formatDuration(boardEndMs - t)
      percent = stagePercent(dayEndMs, boardEndMs)
      startText = day.end
      endText = String(day.endBoarding)
      color = percent >= 85 ? 'warning' : 'primary'
    } else {
      label = '已放学'
      color = 'success'
      countdown = '今天已结束'
      percent = 100
      if (hasBoarding) {
        startText = day.end
        endText = String(day.endBoarding)
      }
    }

    // 「提前 5 分钟」这类提示，无偏移时不显示
    const bellHint = bellOffset ? describeBellOffset(bellOffset) : ''
    return { enabled: true, label, countdown, percent, startText, endText, color, hasBoarding, bellHint }
  })
}
