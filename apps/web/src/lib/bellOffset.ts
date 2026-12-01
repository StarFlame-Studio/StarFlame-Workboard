/**
 * 课铃偏移。
 *
 * 作息时间表（schedule.weekly / schedule.periods）记录的是学校「官方时间」，
 * 而课铃常常比官方时间提前或延后响：
 * - 正数 = 提前响铃（铃声早于作息时间）；
 * - 负数 = 延后响铃。
 *
 * 主页的时间卡里，时钟与作息时间文字保持原样不变，只有「距离放学」的倒计时
 * 与进度条跟随课铃时间（提前/延后多少秒，倒计时就提前/延后多少秒归零）。
 *
 * 偏移量支持两位小数（课铃与人声/打铃器之间的偏差常是零点几秒），
 * 另外提供「自动时间偏移」：每天按设定的增量自动累加一次偏移量，
 * 用来抵消打铃器每天固定漂移的那一小段。
 */

/** 偏移秒数的上下限（±30 分钟） */
export const BELL_OFFSET_MIN = -1800
export const BELL_OFFSET_MAX = 1800
/** 偏移量的精度：两位小数 */
export const BELL_OFFSET_PRECISION = 2
/** 自动时间偏移每日增量的上下限（±60 秒） */
export const BELL_AUTO_STEP_MIN = -60
export const BELL_AUTO_STEP_MAX = 60
/** 自动时间偏移每日增量的最小步进 */
export const BELL_AUTO_STEP_INCREMENT = 0.05

export interface BellOffsetConfig {
  /** 课铃偏移（秒，正数提前 / 负数延后） */
  seconds: number
}

export interface BellAutoOffsetConfig {
  /** 是否启用「每天自动调整时间偏移量」 */
  enabled: boolean
  /** 每天自动累加的增量（秒，正数 = 每天再多提前一点） */
  step: number
  /** 上一次自动累加的日期（YYYY-MM-DD），用于判断今天是否已经累加过 */
  appliedAt: string
}

/** 按两位小数四舍五入，消掉浮点误差（0.1 + 0.2 之类） */
export function roundOffset(value: number): number {
  return Math.round(value * 100) / 100
}

/** 把任意输入收敛成 -1800 ~ 1800 的两位小数秒；非法值返回 fallback */
export function normalizeBellOffset(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return fallback
  const rounded = roundOffset(num)
  return Math.min(BELL_OFFSET_MAX, Math.max(BELL_OFFSET_MIN, rounded))
}

/** 把自动增量收敛成 -60 ~ 60 的两位小数秒 */
export function normalizeAutoStep(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return fallback
  const rounded = roundOffset(num)
  return Math.min(BELL_AUTO_STEP_MAX, Math.max(BELL_AUTO_STEP_MIN, rounded))
}

/** 从班级设置里读出课铃偏移配置 */
export function readBellOffsetConfig(settings: Record<string, unknown>): BellOffsetConfig {
  return { seconds: normalizeBellOffset(settings['schedule.bellOffset']) }
}

/** 从班级设置里读出自动时间偏移配置 */
export function readBellAutoOffsetConfig(settings: Record<string, unknown>): BellAutoOffsetConfig {
  return {
    enabled: settings['schedule.bellOffsetAutoEnabled'] === true,
    step: normalizeAutoStep(settings['schedule.bellOffsetAutoStep']),
    appliedAt: typeof settings['schedule.bellOffsetAutoAppliedAt'] === 'string'
      ? String(settings['schedule.bellOffsetAutoAppliedAt'])
      : '',
  }
}

/** 秒数文本：整数不带小数点，小数最多两位且去掉末尾多余的 0 */
function secondsText(seconds: number): string {
  if (Number.isInteger(seconds)) return String(seconds)
  return seconds.toFixed(2).replace(/0+$/, '')
}

/** 把秒数写成「5 分 30 秒」「14.15 秒」这种可读时长 */
export function formatBellDuration(totalSeconds: number): string {
  const abs = Math.abs(roundOffset(totalSeconds))
  const minutes = Math.floor(abs / 60)
  // 小数秒要保留两位，不能四舍五入成整数
  const seconds = roundOffset(abs - minutes * 60)
  if (minutes > 0 && seconds > 0) return minutes + ' 分 ' + secondsText(seconds) + ' 秒'
  if (minutes > 0) return minutes + ' 分钟'
  return secondsText(seconds) + ' 秒'
}

/** 课铃偏移的可读描述，例如「提前 5 分 30 秒」/「延后 3 分钟」/「无偏移」 */
export function describeBellOffset(offset: number): string {
  if (!offset) return '无偏移'
  const text = formatBellDuration(offset)
  return offset > 0 ? '提前 ' + text : '延后 ' + text
}

/** 数字输入框的展示文本：整数不带小数点，小数最多两位 */
export function formatOffsetInput(value: number): string {
  return secondsText(roundOffset(value))
}
