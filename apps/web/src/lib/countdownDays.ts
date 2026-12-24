/**
 * 倒数日：法定节假日 + 手动设定的倒数日。
 *
 * 节假日数据来自国务院办公厅每年发布的放假安排通知（2026、2027 年），
 * 跨年后如果还没补上新一年的通知，卡片会继续展示已有年份的条目。
 * 手动倒数日只存本机（localSettings），不同步云端，和看板布局一样属于「这台设备怎么用」。
 */
import { localSettings, writeLocalSetting } from './localSettings'

export const COUNTDOWN_DAYS_KEY = 'board.countdownDays'

export interface Holiday {
  name: string
  /** 放假第一天 YYYY-MM-DD */
  start: string
  /** 放假最后一天 YYYY-MM-DD */
  end: string
}

/** 法定节假日放假区间（国务院办公厅通知） */
export const HOLIDAYS: Holiday[] = [
  // 2026 年（国办发〔2025〕通知，2025-11-04）
  { name: '元旦', start: '2026-01-01', end: '2026-01-03' },
  { name: '春节', start: '2026-02-15', end: '2026-02-23' },
  { name: '清明节', start: '2026-04-04', end: '2026-04-06' },
  { name: '劳动节', start: '2026-05-01', end: '2026-05-05' },
  { name: '端午节', start: '2026-06-19', end: '2026-06-21' },
  { name: '中秋节', start: '2026-09-25', end: '2026-09-27' },
  { name: '国庆节', start: '2026-10-01', end: '2026-10-07' },
  // 2027 年（国办发〔2026〕通知，2026-11-05）
  { name: '元旦', start: '2027-01-01', end: '2027-01-03' },
  { name: '春节', start: '2027-02-05', end: '2027-02-13' },
  { name: '清明节', start: '2027-04-03', end: '2027-04-05' },
  { name: '劳动节', start: '2027-05-01', end: '2027-05-05' },
  { name: '端午节', start: '2027-06-09', end: '2027-06-09' },
  { name: '中秋节', start: '2027-09-15', end: '2027-09-15' },
  { name: '国庆节', start: '2027-10-01', end: '2027-10-07' },
]

export interface ManualCountdown {
  id: string
  name: string
  /** YYYY-MM-DD */
  date: string
}

export interface CountdownItem {
  id: string
  name: string
  /** YYYY-MM-DD */
  date: string
  /** 节假日才有的结束日期 */
  end?: string
  /** 距今天数：正数为还有 N 天，0 为今天，负数为已过 N 天 */
  days: number
  /** 节假日专用：今天正处在假期区间内 */
  ongoing?: boolean
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** 是否是合法日期字符串（并校验真实存在的日期，如 2026-02-30 不通过） */
export function isValidDateString(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d
}

function dayNumberOfDate(now: Date): number {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000
}

function dayNumberOfString(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / 86400000
}

/** 距今天数：正数为还有 N 天，0 为今天，负数为已过 N 天（按自然日计算，避开夏令时） */
export function daysUntil(date: string, now: Date): number {
  return Math.round(dayNumberOfString(date) - dayNumberOfDate(now))
}

function createId(): string {
  return 'cd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
}

export function readManualCountdowns(): ManualCountdown[] {
  const raw = localSettings.value[COUNTDOWN_DAYS_KEY]
  if (!Array.isArray(raw)) return []
  const list: ManualCountdown[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const source = item as Partial<ManualCountdown>
    if (typeof source.name !== 'string' || !source.name.trim()) continue
    if (!isValidDateString(source.date)) continue
    list.push({
      id: typeof source.id === 'string' && source.id ? source.id : createId(),
      name: source.name.trim(),
      date: source.date,
    })
  }
  return list
}

export function saveManualCountdowns(list: ManualCountdown[]): void {
  writeLocalSetting(COUNTDOWN_DAYS_KEY, list)
}

export function addManualCountdown(name: string, date: string): ManualCountdown[] {
  const trimmed = name.trim()
  const list = readManualCountdowns()
  if (!trimmed || !isValidDateString(date)) return list
  const next = [...list, { id: createId(), name: trimmed, date }]
  saveManualCountdowns(next)
  return next
}

export function removeManualCountdown(id: string): ManualCountdown[] {
  const next = readManualCountdowns().filter((item) => item.id !== id)
  saveManualCountdowns(next)
  return next
}

/** 手动倒数日：未来的按由近到远排，已过的排在后面（越近越靠前） */
export function manualCountdownItems(list: ManualCountdown[], now: Date): CountdownItem[] {
  return list
    .map((item) => ({ ...item, days: daysUntil(item.date, now) }))
    .sort((a, b) => {
      const aPast = a.days < 0 ? 1 : 0
      const bPast = b.days < 0 ? 1 : 0
      if (aPast !== bPast) return aPast - bPast
      if (aPast) return b.days - a.days
      return a.days - b.days
    })
}

/** 全部法定节假日（按日期升序），附距今天数 */
export function holidayItems(now: Date): CountdownItem[] {
  return HOLIDAYS.map((holiday) => {
    const days = daysUntil(holiday.start, now)
    return {
      id: holiday.name + '|' + holiday.start,
      name: holiday.name,
      date: holiday.start,
      end: holiday.end,
      days,
      ongoing: days <= 0 && daysUntil(holiday.end, now) >= 0,
    }
  }).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/** 格式化倒数日日期，例如 2027-01-01 → 2027年1月1日 */
export function formatCountdownDate(value: string): string {
  const [year, month, day] = value.split('-')
  return `${year}年${Number(month)}月${Number(day)}日`
}

/** 格式化日期区间；同年只显示一次年份，例如 2027年1月1日 – 1月3日 */
export function formatCountdownRange(start: string, end?: string): string {
  const startLabel = formatCountdownDate(start)
  if (!end || end === start) return startLabel
  if (start.slice(0, 4) === end.slice(0, 4)) {
    const [, month, day] = end.split('-')
    return `${startLabel} – ${Number(month)}月${Number(day)}日`
  }
  return `${startLabel} – ${formatCountdownDate(end)}`
}

/**
 * 卡片上展示的那一条：有手动倒数日就优先手动（取最近的一个未来日期，全过了就取最近过去的），
 * 没有手动倒数日时默认展示法定节假日（下一个未开始的节假日）。
 */
export function pickCardItem(manualList: ManualCountdown[], now: Date): CountdownItem | null {
  if (manualList.length > 0) {
    const items = manualCountdownItems(manualList, now)
    return items.find((item) => item.days >= 0) ?? items[0] ?? null
  }
  const holidays = holidayItems(now)
  return holidays.find((item) => item.ongoing || item.days >= 0) ?? holidays[holidays.length - 1] ?? null
}
