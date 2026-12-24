import { and, eq, gt, isNotNull, lte, or } from 'drizzle-orm'
import { db } from '../db/index.js'
import { globalAnnouncements, notices } from '../db/schema.js'
import { broadcastAllChange, broadcastChange } from '../realtime/socket.js'
import { logger } from '../logger.js'
import { invalidate, invalidateClass } from './cache.js'

/** 定时通知扫描间隔：每 5 秒检查一次，保证到点通知尽快广播到大屏 */
const SWEEP_INTERVAL_MS = 5_000
/** 单次扫描最多处理的通知条数，避免突然积压时一次性打满 */
const SWEEP_LIMIT = 500

let timer: ReturnType<typeof setInterval> | null = null
let sweeping = false
/**
 * 上一次全局公告扫描时间：用于判断本次扫描期间是否有公告到点发送或到期，
 * 若有则广播给所有看板，让定时公告与过期公告无需刷新即可生效。
 */
let lastGlobalSweepAt: Date | null = null
/**
 * 上一次本实例的通知发布扫描时间：用于判断本次扫描窗口内是否有通知到点。
 * 通知广播必须在每个服务集群本地发出：主站与香港各自运行调度器、使用独立的
 * Redis/Socket，但共享同一个数据库，只由更新数据库的实例广播会让另一个集群
 * 的大屏收不到事件。这里让每个实例按 publishAt 窗口各自广播一次。
 */
let lastNoticeSweepAt: Date | null = null

/** 扫描全局公告的发送与到期变化，命中时向全部看板广播一次 */
async function sweepGlobalAnnouncements(now: Date): Promise<void> {
  if (!lastGlobalSweepAt) {
    lastGlobalSweepAt = now
    return
  }
  const since = lastGlobalSweepAt
  lastGlobalSweepAt = now
  const rows = await db
    .select({ id: globalAnnouncements.id })
    .from(globalAnnouncements)
    .where(
      or(
        and(gt(globalAnnouncements.publishAt, since), lte(globalAnnouncements.publishAt, now)),
        and(isNotNull(globalAnnouncements.expireAt), gt(globalAnnouncements.expireAt, since), lte(globalAnnouncements.expireAt, now)),
      ),
    )
    .limit(1)
  if (rows.length > 0) {
    invalidate('class:')
    broadcastAllChange({ scope: 'notice', action: 'update' })
    logger.info('全局公告发送或过期，已通知全部看板刷新')
  }
}

/**
 * 扫描已到期（publishAt <= 现在）且仍为 scheduled 的通知，
 * 切换为 sent 并向对应班级广播变更。返回本次成功发送的条数。
 */
export async function sweepScheduledNotices(): Promise<number> {
  const now = new Date()
  try {
    await sweepGlobalAnnouncements(now)
  } catch (error) {
    logger.warn({ err: error }, '全局公告定时扫描失败')
  }
  const due = await db
    .select({ id: notices.id, classId: notices.classId })
    .from(notices)
    .where(and(eq(notices.status, 'scheduled'), lte(notices.publishAt, now)))
    .limit(SWEEP_LIMIT)

  let sent = 0
  const changedClassIds = new Set<string>()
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
      changedClassIds.add(row.classId)
      sent += 1
    }
  }
  await sweepNoticeBroadcasts(now, changedClassIds)
  if (sent > 0) logger.info('定时通知已发布 ' + sent + ' 条')
  return sent
}

/**
 * 每个调度器实例都在本地广播本扫描窗口内到点的通知。
 * 即使数据库条件更新被另一个集群抢先，本集群仍会收到发布事件并刷新大屏。
 */
async function sweepNoticeBroadcasts(now: Date, changedClassIds: Set<string>): Promise<void> {
  const since = lastNoticeSweepAt
  let rows: Array<{ classId: string }> = []
  if (since && since < now) {
    try {
      rows = await db
        .select({ classId: notices.classId })
        .from(notices)
        .where(and(gt(notices.publishAt, since), lte(notices.publishAt, now)))
        .limit(SWEEP_LIMIT)
      lastNoticeSweepAt = now
    } catch (error) {
      logger.warn({ err: error }, '通知到点窗口扫描失败')
    }
  } else {
    lastNoticeSweepAt = now
  }
  const classIds = new Set<string>(changedClassIds)
  for (const row of rows) classIds.add(row.classId)
  if (classIds.size === 0) return
  const ids = [...classIds]
  for (const classId of ids) {
    invalidateClass(classId)
    broadcastChange({ classId, scope: 'notice', action: 'create' })
  }
  logger.info('定时通知到点广播，涉及 ' + ids.length + ' 个班级')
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
