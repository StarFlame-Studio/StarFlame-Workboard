import { Router } from 'express'
import { desc, eq } from 'drizzle-orm'
import { feedbackCreateSchema } from '@starflame/shared'
import { db } from '../db/index.js'
import { classes, feedback } from '../db/schema.js'
import { ok } from '../lib/http.js'
import { newId } from '../lib/ids.js'
import { writeAudit } from '../lib/audit.js'
import { clientIp, readLimiter, writeLimiter } from '../middleware/rateLimit.js'
import { requireUserOrDevice } from '../middleware/auth.js'
import { validateBody } from '../middleware/validate.js'

/**
 * 帮助与反馈（网页端 / 一体机 → 服务端 → 后台回复）
 *
 * 单独挂在 /api/feedback 而不是 /api/board/feedback：board 前缀的写请求会被网页端的
 * 离线缓存钩子接管（排队本地待同步），而反馈本身就是报障通道，必须直连服务器，
 * 不能让它在离线时被塞进任务队列。
 */
const router = Router()

type FeedbackRow = typeof feedback.$inferSelect

function toFeedbackItem(row: FeedbackRow) {
  return {
    id: row.id,
    category: row.category,
    content: row.content,
    contact: row.contact ?? null,
    page: row.page ?? null,
    appVersion: row.appVersion ?? null,
    /** 日志正文只在后台详情里回传，列表只给「有没有」 */
    hasLogs: Boolean(row.logs),
    source: row.source,
    authorName: row.authorName ?? null,
    className: row.className ?? null,
    status: row.status,
    reply: row.reply ?? null,
    repliedAt: row.repliedAt ? row.repliedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** 我这台设备（或这个账号）提交过的反馈，含后台回复 */
router.get('/', readLimiter, requireUserOrDevice, async (req, res, next) => {
  try {
    const who = req.device ? eq(feedback.deviceId, req.device.id) : eq(feedback.userId, req.user!.id)
    const rows = await db.select().from(feedback).where(who).orderBy(desc(feedback.createdAt)).limit(50)
    ok(res, { items: rows.map(toFeedbackItem) })
  } catch (error) {
    next(error)
  }
})

/**
 * 提交反馈。故意不挂 requireWritable：只读授权的设备/账号遇到问题往往正是要报障的时候。
 */
router.post('/', writeLimiter, requireUserOrDevice, validateBody(feedbackCreateSchema), async (req, res, next) => {
  try {
    const input = req.validated as {
      category: 'bug' | 'feature' | 'help' | 'other'
      content: string
      contact?: string | null
      page?: string | null
      appVersion?: string | null
      logs?: string | null
    }
    const classId: string | null = req.device ? req.device.classId : null
    let className: string | null = null
    if (classId) {
      const rows = await db.select({ name: classes.name }).from(classes).where(eq(classes.id, classId)).limit(1)
      className = rows[0]?.name ?? null
    }
    const id = newId()
    await db.insert(feedback).values({
      id,
      classId,
      deviceId: req.device?.id ?? null,
      userId: req.user?.id ?? null,
      source: 'app',
      category: input.category,
      content: input.content,
      contact: input.contact?.trim() || null,
      page: input.page ?? null,
      appVersion: input.appVersion ?? null,
      logs: input.logs?.trim() || null,
      className,
      authorName: req.device?.name ?? req.user?.name ?? null,
      status: 'open',
    })
    await writeAudit({
      actorType: req.device ? 'device' : 'user',
      actorId: req.device?.id ?? req.user?.id ?? null,
      classId,
      action: 'feedback.create',
      target: id,
      detail: { category: input.category },
      ip: clientIp(req),
    })
    const rows = await db.select().from(feedback).where(eq(feedback.id, id)).limit(1)
    ok(res, toFeedbackItem(rows[0]!))
  } catch (error) {
    next(error)
  }
})

export default router
