import { and, eq, lte } from 'drizzle-orm'
import { db } from '../db/index.js'
import { notices } from '../db/schema.js'
import { broadcastChange } from '../realtime/socket.js'
import { logger } from '../logger.js'

/** 定时通知扫描间隔：每 30 秒检查一次是否有到期通知 */
const SWEEP_INTERVAL_MS = 30_000
/** 单次扫描最多处理的通知条数，避免突然积压时一次性打满 */
const SWEEP_LIMIT = 500

let timer: ReturnType<typeof setInterval> | null = null
let sweeping = false

/**
 * 扫描已到期（publishAt <= 现在）且仍为 scheduled 的通知，
 * 切换为 sent 并向对应班级广播变更。返回本次成功发送的条数。
 */
export async function sweepScheduledNotices(): Promise<number> {
  const now = new Date()
  const due = await db
    .select({ id: notices.id, classId: notices.classId })
    .from(notices)
    .where(and(eq(notices.status, 'scheduled'), lte(notices.publishAt, now)))
    .limit(SWEEP_LIMIT)
  if (due.length === 0) return 0

  let sent = 0
  for (const row of due) {
    // 条件更新：只有仍为 scheduled 的记录才会被切换，保证同一条只发送一次
    const result = (await db
      .update(notices)
      .set({ status: 'sent' })
      .where(and(eq(notices.id, row.id), eq(notices.status, 'scheduled')))) as unknown as [
      { affectedRows?: number },
    ]
    const affected = result[0]?.affectedRows ?? 0
    if (affected > 0) {
      broadcastChange({ classId: row.classId, scope: 'notice', action: 'create' })
      sent += 1
    }
  }
  if (sent > 0) logger.info('定时通知已发布 ' + sent + ' 条')
  return sent
}

/** 启动定时通知调度器；返回停止函数，可重复调用不会重复启动 */
export function startNoticeScheduler(): () => void {
  if (timer) return stopNoticeScheduler
  const run = (): void => {
    if (sweeping) return
    sweeping = true
    void sweepScheduledNotices()
      .catch((error) => logger.warn({ err: error }, '定时通知扫描失败'))
      .finally(() => {
        sweeping = false
      })
  }
  timer = setInterval(run, SWEEP_INTERVAL_MS)
  timer.unref()
  run()
  logger.info('定时通知调度器已启动（每 ' + SWEEP_INTERVAL_MS / 1000 + ' 秒扫描一次）')
  return stopNoticeScheduler
}

/** 停止调度器（服务关闭时调用） */
export function stopNoticeScheduler(): void {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}
