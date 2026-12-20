import { Router, type Request } from 'express'
import { and, eq } from 'drizzle-orm'
import {
  whiteboardKeySchema,
  whiteboardSaveSchema,
  type WhiteboardDocPayload,
} from '@starflame/shared'
import { db } from '../db/index.js'
import { classMembers, classes, whiteboards } from '../db/schema.js'
import { badRequest, forbidden, notFound, ok, param } from '../lib/http.js'
import { newId } from '../lib/ids.js'
import { readLimiter, writeLimiter } from '../middleware/rateLimit.js'
import { requireUserOrDevice, requireWritable } from '../middleware/auth.js'
import { validateBody } from '../middleware/validate.js'
import { broadcastChange } from '../realtime/socket.js'

const router = Router()

function emptyDoc(): WhiteboardDocPayload {
  return { generation: 0, revision: 0, strokes: [], deleted: [], updatedAt: 0 }
}

/** 与 /api/board 相同的班级访问校验：设备取自身班级，用户按 query.classId 并校验成员关系 */
async function resolveClassId(req: Request): Promise<string> {
  if (req.device) return req.device.classId
  const raw = String(req.query.classId ?? (req.body as { classId?: string } | undefined)?.classId ?? '')
  if (!raw) throw badRequest('缺少 classId')
  const user = req.user
  if (!user) throw badRequest('缺少访问凭证')
  const rows = await db.select().from(classes).where(eq(classes.id, raw)).limit(1)
  const row = rows[0]
  if (!row) throw notFound('班级不存在')
  if (user.role !== 'owner' && row.ownerId !== user.id) {
    const member = await db
      .select({ userId: classMembers.userId })
      .from(classMembers)
      .where(and(eq(classMembers.classId, row.id), eq(classMembers.userId, user.id)))
      .limit(1)
    if (member.length === 0) throw forbidden('无权访问该班级')
  }
  return raw
}

function parseKey(req: Request): string {
  const parsed = whiteboardKeySchema.safeParse(param(req, 'key'))
  if (!parsed.success) throw badRequest('手写板标识不合法')
  return parsed.data
}

router.use(requireUserOrDevice)

router.get('/:key', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const cardKey = parseKey(req)
    const rows = await db
      .select()
      .from(whiteboards)
      .where(and(eq(whiteboards.classId, classId), eq(whiteboards.cardKey, cardKey)))
      .limit(1)
    const row = rows[0]
    if (!row) {
      ok(res, { doc: emptyDoc(), revision: 0, updatedAt: null })
      return
    }
    ok(res, { doc: row.doc, revision: row.revision, updatedAt: row.updatedAt })
  } catch (error) {
    next(error)
  }
})

router.put('/:key', writeLimiter, requireWritable, validateBody(whiteboardSaveSchema), async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const cardKey = parseKey(req)
    const input = req.validated as { baseRevision: number; doc: WhiteboardDocPayload }
    const actorId = req.user?.id ?? req.device?.id ?? null
    const now = new Date()

    const existingRows = await db
      .select()
      .from(whiteboards)
      .where(and(eq(whiteboards.classId, classId), eq(whiteboards.cardKey, cardKey)))
      .limit(1)
    const existing = existingRows[0]

    if (!existing) {
      // 云端还没有文档：首笔直接创建；并发创建撞唯一键时重新读取并返回冲突
      try {
        await db.insert(whiteboards).values({
          id: newId(),
          classId,
          cardKey,
          doc: input.doc,
          revision: 1,
          updatedBy: actorId,
          createdAt: now,
          updatedAt: now,
        })
        broadcastChange({ classId, scope: 'whiteboard', action: 'update', actor: actorId ?? '' })
        ok(res, { conflict: false, doc: input.doc, revision: 1, updatedAt: now })
        return
      } catch (error) {
        if ((error as { code?: string }).code !== 'ER_DUP_ENTRY') throw error
        const latestRows = await db
          .select()
          .from(whiteboards)
          .where(and(eq(whiteboards.classId, classId), eq(whiteboards.cardKey, cardKey)))
          .limit(1)
        const latest = latestRows[0]
        ok(res, {
          conflict: true,
          doc: latest?.doc ?? emptyDoc(),
          revision: latest?.revision ?? 0,
          updatedAt: latest?.updatedAt ?? null,
        })
        return
      }
    }

    if (input.baseRevision !== existing.revision) {
      ok(res, {
        conflict: true,
        doc: existing.doc,
        revision: existing.revision,
        updatedAt: existing.updatedAt,
      })
      return
    }

    // 条件更新：即使两个请求同时读到相同 revision，也只有一个能成功
    const result = await db
      .update(whiteboards)
      .set({
        doc: input.doc,
        revision: existing.revision + 1,
        updatedBy: actorId,
        updatedAt: now,
      })
      .where(
        and(
          eq(whiteboards.classId, classId),
          eq(whiteboards.cardKey, cardKey),
          eq(whiteboards.revision, existing.revision),
        ),
      )
    const affected = result[0]?.affectedRows ?? 0
    if (affected === 0) {
      const latestRows = await db
        .select()
        .from(whiteboards)
        .where(and(eq(whiteboards.classId, classId), eq(whiteboards.cardKey, cardKey)))
        .limit(1)
      const latest = latestRows[0]
      ok(res, {
        conflict: true,
        doc: latest?.doc ?? emptyDoc(),
        revision: latest?.revision ?? 0,
        updatedAt: latest?.updatedAt ?? null,
      })
      return
    }

    broadcastChange({ classId, scope: 'whiteboard', action: 'update', actor: actorId ?? '' })
    ok(res, {
      conflict: false,
      doc: input.doc,
      revision: existing.revision + 1,
      updatedAt: now,
    })
  } catch (error) {
    next(error)
  }
})

export default router
