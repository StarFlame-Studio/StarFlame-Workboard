import { eq } from 'drizzle-orm'
import { db, pool } from '../db/index.js'
import { classes } from '../db/schema.js'
import { broadcastChange } from '../realtime/socket.js'
import { logger } from '../logger.js'

/**
 * 自动时间偏移。
 *
 * 打铃器每天会固定漂移一点点，靠人工隔几天改一次偏移量很麻烦。
 * 开启「自动时间偏移」后，每天零点过后按设定的增量把时间偏移量累加一次，
 * 例如偏移 14.15 秒、增量 1.35 秒 → 第二天变成 15.50 秒。
 *
 * 累加在服务端做：设备关机、网页没打开也照样生效，
 * 并且用 schedule.bellOffsetAutoAppliedAt（YYYY-MM-DD）保证同一天只累加一次。
 */

/** 扫描间隔：每分钟检查一次是否跨天 */
const SWEEP_INTERVAL_MS = 60_000
/** 偏移量上下限，与前端 BELL_OFFSET_MIN/MAX 保持一致 */
const OFFSET_MIN = -1800
const OFFSET_MAX = 1800
/** 增量上下限，与前端 BELL_AUTO_STEP_MIN/MAX 保持一致 */
const STEP_MIN = -60
const STEP_MAX = 60

let timer: ReturnType<typeof setInterval> | null = null
let sweeping = false

const DATE_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** 今天的日期（Asia/Shanghai），格式 YYYY-MM-DD */
export function todayInShanghai(now: Date = new Date()): string {
  return DATE_FMT.format(now)
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function toNumber(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(num) ? num : fallback
}

/**
 * 对所有开启了自动时间偏移的班级执行一次「跨天累加」。
 * 返回本次实际累加的班级数。
 */
export async function sweepBellAutoOffset(now: Date = new Date()): Promise<number> {
  const today = todayInShanghai(now)
  const rows = await db.select({ id: classes.id, settings: classes.settings }).from(classes)
  let applied = 0
  for (const row of rows) {
    const current = (row.settings as Record<string, unknown> | null) ?? {}
    if (current['schedule.bellOffsetAutoEnabled'] !== true) continue
    const step = round2(clamp(toNumber(current['schedule.bellOffsetAutoStep']), STEP_MIN, STEP_MAX))
    if (!step) continue
    const appliedAt = String(current['schedule.bellOffsetAutoAppliedAt'] ?? '')
    if (appliedAt === today) continue
    const next = round2(clamp(toNumber(current['schedule.bellOffset']) + step, OFFSET_MIN, OFFSET_MAX))
    const patch: Record<string, unknown> = {
      'schedule.bellOffset': next,
      'schedule.bellOffsetAutoAppliedAt': today,
    }
    // classes.settings 里只放作息键，直接合并补丁即可
    const nextSettings: Record<string, unknown> = { ...current, ...patch }
    await db.update(classes).set({ settings: nextSettings as never }).where(eq(classes.id, row.id))
    broadcastChange({ classId: row.id, scope: 'settings', action: 'update' })
    applied += 1
  }
  if (applied > 0) logger.info('自动时间偏移已累加 ' + applied + ' 个班级')
  return applied
}

/** 启动自动时间偏移调度器；返回停止函数，可重复调用不会重复启动 */
export function startBellOffsetScheduler(): () => void {
  if (timer) return stopBellOffsetScheduler
  const run = (): void => {
    if (sweeping) return
    sweeping = true
    void withSchedulerLock('wb_bell_offset', () => sweepBellAutoOffset())
      .catch((error) => logger.warn({ err: error }, '自动时间偏移扫描失败'))
      .finally(() => {
        sweeping = false
      })
  }
  // 启动后先跑一次（服务重启当天可能已经跨天过），之后每分钟检查
  setTimeout(run, 5_000).unref()
  timer = setInterval(run, SWEEP_INTERVAL_MS)
  timer.unref()
  return stopBellOffsetScheduler
}

/** 停止自动时间偏移调度器 */
export function stopBellOffsetScheduler(): void {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}

/** 跨实例互斥：用 MySQL 命名锁保证同一时刻只有一个实例执行跨天累加 */
async function withSchedulerLock<T>(name: string, fn: () => Promise<T>): Promise<T | null> {
  const conn = await pool.getConnection()
  try {
    const [rows] = (await conn.query('SELECT GET_LOCK(?, 0) AS ok', [name])) as unknown as [
      Array<{ ok: number | null }>,
    ]
    if (!rows?.[0]?.ok) return null
    try {
      return await fn()
    } finally {
      await conn.query('SELECT RELEASE_LOCK(?)', [name]).catch(() => undefined)
    }
  } finally {
    conn.release()
  }
}
