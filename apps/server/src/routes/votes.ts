import { Router } from 'express'
import { and, count, eq } from 'drizzle-orm'
import type { FeatureIdeaItem } from '@starflame/shared'
import { db } from '../db/index.js'
import { classMembers, classes, featureIdeas, featureVotes } from '../db/schema.js'
import { badRequest, forbidden, notFound, ok } from '../lib/http.js'
import { newId } from '../lib/ids.js'
import { writeAudit } from '../lib/audit.js'
import { clientIp, readLimiter, writeLimiter } from '../middleware/rateLimit.js'
import { requireUserOrDevice } from '../middleware/auth.js'

/**
 * 功能投票墙（网页端 / 一体机侧）
 *
 * 挂在 /api/votes 而不是 /board：投票是跨班级的全局互动数据，
 * 既不该被网页端离线缓存接管（board 前缀的写会进待同步队列），
 * 也不需要跟着班级快照一起落地。
 */
const router = Router()

router.use(requireUserOrDevice)

/**
 * 解析当前班级。设备直接取绑定班级；登录用户可用 query/body 的 classId，
 * 并按成员身份校验（超管可看全部）。
 */
async function resolveClassId(req: any, required: boolean): Promise<string | null> {
  if (req.device) return req.device.classId as string
  const raw = String(req.query.classId ?? req.body?.classId ?? '').trim()
  if (!raw) {
    if (required) throw badRequest('缺少 classId')
    return null
  }
  const rows = await db.select().from(classes).where(eq(classes.id, raw)).limit(1)
  const row = rows[0]
  if (!row) throw notFound('班级不存在')
  const user = req.user
  if (user.role !== 'owner' && row.ownerId !== user.id) {
    const member = await db
      .select({ userId: classMembers.userId })
      .from(classMembers)
      .where(and(eq(classMembers.classId, row.id), eq(classMembers.userId, user.id)))
      .limit(1)
    if (member.length === 0) throw forbidden('无权访问该班级')
  }
  return row.id
}

/** 投票墙列表：按票数降序，票数相同按后台排序值、再按创建时间 */
router.get('/feature-ideas', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req, false)
    const rows = await db
      .select({
        id: featureIdeas.id,
        title: featureIdeas.title,
        description: featureIdeas.description,
        type: featureIdeas.type,
        status: featureIdeas.status,
        targetVersion: featureIdeas.targetVersion,
        visible: featureIdeas.visible,
        sortIndex: featureIdeas.sortIndex,
        createdAt: featureIdeas.createdAt,
        updatedAt: featureIdeas.updatedAt,
      })
      .from(featureIdeas)
      // 排序在内存里做：MySQL 对「子查询别名 + 复合排序」的解析不稳定，
      // 而条目量级很小（几十条），没必要为了排序在 SQL 里赌兼容性。
      .where(eq(featureIdeas.visible, true))

    // 票数用聚合查询单独取：相关子查询里的 `id` 会解析成内层 feature_votes.id（两张表都有 id 列），
    // 结果恒为 0，所以不要写成 select count(*) ... where idea_id = id 的形式。
    const countRows = await db
      .select({ ideaId: featureVotes.ideaId, n: count() })
      .from(featureVotes)
      .groupBy(featureVotes.ideaId)
    const voteCounts = new Map<string, number>()
    for (const row of countRows) voteCounts.set(row.ideaId, Number(row.n ?? 0))

    const votedIds = new Set<string>()
    if (classId) {
      const mine = await db
        .select({ ideaId: featureVotes.ideaId })
        .from(featureVotes)
        .where(eq(featureVotes.classId, classId))
      for (const row of mine) votedIds.add(row.ideaId)
    }

    const items: FeatureIdeaItem[] = rows.map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description ?? null,
      type: row.type,
      status: row.status,
      targetVersion: row.targetVersion ?? null,
      visible: row.visible,
      votes: voteCounts.get(row.id) ?? 0,
      voted: votedIds.has(row.id),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }))
    items.sort(
      (a, b) =>
        b.votes - a.votes ||
        (rows.find((r) => r.id === a.id)?.sortIndex ?? 0) - (rows.find((r) => r.id === b.id)?.sortIndex ?? 0) ||
        a.createdAt.localeCompare(b.createdAt),
    )
    ok(res, { items })
  } catch (error) {
    next(error)
  }
})

/** 投票：同班重复投同一项走幂等返回，不报错也不加票 */
router.post('/feature-ideas/:id/vote', writeLimiter, async (req, res, next) => {
  try {
    const ideaId = String(req.params.id ?? '')
    const classId = await resolveClassId(req, true)
    const ideaRows = await db.select().from(featureIdeas).where(eq(featureIdeas.id, ideaId)).limit(1)
    const idea = ideaRows[0]
    if (!idea) throw notFound('功能条目不存在')
    if (!idea.visible) throw badRequest('该条目已下架')

    const existing = await db
      .select({ id: featureVotes.id })
      .from(featureVotes)
      .where(and(eq(featureVotes.ideaId, ideaId), eq(featureVotes.classId, classId!)))
      .limit(1)

    if (existing.length === 0) {
      await db.insert(featureVotes).values({
        id: newId(),
        ideaId,
        classId: classId!,
        voterDeviceId: req.device?.id ?? null,
        voterUserId: req.user?.id ?? null,
      })
      await writeAudit({
        actorType: req.device ? 'device' : 'user',
        actorId: req.device?.id ?? req.user?.id ?? null,
        classId,
        action: 'feature_idea.vote',
        target: ideaId,
        ip: clientIp(req),
      })
    }

    const [countRow] = await db.select({ value: count() }).from(featureVotes).where(eq(featureVotes.ideaId, ideaId))
    ok(res, { id: ideaId, voted: true, votes: Number(countRow?.value ?? 0) })
  } catch (error) {
    next(error)
  }
})

/** 取消投票（同一班级可撤销，撤销后可再投） */
router.delete('/feature-ideas/:id/vote', writeLimiter, async (req, res, next) => {
  try {
    const ideaId = String(req.params.id ?? '')
    const classId = await resolveClassId(req, true)
    await db.delete(featureVotes).where(and(eq(featureVotes.ideaId, ideaId), eq(featureVotes.classId, classId!)))
    const [countRow] = await db.select({ value: count() }).from(featureVotes).where(eq(featureVotes.ideaId, ideaId))
    ok(res, { id: ideaId, voted: false, votes: Number(countRow?.value ?? 0) })
  } catch (error) {
    next(error)
  }
})

export default router
