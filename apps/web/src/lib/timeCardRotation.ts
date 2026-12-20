/**
 * 时间卡片右半部分的组件轮换配置。
 *
 * 组件按固定顺序展示：放学倒计时 → 倒数日 → 实时天气。默认只开启
 * 「放学倒计时 + 倒数日」，每个组件停留 15 秒；每个组件的停留时间独立可调。
 */

export type TimeCardRotateKey = 'school' | 'countdown' | 'weather'

export interface TimeCardRotationConfig {
  /** 已启用的组件，顺序固定为定义顺序 */
  items: TimeCardRotateKey[]
  /** 每个组件停留的秒数 */
  seconds: Record<TimeCardRotateKey, number>
}

export const TIME_CARD_ROTATE_KEY = 'timeCard.rotate'

export const TIME_CARD_ROTATE_OPTIONS: Array<{
  key: TimeCardRotateKey
  title: string
  desc: string
  icon: string
}> = [
  {
    key: 'school',
    title: '放学倒计时',
    desc: '显示当前阶段的放学倒计时与进度',
    icon: 'mdi-school-outline',
  },
  {
    key: 'countdown',
    title: '倒数日',
    desc: '优先显示手动倒数日，没有时显示最近的法定节假日',
    icon: 'mdi-calendar-star',
  },
  {
    key: 'weather',
    title: '实时天气',
    desc: '显示当前城市天气、温度与空气质量',
    icon: 'mdi-weather-partly-cloudy',
  },
]

export const TIME_CARD_ROTATE_MIN_SECONDS = 3
export const TIME_CARD_ROTATE_MAX_SECONDS = 600

const ROTATE_KEYS = TIME_CARD_ROTATE_OPTIONS.map((item) => item.key)

export const DEFAULT_TIME_CARD_ROTATION: TimeCardRotationConfig = {
  items: ['school', 'countdown'],
  seconds: { school: 15, countdown: 15, weather: 15 },
}

function clampSeconds(value: unknown, fallback: number): number {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return fallback
  return Math.min(TIME_CARD_ROTATE_MAX_SECONDS, Math.max(TIME_CARD_ROTATE_MIN_SECONDS, Math.round(number)))
}

/** 容错读取：缺省/旧数据回退默认值，未知组件忽略，秒数限制在合法范围 */
export function normalizeTimeCardRotation(raw: unknown): TimeCardRotationConfig {
  const source = raw && typeof raw === 'object' ? (raw as Partial<TimeCardRotationConfig>) : undefined
  const rawItems = source && Array.isArray(source.items) ? source.items : DEFAULT_TIME_CARD_ROTATION.items
  const selected = new Set(
    rawItems.filter((item): item is TimeCardRotateKey => ROTATE_KEYS.includes(item as TimeCardRotateKey)),
  )
  const rawSeconds =
    source && source.seconds && typeof source.seconds === 'object'
      ? (source.seconds as Partial<Record<TimeCardRotateKey, unknown>>)
      : {}
  const seconds = {
    school: clampSeconds(rawSeconds.school, DEFAULT_TIME_CARD_ROTATION.seconds.school),
    countdown: clampSeconds(rawSeconds.countdown, DEFAULT_TIME_CARD_ROTATION.seconds.countdown),
    weather: clampSeconds(rawSeconds.weather, DEFAULT_TIME_CARD_ROTATION.seconds.weather),
  }
  return { items: ROTATE_KEYS.filter((key) => selected.has(key)), seconds }
}

export function timeCardRotationFromSettings(settings: Record<string, unknown>): TimeCardRotationConfig {
  return normalizeTimeCardRotation(settings[TIME_CARD_ROTATE_KEY])
}
