/**
 * 时间卡片右半部分的组件轮换配置。
 *
 * items 是可重复、可调整顺序的轮换槽位：每个槽位独立选 空 / 放学倒计时 /
 * 天气 / 倒数日；interval 是所有槽位共用的轮换间隔（秒）。
 * 旧版配置 `items: ['school', ...] + seconds: { ... }` 在读取时自动迁移。
 */

export type TimeCardRotateKey = 'empty' | 'school' | 'countdown' | 'weather'

export interface TimeCardRotationItem {
  id: string
  type: TimeCardRotateKey
}

export interface TimeCardRotationConfig {
  /** 按顺序轮换的组件槽位，允许重复添加同一种组件 */
  items: TimeCardRotationItem[]
  /** 轮换间隔（秒），所有槽位共用 */
  interval: number
}

export const TIME_CARD_ROTATE_KEY = 'timeCard.rotate'

export const TIME_CARD_ROTATE_OPTIONS: Array<{
  key: TimeCardRotateKey
  title: string
  desc: string
  icon: string
}> = [
  {
    key: 'empty',
    title: '空',
    desc: '按轮换时间留空一次，不显示右侧内容',
    icon: 'mdi-minus',
  },
  {
    key: 'school',
    title: '放学倒计时',
    desc: '显示当前阶段的放学倒计时与进度',
    icon: 'mdi-school-outline',
  },
  {
    key: 'weather',
    title: '实时天气',
    desc: '显示当前城市天气、温度与空气质量',
    icon: 'mdi-weather-partly-cloudy',
  },
  {
    key: 'countdown',
    title: '倒数日',
    desc: '优先显示手动倒数日，没有时显示最近的法定节假日',
    icon: 'mdi-calendar-star',
  },
]

export const TIME_CARD_ROTATE_MIN_SECONDS = 3
export const TIME_CARD_ROTATE_MAX_SECONDS = 600

const ROTATE_KEYS: TimeCardRotateKey[] = TIME_CARD_ROTATE_OPTIONS.map((item) => item.key)

export const DEFAULT_TIME_CARD_ROTATION: TimeCardRotationConfig = {
  items: [
    { id: 'default-school', type: 'school' },
    { id: 'default-countdown', type: 'countdown' },
  ],
  interval: 15,
}

let slotSeq = 0

/** 创建新的轮换槽位；同一组件可反复添加，id 只用于编辑时定位 */
export function createTimeCardRotationItem(type: TimeCardRotateKey): TimeCardRotationItem {
  slotSeq = (slotSeq + 1) % 1000000
  return {
    id: 'slot-' + Date.now().toString(36) + '-' + slotSeq.toString(36),
    type,
  }
}

export function cloneTimeCardRotation(config: TimeCardRotationConfig): TimeCardRotationConfig {
  return {
    items: config.items.map((item) => ({ ...item })),
    interval: config.interval,
  }
}

function isRotateKey(value: unknown): value is TimeCardRotateKey {
  return typeof value === 'string' && (ROTATE_KEYS as string[]).includes(value)
}

function clampSeconds(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return fallback
  return Math.min(TIME_CARD_ROTATE_MAX_SECONDS, Math.max(TIME_CARD_ROTATE_MIN_SECONDS, Math.round(number)))
}

function parseItem(raw: unknown, index: number, seen: Set<string>): TimeCardRotationItem | null {
  let rawType: unknown
  let rawId: unknown
  if (typeof raw === 'string') {
    rawType = raw
  } else if (raw && typeof raw === 'object') {
    const source = raw as { type?: unknown; key?: unknown; id?: unknown }
    rawType = source.type ?? source.key
    rawId = source.id
  }
  if (!isRotateKey(rawType)) return null
  const type = rawType
  let id = typeof rawId === 'string' && rawId.trim() ? rawId.trim() : 'slot-' + (index + 1) + '-' + type
  if (seen.has(id)) {
    let suffix = 2
    while (seen.has(id + '-' + suffix)) suffix += 1
    id = id + '-' + suffix
  }
  seen.add(id)
  return { id, type }
}

/** 容错读取：兼容旧版 items 字符串数组 + seconds 对象；未知组件忽略，间隔限制在合法范围 */
export function normalizeTimeCardRotation(raw: unknown): TimeCardRotationConfig {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : undefined
  const rawItems = source && Array.isArray(source.items) ? source.items : DEFAULT_TIME_CARD_ROTATION.items
  const seen = new Set<string>()
  const items = rawItems
    .map((entry, index) => parseItem(entry, index, seen))
    .filter((entry): entry is TimeCardRotationItem => Boolean(entry))

  let rawInterval: unknown = source?.interval
  if (rawInterval === undefined && source && typeof source.seconds === 'number') {
    rawInterval = source.seconds
  }
  if (rawInterval === undefined && source && source.seconds && typeof source.seconds === 'object') {
    const legacySeconds = source.seconds as Record<string, unknown>
    // 旧版每个组件各自计时；迁移为统一间隔时取第一个启用组件的停留时间
    const first = items.find((item) => item.type !== 'empty') ?? items[0]
    if (first) rawInterval = legacySeconds[first.type]
  }
  const interval = clampSeconds(rawInterval, DEFAULT_TIME_CARD_ROTATION.interval)
  return { items, interval }
}

export function timeCardRotationFromSettings(settings: Record<string, unknown>): TimeCardRotationConfig {
  return normalizeTimeCardRotation(settings[TIME_CARD_ROTATE_KEY])
}
