import { Router } from 'express'
import { and, asc, count, desc, eq, gte, inArray, lte, or, isNull, sql } from 'drizzle-orm'
import qiniu from 'qiniu'
import {
  attendanceSaveSchema,
  boardSettingsSchema,
  DEFAULT_BOARD_SETTINGS,
  DEFAULT_SCHEDULE_SETTINGS,
  examCreateSchema,
  examUpdateSchema,
  homeworkBatchSchema,
  homeworkUpsertSchema,
  noticeCreateSchema,
  noticeDisplayRuleError,
  noticeReplyCreateSchema,
  noticeUpdateSchema,
  studentCreateSchema,
  studentImportSchema,
  studentUpdateSchema,
  boardTransferImportSchema,
  uploadTokenSchema,
  HEADER_DEVICE_TOKEN,
  APP_VERSION,
  SCHEDULE_SETTING_KEYS,
} from '@starflame/shared'
import { db } from '../db/index.js'
import { env } from '../env.js'
import {
  attendanceRecords,
  classAccessCodes,
  classMembers,
  classes,
  customCards,
  devices,
  examSubjects,
  exams,
  globalAnnouncementDismissals,
  globalAnnouncements,
  homework,
  noticeReads,
  noticeReplies,
  notices,
  studentLists,
  students,
  subjects,
  teachers,
} from '../db/schema.js'
import { badRequest, conflict, forbidden, notFound, ok, param } from '../lib/http.js'
import { newAccessCode, newId } from '../lib/ids.js'
import { writeAudit } from '../lib/audit.js'
import {
  TRANSFER_VERSION,
  exportClassData,
  importClassData,
  isTransferPayload,
  pickDeviceSettings,
} from '../services/boardTransfer.js'
import { broadcastChange } from '../realtime/socket.js'
import {
  getClassSchedule,
  pickScheduleSettings,
  saveClassSchedule,
  withoutScheduleSettings,
} from '../services/boardSettings.js'
import { clientIp, readLimiter, writeLimiter } from '../middleware/rateLimit.js'
import { cached, coalesce, invalidateClass, invalidateDeviceSettings } from '../services/cache.js'
import { requireUserOrDevice, requireWritable } from '../middleware/auth.js'
import { validateBody } from '../middleware/validate.js'
import { matchesGlobalAnnouncementAudience } from '../services/globalAnnouncementAudience.js'

const router = Router()

function todayString(): string {
  const now = new Date()
  const offset = now.getTimezoneOffset() * 60000
  return new Date(now.getTime() - offset).toISOString().slice(0, 10)
}

async function resolveClassId(req: any): Promise<string> {
  if (req.device) {
    req.classIdResolved = req.device.classId as string
    return req.classIdResolved
  }
  const raw = (req.query.classId ?? req.body?.classId ?? '') as string
  if (!raw) throw badRequest('缺少 classId')
  const user = req.user
  // 用户访问校验结果短缓存：重复轮询不再每次都查 classes + classMembers
  const allowed = await cached('user:' + user.id + ':class:' + raw, 3000, async () => {
    const rows = await db.select().from(classes).where(eq(classes.id, raw)).limit(1)
    const row = rows[0]
    if (!row) throw notFound('班级不存在')
    // 超级管理员可访问全部班级；管理员与教师只能访问自己创建/加入的班级
    // （后台「加入班级」后即获得该班全部设置权限，所以这里认成员身份）
    if (user.role !== 'owner' && row.ownerId !== user.id) {
      const member = await db
        .select({ userId: classMembers.userId })
        .from(classMembers)
        .where(and(eq(classMembers.classId, row.id), eq(classMembers.userId, user.id)))
        .limit(1)
      if (member.length === 0) throw forbidden('无权访问该班级')
    }
    return true
  })
  void allowed
  req.classIdResolved = raw
  return raw
}

router.use(requireUserOrDevice)

// 任意写操作成功返回后，统一清本班静态数据缓存并广播到其它实例（读多写少，粒度粗但安全）
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') {
    next()
    return
  }
  res.on('finish', () => {
    if (res.statusCode < 200 || res.statusCode >= 300) return
    const classId = ((req as any).classIdResolved ?? req.device?.classId ?? req.body?.classId ?? req.query.classId) as string | undefined
    if (classId) invalidateClass(classId)
    if (req.device) invalidateDeviceSettings(req.device.id)
  })
  next()
})

router.get('/bootstrap', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : todayString()

    const ttl = env.cacheTtlMs
    const includeDisabledSubjects = req.query.includeDisabled === '1'

    // 同一班级同一时刻的看板数据在进程内合并：并发未命中只发一轮 DB 查询。
    // 静态与动态部分都走短 TTL 缓存，任何写操作成功后由 invalidateClass 清掉该班全部缓存；
    // 定时通知/公告到点或过期由调度器与后台写入主动失效，保证大屏仍能及时看到变化。
    const boardDataPromise = cached(
      'class:' + classId + ':board:' + date + ':' + (includeDisabledSubjects ? '1' : '0'),
      ttl,
      () => coalesce(
      'board:' + classId + ':' + date + ':' + (includeDisabledSubjects ? '1' : '0'),
      async () => {
        const classRowPromise = cached('class:' + classId + ':row', ttl, async () => {
          const classRows = await db.select().from(classes).where(eq(classes.id, classId)).limit(1)
          return classRows[0] ?? null
        })
        const subjectRowsPromise = cached('class:' + classId + ':subjects:' + (includeDisabledSubjects ? 'all' : 'on'), ttl, () =>
          db
            .select()
            .from(subjects)
            .where(
              includeDisabledSubjects
                ? eq(subjects.classId, classId)
                : and(eq(subjects.classId, classId), eq(subjects.enabled, true)),
            )
            .orderBy(asc(subjects.sortIndex)),
        )
        const studentRowsPromise = cached('class:' + classId + ':students', ttl, () =>
          db
            .select()
            .from(students)
            .where(and(eq(students.classId, classId), eq(students.status, 'active'), isNull(students.listId)))
            .orderBy(asc(students.sortIndex), asc(students.createdAt)),
        )
        const customRowsPromise = cached('class:' + classId + ':custom', ttl, () =>
          db
            .select()
            .from(customCards)
            .where(eq(customCards.classId, classId))
            .orderBy(asc(customCards.sortIndex), asc(customCards.createdAt)),
        )
        const homeworkRowsPromise = db
          .select()
          .from(homework)
          .where(and(eq(homework.classId, classId), eq(homework.dueDate, date)))
          .orderBy(asc(homework.createdAt))
        const examRowsPromise = db
          .select()
          .from(exams)
          .where(and(eq(exams.classId, classId), eq(exams.status, 'planned'), eq(exams.showOnBoard, true)))
          .orderBy(asc(exams.createdAt))
          .limit(20)
        const noticeRowsPromise = db
          .select()
          .from(notices)
          .where(
            and(
              eq(notices.classId, classId),
              lte(notices.publishAt, new Date()),
              or(isNull(notices.expireAt), gte(notices.expireAt, new Date())),
            ),
          )
          .orderBy(desc(notices.pinned), desc(notices.publishAt))
          .limit(20)
        const attendancePromise = db
          .select({ value: count() })
          .from(attendanceRecords)
          .where(and(eq(attendanceRecords.classId, classId), eq(attendanceRecords.date, date)))
        const globalAnnouncementRowsPromise = db
          .select()
          .from(globalAnnouncements)
          .where(
            and(
              lte(globalAnnouncements.publishAt, new Date()),
              or(isNull(globalAnnouncements.expireAt), gte(globalAnnouncements.expireAt, new Date())),
            ),
          )
          .orderBy(desc(globalAnnouncements.publishAt))

        const [
          classRow,
          subjectRows,
          studentRows,
          customRows,
          homeworkRows,
          examRows,
          noticeRows,
          attendanceCountRows,
          globalAnnouncementRows,
        ] =
          await Promise.all([
            classRowPromise,
            subjectRowsPromise,
            studentRowsPromise,
            customRowsPromise,
            homeworkRowsPromise,
            examRowsPromise,
            noticeRowsPromise,
            attendancePromise,
            globalAnnouncementRowsPromise,
          ])
        if (!classRow) throw notFound('班级不存在')
        const [attendanceCount] = attendanceCountRows

        const examIds = examRows.map((item) => item.id)
        const noticeIds = noticeRows.map((item) => item.id)
        const [examSubjectRows, noticeReadRows, noticeReplyRows] = await Promise.all([
          examIds.length
            ? db.select().from(examSubjects).where(inArray(examSubjects.examId, examIds)).orderBy(asc(examSubjects.startAt))
            : Promise.resolve([] as (typeof examSubjects.$inferSelect)[]),
          noticeIds.length
            ? db.select().from(noticeReads).where(inArray(noticeReads.noticeId, noticeIds))
            : Promise.resolve([] as (typeof noticeReads.$inferSelect)[]),
          noticeIds.length
            ? db
                .select()
                .from(noticeReplies)
                .where(inArray(noticeReplies.noticeId, noticeIds))
                .orderBy(asc(noticeReplies.createdAt))
            : Promise.resolve([] as (typeof noticeReplies.$inferSelect)[]),
        ])
        return {
          classRow,
          subjectRows,
          studentRows,
          customRows,
          homeworkRows,
          examRows,
          noticeRows,
          globalAnnouncementRows,
          attendanceCount,
          examSubjectRows,
          noticeReadRows,
          noticeReplyRows,
        }
      },
      ),
    )
    const deviceSettingsPromise: Promise<Record<string, unknown>> = req.device
      ? cached('device:settings:' + req.device.id, ttl, async () => {
          const deviceRows = await db
            .select({ settings: devices.settings })
            .from(devices)
            .where(eq(devices.id, req.device!.id))
            .limit(1)
          return withoutScheduleSettings(deviceRows[0]?.settings as Record<string, unknown> | null)
        })
      : Promise.resolve({})
    // 全局公告的关闭记录按「设备 / 登录用户」分别保存，不放进班级共享缓存
    const announcementActor = req.device ? 'device:' + req.device.id : req.user ? 'user:' + req.user.id : null
    const dismissedGlobalPromise: Promise<Set<string>> = announcementActor
      ? db
          .select({ announcementId: globalAnnouncementDismissals.announcementId })
          .from(globalAnnouncementDismissals)
          .where(eq(globalAnnouncementDismissals.actorKey, announcementActor))
          .then((rows) => new Set(rows.map((row) => row.announcementId)))
      : Promise.resolve(new Set<string>())
    const [boardData, deviceSettings, dismissedGlobalIds] = await Promise.all([
      boardDataPromise,
      deviceSettingsPromise,
      dismissedGlobalPromise,
    ])
    const {
      classRow,
      subjectRows,
      studentRows,
      customRows,
      homeworkRows,
      examRows,
      noticeRows,
      globalAnnouncementRows,
      attendanceCount,
      examSubjectRows,
      noticeReadRows,
      noticeReplyRows,
    } = boardData
    const noticeReadCount = new Map<string, number>()
    const noticeMyRead = new Map<string, Date>()
    for (const row of noticeReadRows) {
      noticeReadCount.set(row.noticeId, (noticeReadCount.get(row.noticeId) ?? 0) + 1)
      if (req.device && row.deviceId === req.device.id) noticeMyRead.set(row.noticeId, row.readAt)
    }

    const noticeReplyCount = new Map<string, number>()
    const noticeMyReplies = new Map<string, { id: string; noticeId: string; deviceId: string | null; authorName: string | null; content: string; createdAt: string }[]>()
    for (const row of noticeReplyRows) {
      noticeReplyCount.set(row.noticeId, (noticeReplyCount.get(row.noticeId) ?? 0) + 1)
      if (req.device && row.deviceId === req.device.id) {
        const list = noticeMyReplies.get(row.noticeId) ?? []
        list.push({
          id: row.id,
          noticeId: row.noticeId,
          deviceId: row.deviceId,
          authorName: row.authorName,
          content: row.content,
          createdAt: row.createdAt.toISOString(),
        })
        noticeMyReplies.set(row.noticeId, list)
      }
    }

    // 基础设置按设备同步（仅一体机写入）；作息安排按班级同步，直接复用已查到的班级行，省一次查询。
    const classSchedule = {
      ...DEFAULT_SCHEDULE_SETTINGS,
      ...pickScheduleSettings((classRow.settings as Record<string, unknown> | null) ?? null),
    }
    const settings = { ...DEFAULT_BOARD_SETTINGS, ...classSchedule, ...deviceSettings }

    ok(res, {
      class: { id: classRow.id, name: classRow.name, grade: classRow.grade, school: classRow.school },
      settings,
      date,
      subjects: subjectRows.map((s) => ({
        id: s.id,
        code: s.code,
        name: s.name,
        color: s.color,
        icon: s.icon,
        sortIndex: s.sortIndex,
        enabled: s.enabled,
      })),
      homework: homeworkRows.map((h) => ({
        id: h.id,
        subjectId: h.subjectId,
        content: h.content ?? '',
        dueDate: h.dueDate,
        status: h.status,
        version: h.version,
        updatedAt: h.updatedAt,
      })),
      exams: examRows.map((e) => ({
        id: e.id,
        title: e.title,
        note: e.note,
        status: e.status,
        showOnBoard: e.showOnBoard,
        subjects: examSubjectRows
          .filter((es) => es.examId === e.id)
          .map((es) => ({
            id: es.id,
            subjectId: es.subjectId,
            name: es.name,
            startAt: es.startAt,
            endAt: es.endAt,
            room: es.room,
            note: es.note,
          })),
      })),
      notices: noticeRows.map((n) => ({
        id: n.id,
        title: n.title,
        content: n.content ?? '',
        level: n.level,
        pinned: n.pinned,
        publishAt: n.publishAt,
        expireAt: n.expireAt,
        popup: n.popup,
        fullscreen: n.fullscreen,
        speak: n.speak,
        readAt: noticeMyRead.get(n.id)?.toISOString() ?? null,
        readCount: noticeReadCount.get(n.id) ?? 0,
        replyCount: noticeReplyCount.get(n.id) ?? 0,
        myReplies: noticeMyReplies.get(n.id) ?? [],
      })),
      globalAnnouncements: globalAnnouncementRows
        .filter(
          (a) =>
            matchesGlobalAnnouncementAudience(a.audience, classRow) &&
            !dismissedGlobalIds.has(a.id),
        )
        .map((a) => ({
          id: a.id,
          title: a.title,
          content: a.content,
          type: a.type,
          publishAt: a.publishAt.toISOString(),
          expireAt: a.expireAt ? a.expireAt.toISOString() : null,
        })),
      students: studentRows.map((s) => ({
        id: s.id,
        name: s.name,
        studentNo: s.studentNo,
        status: s.status,
        sortIndex: s.sortIndex,
      })),
      customCards: customRows.map((c) => ({
        id: c.id,
        title: c.title,
        content: c.content ?? '',
        sortIndex: c.sortIndex,
      })),
      stats: {
        studentCount: studentRows.length,
        homeworkCount: homeworkRows.length,
        hasAttendanceToday: (attendanceCount?.value ?? 0) > 0,
      },
    })
  } catch (error) {
    next(error)
  }
})

router.get('/homework', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const date = typeof req.query.date === 'string' ? req.query.date : todayString()
    const rows = await cached('class:' + classId + ':homework:' + date, env.cacheTtlMs, () =>
      db
        .select()
        .from(homework)
        .where(and(eq(homework.classId, classId), eq(homework.dueDate, date))),
    )
    ok(res, {
      date,
      items: rows.map((h) => ({
        id: h.id,
        subjectId: h.subjectId,
        content: h.content ?? '',
        dueDate: h.dueDate,
        status: h.status,
        version: h.version,
        updatedAt: h.updatedAt,
      })),
    })
  } catch (error) {
    next(error)
  }
})

/**
 * 最近有作业的日期列表（只到今天，按日期倒序）。
 * 看板用它做「第一节课前 / 当天不上课时显示最近有作业的一天」的自动切换。
 */
router.get('/homework-dates', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const today = todayString()
    const dates = await cached('class:' + classId + ':homework-dates:' + today, env.cacheTtlMs, async () => {
      const rows = await db
        .select({ dueDate: homework.dueDate })
        .from(homework)
        .where(and(eq(homework.classId, classId), lte(homework.dueDate, today)))
        .groupBy(homework.dueDate)
        .orderBy(desc(homework.dueDate))
        .limit(120)
      return rows.map((row) => row.dueDate).filter((value): value is string => Boolean(value))
    })
    ok(res, { today, dates })
  } catch (error) {
    next(error)
  }
})

async function upsertHomework(classId: string, subjectId: string, date: string, content: string, expectedVersion: number | undefined, actorId: string, force = false) {
  const subjectRows = await db
    .select({ id: subjects.id })
    .from(subjects)
    .where(and(eq(subjects.id, subjectId), eq(subjects.classId, classId)))
    .limit(1)
  if (subjectRows.length === 0) throw badRequest('科目不存在或不属于该班级')

  const existingRows = await db
    .select()
    .from(homework)
    .where(and(eq(homework.classId, classId), eq(homework.subjectId, subjectId), eq(homework.dueDate, date)))
    .limit(1)
  const existing = existingRows[0]

  if (!existing) {
    const recordId = newId()
    await db.insert(homework).values({
      id: recordId,
      classId,
      subjectId,
      content,
      dueDate: date,
      status: 'published',
      version: 1,
      updatedBy: actorId,
    })
    return { id: recordId, subjectId, content, dueDate: date, version: 1, updatedAt: new Date() }
  }

  if (!force && typeof expectedVersion === 'number' && expectedVersion !== existing.version) {
    throw conflict('作业已被其他设备修改，请刷新后重试')
  }
  const nextVersion = existing.version + 1
  await db
    .update(homework)
    .set({ content, version: nextVersion, updatedBy: actorId, updatedAt: new Date() })
    .where(eq(homework.id, existing.id))
  return { id: existing.id, subjectId, content, dueDate: date, version: nextVersion, updatedAt: new Date() }
}

router.put('/homework', writeLimiter, requireWritable, validateBody(homeworkUpsertSchema), async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const input = req.validated as { subjectId: string; date: string; content: string; version?: number; force?: boolean }
    const actorId = req.user?.id ?? req.device?.id ?? ''
    const result = await upsertHomework(classId, input.subjectId, input.date, input.content, input.version, actorId, input.force === true)
    await writeAudit({
      actorType: req.device ? 'device' : 'user',
      actorId,
      classId,
      // 离线回放强制覆盖会记成独立动作，便于事后追查被覆盖的云端内容
      action: input.force === true ? 'board.offlineFlush' : 'homework.update',
      target: result.id,
      detail: { subjectId: input.subjectId, date: input.date },
      ip: clientIp(req),
    })
    broadcastChange({ classId, scope: 'homework', action: 'update', actor: actorId })
    ok(res, result)
  } catch (error) {
    next(error)
  }
})

router.put('/homework/batch', writeLimiter, requireWritable, validateBody(homeworkBatchSchema), async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const input = req.validated as { date: string; items: Array<{ subjectId: string; content: string }> }
    const actorId = req.user?.id ?? req.device?.id ?? ''
    let saved = 0
    for (const item of input.items) {
      await upsertHomework(classId, item.subjectId, input.date, item.content, undefined, actorId)
      saved += 1
    }
    await writeAudit({
      actorType: req.device ? 'device' : 'user',
      actorId,
      classId,
      action: 'homework.batch',
      detail: { date: input.date, count: saved },
      ip: clientIp(req),
    })
    broadcastChange({ classId, scope: 'homework', action: 'update', actor: actorId })
    ok(res, { date: input.date, saved })
  } catch (error) {
    next(error)
  }
})

router.get('/students', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const includeLeft = req.query.includeLeft === '1'
    const listId = typeof req.query.listId === 'string' ? req.query.listId : ''
    const listFilter = listId ? eq(students.listId, listId) : isNull(students.listId)
    const where = includeLeft
      ? and(eq(students.classId, classId), listFilter)
      : and(eq(students.classId, classId), eq(students.status, 'active'), listFilter)
    const rows = await db.select().from(students).where(where).orderBy(asc(students.sortIndex), asc(students.createdAt))
    ok(res, {
      items: rows.map((s) => ({
        id: s.id,
        name: s.name,
        studentNo: s.studentNo,
        status: s.status,
        sortIndex: s.sortIndex,
      })),
    })
  } catch (error) {
    next(error)
  }
})

router.post('/students', writeLimiter, requireWritable, validateBody(studentCreateSchema), async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const input = req.validated as { name: string; studentNo?: string | null }
    const listIdRaw = typeof req.body?.listId === 'string' ? req.body.listId : ''
    const listId = listIdRaw || null
    const [maxRow] = await db
      .select({ value: count() })
      .from(students)
      .where(eq(students.classId, classId))
    const id = newId()
    await db.insert(students).values({
      id,
      classId,
      listId,
      name: input.name,
      studentNo: input.studentNo ?? null,
      status: 'active',
      sortIndex: maxRow?.value ?? 0,
    })
    ok(res, { id, name: input.name, studentNo: input.studentNo ?? null, status: 'active', sortIndex: maxRow?.value ?? 0 })
  } catch (error) {
    next(error)
  }
})

router.patch('/students/:id', writeLimiter, requireWritable, validateBody(studentUpdateSchema), async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const studentId = param(req, 'id')
    const input = req.validated as Record<string, unknown>
    const rows = await db
      .select()
      .from(students)
      .where(and(eq(students.id, studentId), eq(students.classId, classId)))
      .limit(1)
    if (!rows[0]) throw notFound('学生不存在')
    const patch: Record<string, unknown> = {}
    if (input.name !== undefined) patch.name = input.name
    if (input.studentNo !== undefined) patch.studentNo = input.studentNo
    if (input.status !== undefined) patch.status = input.status
    if (input.sortIndex !== undefined) patch.sortIndex = input.sortIndex
    if (Object.keys(patch).length === 0) throw badRequest('没有需要更新的字段')
    await db.update(students).set(patch).where(eq(students.id, studentId))
    ok(res, { id: studentId, updated: true })
  } catch (error) {
    next(error)
  }
})

router.delete('/students/:id', writeLimiter, requireWritable, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const studentId = param(req, 'id')
    const rows = await db
      .select()
      .from(students)
      .where(and(eq(students.id, studentId), eq(students.classId, classId)))
      .limit(1)
    if (!rows[0]) throw notFound('学生不存在')
    await db.update(students).set({ status: 'left' }).where(eq(students.id, studentId))
    await db.delete(attendanceRecords).where(and(eq(attendanceRecords.classId, classId), eq(attendanceRecords.studentId, studentId)))
    ok(res, { id: studentId, removed: true })
  } catch (error) {
    next(error)
  }
})

router.post('/students/import', writeLimiter, requireWritable, validateBody(studentImportSchema), async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const input = req.validated as { text: string }
    const names = input.text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 200)
    if (names.length === 0) throw badRequest('没有可导入的姓名')

    const [maxRow] = await db.select({ value: count() }).from(students).where(eq(students.classId, classId))
    let sortStart = maxRow?.value ?? 0
    const values = names.map((name) => {
      const record = { id: newId(), classId, name, status: 'active' as const, sortIndex: sortStart }
      sortStart += 1
      return record
    })
    await db.insert(students).values(values)
    await writeAudit({
      actorType: req.device ? 'device' : 'user',
      actorId: req.user?.id ?? req.device?.id ?? '',
      classId,
      action: 'student.import',
      detail: { count: values.length },
      ip: clientIp(req),
    })
    ok(res, { imported: values.length })
  } catch (error) {
    next(error)
  }
})

router.post('/subjects', writeLimiter, requireWritable, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const name = String(req.body?.name ?? '').trim()
    if (!name) throw badRequest('科目名称不能为空')
    if (name.length > 32) throw badRequest('科目名称过长')
    const [maxRow] = await db.select({ value: count() }).from(subjects).where(eq(subjects.classId, classId))
    const id = newId()
    const code = 'custom-' + id.slice(-8)
    await db.insert(subjects).values({
      id,
      classId,
      code,
      name,
      color: '#8A93A6',
      icon: 'mdi-book-outline',
      sortIndex: maxRow?.value ?? 0,
      enabled: true,
    })
    ok(res, { id, name, code, enabled: true, sortIndex: maxRow?.value ?? 0, color: '#8A93A6', icon: 'mdi-book-outline' })
  } catch (error) {
    next(error)
  }
})

router.delete('/subjects/:id', writeLimiter, requireWritable, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const subjectId = param(req, 'id')
    const rows = await db
      .select()
      .from(subjects)
      .where(and(eq(subjects.id, subjectId), eq(subjects.classId, classId)))
      .limit(1)
    if (!rows[0]) throw notFound('科目不存在')
    await db.delete(subjects).where(eq(subjects.id, subjectId))
    ok(res, { id: subjectId, deleted: true })
  } catch (error) {
    next(error)
  }
})

router.get('/teachers', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const rows = await db
      .select()
      .from(teachers)
      .where(eq(teachers.classId, classId))
      .orderBy(asc(teachers.sortIndex), asc(teachers.createdAt))
    ok(res, {
      items: rows.map((t) => ({
        id: t.id,
        name: t.name,
        subject: t.subject,
        isHeadTeacher: t.isHeadTeacher,
      })),
    })
  } catch (error) {
    next(error)
  }
})

router.post('/teachers', writeLimiter, requireWritable, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const name = String(req.body?.name ?? '').trim()
    if (!name) throw badRequest('教师姓名不能为空')
    const [maxRow] = await db.select({ value: count() }).from(teachers).where(eq(teachers.classId, classId))
    const id = newId()
    await db.insert(teachers).values({
      id,
      classId,
      name: name.slice(0, 32),
      subject: typeof req.body?.subject === 'string' ? req.body.subject.slice(0, 32) : null,
      isHeadTeacher: Boolean(req.body?.isHeadTeacher),
      sortIndex: maxRow?.value ?? 0,
    })
    ok(res, { id, name, subject: req.body?.subject ?? null, isHeadTeacher: Boolean(req.body?.isHeadTeacher) })
  } catch (error) {
    next(error)
  }
})

router.delete('/teachers/:id', writeLimiter, requireWritable, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const teacherId = param(req, 'id')
    const rows = await db
      .select()
      .from(teachers)
      .where(and(eq(teachers.id, teacherId), eq(teachers.classId, classId)))
      .limit(1)
    if (!rows[0]) throw notFound('教师不存在')
    await db.delete(teachers).where(eq(teachers.id, teacherId))
    ok(res, { id: teacherId, deleted: true })
  } catch (error) {
    next(error)
  }
})

router.patch('/subjects/:id', writeLimiter, requireWritable, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const subjectId = param(req, 'id')
    const rows = await db
      .select()
      .from(subjects)
      .where(and(eq(subjects.id, subjectId), eq(subjects.classId, classId)))
      .limit(1)
    if (!rows[0]) throw notFound('科目不存在')

    const patch: Record<string, unknown> = {}
    if (typeof req.body?.name === 'string') {
      const name = req.body.name.trim()
      if (!name) throw badRequest('科目名称不能为空')
      patch.name = name.slice(0, 32)
    }
    if (typeof req.body?.enabled === 'boolean') patch.enabled = req.body.enabled
    if (typeof req.body?.color === 'string') patch.color = req.body.color.slice(0, 16)
    if (typeof req.body?.sortIndex === 'number') patch.sortIndex = Math.trunc(req.body.sortIndex)
    if (Object.keys(patch).length === 0) throw badRequest('没有需要更新的字段')

    await db.update(subjects).set(patch).where(eq(subjects.id, subjectId))
    ok(res, { id: subjectId, updated: true })
  } catch (error) {
    next(error)
  }
})

router.patch('/subjects-order', writeLimiter, requireWritable, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const order = Array.isArray(req.body?.order) ? req.body.order : []
    if (order.length === 0) throw badRequest('排序数据为空')
    for (const [index, id] of order.entries()) {
      if (typeof id !== 'string') continue
      await db
        .update(subjects)
        .set({ sortIndex: index })
        .where(and(eq(subjects.id, id), eq(subjects.classId, classId)))
    }
    ok(res, { saved: order.length })
  } catch (error) {
    next(error)
  }
})

router.get('/lists', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const listRows = await db
      .select()
      .from(studentLists)
      .where(eq(studentLists.classId, classId))
      .orderBy(asc(studentLists.sortIndex), asc(studentLists.createdAt))

    const [defaultCount] = await db
      .select({ value: count() })
      .from(students)
      .where(and(eq(students.classId, classId), eq(students.status, 'active'), isNull(students.listId)))

    const items = [
      { id: '', name: '默认名单', isDefault: true, studentCount: defaultCount?.value ?? 0 },
    ]

    for (const list of listRows) {
      const [row] = await db
        .select({ value: count() })
        .from(students)
        .where(and(eq(students.classId, classId), eq(students.status, 'active'), eq(students.listId, list.id)))
      items.push({ id: list.id, name: list.name, isDefault: false, studentCount: row?.value ?? 0 })
    }

    ok(res, { items })
  } catch (error) {
    next(error)
  }
})

router.post('/lists', writeLimiter, requireWritable, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const name = String(req.body?.name ?? '').trim()
    if (!name) throw badRequest('列表名称不能为空')
    if (name.length > 32) throw badRequest('列表名称过长')
    const [maxRow] = await db.select({ value: count() }).from(studentLists).where(eq(studentLists.classId, classId))
    const id = newId()
    await db.insert(studentLists).values({
      id,
      classId,
      name,
      isDefault: false,
      sortIndex: maxRow?.value ?? 0,
    })
    ok(res, { id, name, isDefault: false, studentCount: 0 })
  } catch (error) {
    next(error)
  }
})

router.patch('/lists/:id', writeLimiter, requireWritable, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const listId = param(req, 'id')
    const name = String(req.body?.name ?? '').trim()
    if (!name) throw badRequest('列表名称不能为空')
    const rows = await db
      .select()
      .from(studentLists)
      .where(and(eq(studentLists.id, listId), eq(studentLists.classId, classId)))
      .limit(1)
    if (!rows[0]) throw notFound('列表不存在')
    await db.update(studentLists).set({ name: name.slice(0, 32) }).where(eq(studentLists.id, listId))
    ok(res, { id: listId, updated: true })
  } catch (error) {
    next(error)
  }
})

router.delete('/lists/:id', writeLimiter, requireWritable, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const listId = param(req, 'id')
    const rows = await db
      .select()
      .from(studentLists)
      .where(and(eq(studentLists.id, listId), eq(studentLists.classId, classId)))
      .limit(1)
    if (!rows[0]) throw notFound('列表不存在')
    await db.update(students).set({ listId: null }).where(eq(students.listId, listId))
    await db.delete(studentLists).where(eq(studentLists.id, listId))
    ok(res, { id: listId, deleted: true })
  } catch (error) {
    next(error)
  }
})

router.get('/exams', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const payload = await cached('class:' + classId + ':exams', env.cacheTtlMs, async () => {
      const rows = await db.select().from(exams).where(eq(exams.classId, classId)).orderBy(desc(exams.createdAt)).limit(50)
      const ids = rows.map((r) => r.id)
      const subRows = ids.length ? await db.select().from(examSubjects).where(inArray(examSubjects.examId, ids)) : []
      return {
        items: rows.map((e) => ({
          id: e.id,
          title: e.title,
          note: e.note,
          room: e.room,
          status: e.status,
          showOnBoard: e.showOnBoard,
          subjects: subRows
            .filter((s) => s.examId === e.id)
            .map((s) => ({ id: s.id, subjectId: s.subjectId, name: s.name, startAt: s.startAt, endAt: s.endAt, room: s.room, note: s.note })),
        })),
      }
    })
    ok(res, payload)
  } catch (error) {
    next(error)
  }
})

router.post('/exams', writeLimiter, requireWritable, validateBody(examCreateSchema), async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const input = req.validated as {
      title: string
      note?: string | null
      room?: string | null
      showOnBoard?: boolean
      subjects: Array<{ subjectId?: string | null; name?: string | null; startAt: string; endAt: string; room?: string | null; note?: string | null }>
    }
    const examId = newId()
    await db.transaction(async (tx) => {
      await tx.insert(exams).values({
        id: examId,
        classId,
        title: input.title,
        note: input.note ?? null,
        room: input.room ?? null,
        status: 'planned',
        showOnBoard: input.showOnBoard ?? true,
      })
      await tx.insert(examSubjects).values(
        input.subjects.map((item, index) => ({
          id: newId(),
          examId,
          subjectId: item.subjectId || null,
          name: item.name ?? null,
          startAt: new Date(item.startAt),
          endAt: new Date(item.endAt),
          room: item.room ?? null,
          note: item.note ?? null,
          sortIndex: index,
        })),
      )
    })
    broadcastChange({ classId, scope: 'exam', action: 'create' })
    ok(res, { id: examId, title: input.title })
  } catch (error) {
    next(error)
  }
})

router.patch('/exams/:id', writeLimiter, requireWritable, validateBody(examUpdateSchema), async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const examId = param(req, 'id')
    const rows = await db
      .select()
      .from(exams)
      .where(and(eq(exams.id, examId), eq(exams.classId, classId)))
      .limit(1)
    if (!rows[0]) throw notFound('考试不存在')
    const input = req.validated as {
      title?: string
      note?: string | null
      status?: 'planned' | 'finished'
      room?: string | null
      showOnBoard?: boolean
      subjects?: Array<{ subjectId?: string | null; name?: string | null; startAt: string; endAt: string; room?: string | null; note?: string | null }>
    }
    const patch: Record<string, unknown> = {}
    if (input.title !== undefined) patch.title = input.title
    if (input.note !== undefined) patch.note = input.note
    if (input.room !== undefined) patch.room = input.room
    if (input.status !== undefined) patch.status = input.status
    if (input.showOnBoard !== undefined) patch.showOnBoard = input.showOnBoard
    await db.transaction(async (tx) => {
      if (Object.keys(patch).length > 0) {
        await tx.update(exams).set(patch).where(eq(exams.id, examId))
      }
      if (input.subjects) {
        await tx.delete(examSubjects).where(eq(examSubjects.examId, examId))
        await tx.insert(examSubjects).values(
          input.subjects.map((item, index) => ({
            id: newId(),
            examId,
            subjectId: item.subjectId || null,
            name: item.name ?? null,
            startAt: new Date(item.startAt),
            endAt: new Date(item.endAt),
            room: item.room ?? null,
            note: item.note ?? null,
            sortIndex: index,
          })),
        )
      }
    })
    broadcastChange({ classId, scope: 'exam', action: 'update' })
    ok(res, { id: examId, updated: true })
  } catch (error) {
    next(error)
  }
})

router.delete('/exams/:id', writeLimiter, requireWritable, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const examId = param(req, 'id')
    const rows = await db
      .select()
      .from(exams)
      .where(and(eq(exams.id, examId), eq(exams.classId, classId)))
      .limit(1)
    if (!rows[0]) throw notFound('考试不存在')
    await db.delete(exams).where(eq(exams.id, examId))
    broadcastChange({ classId, scope: 'exam', action: 'delete' })
    ok(res, { id: examId, deleted: true })
  } catch (error) {
    next(error)
  }
})

router.get('/attendance', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const date = typeof req.query.date === 'string' ? req.query.date : todayString()
    const records = await cached('class:' + classId + ':attendance:' + date, env.cacheTtlMs, async () => {
      const rows = await db
        .select()
        .from(attendanceRecords)
        .where(and(eq(attendanceRecords.classId, classId), eq(attendanceRecords.date, date)))
      return rows.map((r) => ({ studentId: r.studentId, status: r.status, note: r.note }))
    })
    ok(res, { date, records })
  } catch (error) {
    next(error)
  }
})

router.put('/attendance', writeLimiter, requireWritable, validateBody(attendanceSaveSchema), async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const input = req.validated as { date: string; records: Array<{ studentId: string; status: string; note?: string | null }> }
    const actorId = req.user?.id ?? req.device?.id ?? ''
    await db.transaction(async (tx) => {
      for (const record of input.records) {
        const existing = await tx
          .select()
          .from(attendanceRecords)
          .where(
            and(
              eq(attendanceRecords.classId, classId),
              eq(attendanceRecords.date, input.date),
              eq(attendanceRecords.studentId, record.studentId),
            ),
          )
          .limit(1)
        if (existing[0]) {
          await tx
            .update(attendanceRecords)
            .set({ status: record.status as never, note: record.note ?? null, updatedBy: actorId })
            .where(eq(attendanceRecords.id, existing[0].id))
        } else {
          await tx.insert(attendanceRecords).values({
            id: newId(),
            classId,
            date: input.date,
            studentId: record.studentId,
            status: record.status as never,
            note: record.note ?? null,
            updatedBy: actorId,
          })
        }
      }
    })
    await writeAudit({
      actorType: req.device ? 'device' : 'user',
      actorId,
      classId,
      action: 'attendance.save',
      detail: { date: input.date, count: input.records.length },
      ip: clientIp(req),
    })
    broadcastChange({ classId, scope: 'attendance', action: 'update', actor: actorId })
    ok(res, { date: input.date, saved: input.records.length })
  } catch (error) {
    next(error)
  }
})

router.get('/notices', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const includeExpired = String(req.query.includeExpired ?? '') === '1'
    // 管理场景（发送通知弹窗里的列表）需要看到还没到点的定时通知，展示场景则只看到点的
    const includeScheduled = String(req.query.includeScheduled ?? '') === '1'
    const { rows, readRows, deviceRows, replyRows } = await cached(
      'class:' + classId + ':notices:' + (includeExpired ? '1' : '0') + ':' + (includeScheduled ? '1' : '0'),
      env.cacheTtlMs,
      async () => {
        const rows = await db
          .select()
          .from(notices)
          .where(
            includeExpired
              ? eq(notices.classId, classId)
              : and(
                  eq(notices.classId, classId),
                  includeScheduled
                    ? or(lte(notices.publishAt, new Date()), eq(notices.status, 'scheduled'))
                    : lte(notices.publishAt, new Date()),
                  or(isNull(notices.expireAt), gte(notices.expireAt, new Date())),
                ),
          )
          .orderBy(desc(notices.pinned), desc(notices.publishAt))
          .limit(50)

        const ids = rows.map((item) => item.id)
        const [readRows, deviceRows, replyRows] = await Promise.all([
          ids.length ? db.select().from(noticeReads).where(inArray(noticeReads.noticeId, ids)) : Promise.resolve([]),
          db
            .select({ id: devices.id, name: devices.name })
            .from(devices)
            .where(and(eq(devices.classId, classId), eq(devices.status, 'active')))
            .orderBy(asc(devices.createdAt)),
          ids.length
            ? db
                .select()
                .from(noticeReplies)
                .where(inArray(noticeReplies.noticeId, ids))
                .orderBy(asc(noticeReplies.createdAt))
            : Promise.resolve([]),
        ])
        return { rows, readRows, deviceRows, replyRows }
      },
    )
    const replyCount = new Map<string, number>()
    const myReplies = new Map<string, { id: string; noticeId: string; deviceId: string | null; authorName: string | null; content: string; createdAt: string }[]>()
    for (const row of replyRows) {
      replyCount.set(row.noticeId, (replyCount.get(row.noticeId) ?? 0) + 1)
      if (req.device && row.deviceId === req.device.id) {
        const list = myReplies.get(row.noticeId) ?? []
        list.push({
          id: row.id,
          noticeId: row.noticeId,
          deviceId: row.deviceId,
          authorName: row.authorName,
          content: row.content,
          createdAt: row.createdAt.toISOString(),
        })
        myReplies.set(row.noticeId, list)
      }
    }

    const readCount = new Map<string, number>()
    const byNotice = new Map<string, { deviceId: string; readAt: string }[]>()
    const myRead = new Map<string, string>()
    for (const row of readRows) {
      readCount.set(row.noticeId, (readCount.get(row.noticeId) ?? 0) + 1)
      const list = byNotice.get(row.noticeId) ?? []
      list.push({ deviceId: row.deviceId, readAt: row.readAt.toISOString() })
      byNotice.set(row.noticeId, list)
      if (req.device && row.deviceId === req.device.id) myRead.set(row.noticeId, row.readAt.toISOString())
    }

    ok(res, {
      items: rows.map((n) => ({
        id: n.id,
        title: n.title,
        content: n.content ?? '',
        level: n.level,
        pinned: n.pinned,
        popup: n.popup,
        fullscreen: n.fullscreen,
        speak: n.speak,
        status: n.status,
        publishAt: n.publishAt,
        expireAt: n.expireAt,
        readCount: readCount.get(n.id) ?? 0,
        readAt: myRead.get(n.id) ?? null,
        reads: byNotice.get(n.id) ?? [],
        replyCount: replyCount.get(n.id) ?? 0,
        myReplies: myReplies.get(n.id) ?? [],
      })),
      devices: deviceRows,
      deviceCount: deviceRows.length,
    })
  } catch (error) {
    next(error)
  }
})

router.post('/notices', writeLimiter, requireWritable, validateBody(noticeCreateSchema), async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const input = req.validated as {
      title: string
      content: string
      level: 'info' | 'urgent'
      pinned: boolean
      popup: boolean
      fullscreen?: boolean
      speak?: boolean
      publishAt?: string | null
      expireAt?: string | null
    }
    // 弹窗提醒与整屏展示互斥：开启整屏时自动关闭弹窗；两者与置顶至少开启一项
    const fullscreen = input.fullscreen === true
    const popup = fullscreen ? false : input.popup
    const displayError = noticeDisplayRuleError({ pinned: input.pinned, popup, fullscreen })
    if (displayError) throw badRequest(displayError)
    // 定时发送：填了未来时间就进定时队列（status=scheduled），到点由 noticeScheduler 发布；
    // 其余情况（空值、过去时间、无法解析）一律立即发送
    const now = new Date()
    const scheduledAt = input.publishAt ? new Date(input.publishAt) : null
    const shouldSchedule = scheduledAt !== null && !Number.isNaN(scheduledAt.getTime()) && scheduledAt.getTime() > now.getTime()
    const id = newId()
    const actorId = req.user?.id ?? req.device?.id ?? ''
    await db.insert(notices).values({
      id,
      classId,
      title: input.title,
      content: input.content,
      level: input.level,
      pinned: input.pinned,
      popup,
      fullscreen,
      speak: input.speak === true,
      publishAt: shouldSchedule && scheduledAt ? scheduledAt : now,
      status: shouldSchedule ? 'scheduled' : 'sent',
      expireAt: input.expireAt ? new Date(input.expireAt) : null,
      createdBy: actorId,
    })
    await writeAudit({
      actorType: req.device ? 'device' : 'user',
      actorId,
      classId,
      action: 'notice.create',
      target: id,
      ip: clientIp(req),
    })
    broadcastChange({ classId, scope: 'notice', action: 'create', actor: actorId })
    ok(res, { id, title: input.title, status: shouldSchedule ? 'scheduled' : 'sent', publishAt: shouldSchedule && scheduledAt ? scheduledAt.toISOString() : now.toISOString() })
  } catch (error) {
    next(error)
  }
})

router.patch('/notices/:id', writeLimiter, requireWritable, validateBody(noticeUpdateSchema), async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const noticeId = param(req, 'id')
    const rows = await db
      .select()
      .from(notices)
      .where(and(eq(notices.id, noticeId), eq(notices.classId, classId)))
      .limit(1)
    if (!rows[0]) throw notFound('通知不存在')
    const input = req.validated as Record<string, unknown>
    const patch: Record<string, unknown> = {}
    if (input.title !== undefined) patch.title = input.title
    if (input.content !== undefined) patch.content = input.content
    if (input.level !== undefined) patch.level = input.level
    if (input.pinned !== undefined) patch.pinned = input.pinned
    if (input.popup !== undefined) patch.popup = input.popup
    if (input.fullscreen !== undefined) {
      patch.fullscreen = input.fullscreen === true
      // 开启整屏展示时关闭弹窗提醒（两者互斥）
      if (input.fullscreen === true) patch.popup = false
    }
    if (input.speak !== undefined) patch.speak = input.speak === true
    // 改定时发送：未来时间改为排队（status=scheduled），空值/过去时间立即发布
    if (input.publishAt !== undefined) {
      const scheduledAt = input.publishAt ? new Date(String(input.publishAt)) : null
      const valid = scheduledAt !== null && !Number.isNaN(scheduledAt.getTime())
      if (valid && scheduledAt && scheduledAt.getTime() > Date.now()) {
        patch.publishAt = scheduledAt
        patch.status = 'scheduled'
      } else {
        patch.publishAt = new Date()
        patch.status = 'sent'
      }
    }
    if (input.expireAt !== undefined) patch.expireAt = input.expireAt ? new Date(input.expireAt as string) : null
    if (Object.keys(patch).length === 0) throw badRequest('没有需要更新的字段')
    const nextPinned = (patch.pinned as boolean | undefined) ?? rows[0].pinned
    const nextPopup = (patch.popup as boolean | undefined) ?? rows[0].popup
    const nextFullscreen = (patch.fullscreen as boolean | undefined) ?? rows[0].fullscreen
    const displayError = noticeDisplayRuleError({ pinned: nextPinned, popup: nextPopup, fullscreen: nextFullscreen })
    if (displayError) throw badRequest(displayError)
    await db.update(notices).set(patch).where(eq(notices.id, noticeId))
    broadcastChange({ classId, scope: 'notice', action: 'update' })
    ok(res, { id: noticeId, updated: true })
  } catch (error) {
    next(error)
  }
})

router.delete('/notices/:id', writeLimiter, requireWritable, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const noticeId = param(req, 'id')
    const rows = await db
      .select()
      .from(notices)
      .where(and(eq(notices.id, noticeId), eq(notices.classId, classId)))
      .limit(1)
    if (!rows[0]) throw notFound('通知不存在')
    await db.delete(notices).where(eq(notices.id, noticeId))
    broadcastChange({ classId, scope: 'notice', action: 'delete' })
    ok(res, { id: noticeId, deleted: true })
  } catch (error) {
    next(error)
  }
})

/**
 * 看板单独的全局公告列表：通知阶段重试/轮询时也能补拉全局公告（不依赖整包 bootstrap）。
 * 过滤规则与 /board/bootstrap 完全一致：发布时间/过期时间 + 发送范围 + 当前设备/用户的关闭记录。
 */
router.get('/global-announcements', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const classRows = await db.select().from(classes).where(eq(classes.id, classId)).limit(1)
    const classRow = classRows[0]
    if (!classRow) throw notFound('班级不存在')
    const actorKey = req.device ? 'device:' + req.device.id : req.user ? 'user:' + req.user.id : null
    const [rows, dismissedRows] = await Promise.all([
      db
        .select()
        .from(globalAnnouncements)
        .where(
          and(
            lte(globalAnnouncements.publishAt, new Date()),
            or(isNull(globalAnnouncements.expireAt), gte(globalAnnouncements.expireAt, new Date())),
          ),
        )
        .orderBy(desc(globalAnnouncements.publishAt)),
      actorKey
        ? db
            .select({ announcementId: globalAnnouncementDismissals.announcementId })
            .from(globalAnnouncementDismissals)
            .where(eq(globalAnnouncementDismissals.actorKey, actorKey))
        : Promise.resolve([] as { announcementId: string }[]),
    ])
    const dismissed = new Set(dismissedRows.map((row) => row.announcementId))
    const items = rows
      .filter((row) => matchesGlobalAnnouncementAudience(row.audience, classRow) && !dismissed.has(row.id))
      .map((row) => ({
        id: row.id,
        title: row.title,
        content: row.content,
        type: row.type,
        publishAt: row.publishAt.toISOString(),
        expireAt: row.expireAt ? row.expireAt.toISOString() : null,
      }))
    ok(res, { items })
  } catch (error) {
    next(error)
  }
})

/** 关闭一条全局公告/通知：记录当前设备（或登录用户）不再展示它 */
router.post('/global-announcements/:id/dismiss', writeLimiter, async (req, res, next) => {
  try {
    const announcementId = param(req, 'id')
    const rows = await db
      .select({ id: globalAnnouncements.id })
      .from(globalAnnouncements)
      .where(eq(globalAnnouncements.id, announcementId))
      .limit(1)
    if (!rows[0]) throw notFound('公告不存在')

    const actorKey = req.device ? 'device:' + req.device.id : req.user ? 'user:' + req.user.id : null
    if (actorKey) {
      const dismissedAt = new Date()
      await db
        .insert(globalAnnouncementDismissals)
        .values({ announcementId, actorKey, dismissedAt })
        .onDuplicateKeyUpdate({ set: { dismissedAt } })
    }
    ok(res, { id: announcementId, dismissed: true })
  } catch (error) {
    next(error)
  }
})

router.post('/notices/:id/read', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const noticeId = param(req, 'id')
    const rows = await db
      .select()
      .from(notices)
      .where(and(eq(notices.id, noticeId), eq(notices.classId, classId)))
      .limit(1)
    if (!rows[0]) throw notFound('通知不存在')

    const deviceId = req.device?.id
    if (!deviceId) {
      ok(res, { id: noticeId, readAt: new Date().toISOString(), readCount: 0 })
      return
    }

    // 唯一索引 + ON DUPLICATE KEY UPDATE：并发重复上报只保留一条，不把主键冲突抛给客户端
    const inserted = await db
      .insert(noticeReads)
      .values({ noticeId, deviceId, readAt: new Date() })
      .onDuplicateKeyUpdate({ set: { readAt: sql`${noticeReads.readAt}` } })
    if ((inserted[0]?.affectedRows ?? 0) > 0) {
      broadcastChange({ classId, scope: 'notice', action: 'update', actor: deviceId })
    }
    const [row] = await db
      .select({ readAt: noticeReads.readAt })
      .from(noticeReads)
      .where(and(eq(noticeReads.noticeId, noticeId), eq(noticeReads.deviceId, deviceId)))
      .limit(1)
    const readAt = row?.readAt ?? null
    const [total] = await db
      .select({ value: count() })
      .from(noticeReads)
      .where(eq(noticeReads.noticeId, noticeId))
    ok(res, { id: noticeId, readAt: readAt ? readAt.toISOString() : null, readCount: total?.value ?? 0 })
  } catch (error) {
    next(error)
  }
})

/** 一体机用文字回复通知：同一台设备可以多次回复 */
router.post('/notices/:id/reply', writeLimiter, requireWritable, validateBody(noticeReplyCreateSchema), async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const noticeId = param(req, 'id')
    const input = req.validated as { content: string; authorName?: string | null }
    const rows = await db
      .select({ id: notices.id })
      .from(notices)
      .where(and(eq(notices.id, noticeId), eq(notices.classId, classId)))
      .limit(1)
    if (!rows[0]) throw notFound('通知不存在')

    const deviceId = req.device?.id ?? null
    const replyId = newId()
    await db.insert(noticeReplies).values({
      id: replyId,
      noticeId,
      deviceId,
      authorName: input.authorName?.trim() ? input.authorName.trim() : null,
      content: input.content,
    })
    broadcastChange({ classId, scope: 'notice', action: 'update', actor: deviceId ?? undefined })
    const [total] = await db.select({ value: count() }).from(noticeReplies).where(eq(noticeReplies.noticeId, noticeId))
    ok(res, {
      reply: {
        id: replyId,
        noticeId,
        deviceId,
        authorName: input.authorName?.trim() ? input.authorName.trim() : null,
        content: input.content,
        createdAt: new Date().toISOString(),
      },
      replyCount: total?.value ?? 0,
    })
  } catch (error) {
    next(error)
  }
})

/** 通知的全部回复（班级内可见）：列表与详情页刷新回复用 */
router.get('/notices/:id/replies', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const noticeId = param(req, 'id')
    const rows = await db
      .select({ id: notices.id })
      .from(notices)
      .where(and(eq(notices.id, noticeId), eq(notices.classId, classId)))
      .limit(1)
    if (!rows[0]) throw notFound('通知不存在')
    const replyRows = await db
      .select({
        id: noticeReplies.id,
        noticeId: noticeReplies.noticeId,
        deviceId: noticeReplies.deviceId,
        deviceName: devices.name,
        authorName: noticeReplies.authorName,
        content: noticeReplies.content,
        createdAt: noticeReplies.createdAt,
      })
      .from(noticeReplies)
      .leftJoin(devices, eq(devices.id, noticeReplies.deviceId))
      .where(eq(noticeReplies.noticeId, noticeId))
      .orderBy(asc(noticeReplies.createdAt))
    ok(res, {
      items: replyRows.map((row) => ({
        id: row.id,
        noticeId: row.noticeId,
        deviceId: row.deviceId,
        deviceName: row.deviceName,
        authorName: row.authorName,
        content: row.content,
        createdAt: row.createdAt.toISOString(),
      })),
      total: replyRows.length,
    })
  } catch (error) {
    next(error)
  }
})

router.get('/custom-cards', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const rows = await db
      .select()
      .from(customCards)
      .where(eq(customCards.classId, classId))
      .orderBy(asc(customCards.sortIndex), asc(customCards.createdAt))
    ok(res, { items: rows.map((c) => ({ id: c.id, title: c.title, content: c.content ?? '', sortIndex: c.sortIndex })) })
  } catch (error) {
    next(error)
  }
})

router.post('/custom-cards', writeLimiter, requireWritable, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const title = String(req.body?.title ?? '').trim()
    if (!title) throw badRequest('卡片名称不能为空')
    if (title.length > 32) throw badRequest('卡片名称过长')
    const [maxRow] = await db.select({ value: count() }).from(customCards).where(eq(customCards.classId, classId))
    const id = newId()
    await db.insert(customCards).values({
      id,
      classId,
      title,
      content: '',
      sortIndex: maxRow?.value ?? 0,
    })
    ok(res, { id, title, content: '', sortIndex: maxRow?.value ?? 0 })
  } catch (error) {
    next(error)
  }
})

router.patch('/custom-cards/:id', writeLimiter, requireWritable, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const cardId = param(req, 'id')
    const rows = await db
      .select()
      .from(customCards)
      .where(and(eq(customCards.id, cardId), eq(customCards.classId, classId)))
      .limit(1)
    if (!rows[0]) throw notFound('卡片不存在')
    const patch: Record<string, unknown> = {}
    if (typeof req.body?.title === 'string') {
      const title = req.body.title.trim()
      if (!title) throw badRequest('卡片名称不能为空')
      patch.title = title.slice(0, 32)
    }
    if (typeof req.body?.content === 'string') patch.content = req.body.content.slice(0, 4000)
    if (Object.keys(patch).length === 0) throw badRequest('没有需要更新的字段')
    await db.update(customCards).set(patch).where(eq(customCards.id, cardId))
    ok(res, { id: cardId, updated: true })
  } catch (error) {
    next(error)
  }
})

router.delete('/custom-cards/:id', writeLimiter, requireWritable, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const cardId = param(req, 'id')
    const rows = await db
      .select()
      .from(customCards)
      .where(and(eq(customCards.id, cardId), eq(customCards.classId, classId)))
      .limit(1)
    if (!rows[0]) throw notFound('卡片不存在')
    await db.delete(customCards).where(eq(customCards.id, cardId))
    ok(res, { id: cardId, deleted: true })
  } catch (error) {
    next(error)
  }
})

/**
 * 全量备份导出：班级设置（含作息）+ 科目/教师/名单/学生/作业/考试/考勤/通知/自定义卡片。
 *
 * 与 PATCH /settings 不同，这里允许教师账号调用（不再要求必须是 terminal 设备），
 * 因为备份是把整个班级带走，老师换设备、换一体机时都需要。
 */
router.get('/transfer/export', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    let deviceSettings: Record<string, unknown> = {}
    if (req.device) {
      const rows = await db
        .select({ settings: devices.settings })
        .from(devices)
        .where(eq(devices.id, req.device.id))
        .limit(1)
      deviceSettings = (rows[0]?.settings as Record<string, unknown> | null) ?? {}
    }
    const payload = await exportClassData(classId, deviceSettings, APP_VERSION)
    ok(res, payload)
  } catch (error) {
    next(error)
  }
})

/**
 * 全量备份导入。merge 按业务键合并（科目按 code/name、学生按名单+姓名、作业按科目+日期…），
 * replace 先清空本班这些数据再写入。设备级设置只在设备调用时写回本设备。
 */
router.post('/transfer/import', writeLimiter, requireWritable, validateBody(boardTransferImportSchema), async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const input = req.validated as { mode: 'merge' | 'replace'; payload: Record<string, unknown> }
    if (!isTransferPayload(input.payload)) {
      throw badRequest('备份文件格式不匹配，请选择「全量备份」导出的 JSON')
    }
    if ((input.payload.version ?? 1) > TRANSFER_VERSION) {
      throw badRequest('备份文件版本过新，请先升级客户端')
    }
    if (input.mode === 'replace') {
      if (!req.device) throw badRequest('覆盖导入会清空本班现有数据，只能在设备端执行')
      if (req.device.role !== 'terminal') throw forbidden('仅一体机设备可以覆盖导入')
    }
    const actorId = req.device?.id ?? req.user?.id ?? 'transfer'
    const result = await importClassData(classId, input.payload, input.mode, actorId)
    if (req.device && result.settings) {
      const scheduleKeys = new Set(SCHEDULE_SETTING_KEYS)
      const devicePatch = pickDeviceSettings(input.payload.settings as Record<string, unknown> | undefined)
      const cleaned = Object.fromEntries(Object.entries(devicePatch).filter(([key]) => !scheduleKeys.has(key)))
      if (Object.keys(cleaned).length) {
        const rows = await db.select({ settings: devices.settings }).from(devices).where(eq(devices.id, req.device.id)).limit(1)
        const current = (rows[0]?.settings as Record<string, unknown> | null) ?? {}
        await db.update(devices).set({ settings: { ...current, ...cleaned } as never }).where(eq(devices.id, req.device.id))
      }
    }
    // 一次导入会动到多类数据，按 scope 全量通知各端刷新
    for (const scope of ['students', 'homework', 'exam', 'notice', 'settings', 'attendance'] as const) {
      broadcastChange({ classId, scope, action: 'update' })
    }
    await writeAudit({
      actorId,
      actorType: req.device ? 'device' : 'user',
      classId,
      action: 'board.transfer.import',
      target: classId,
      detail: result,
      ip: clientIp(req),
    })
    ok(res, result)
  } catch (error) {
    next(error)
  }
})

router.patch('/settings', writeLimiter, requireWritable, validateBody(boardSettingsSchema), async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    if (!req.device) {
      throw badRequest('基础设置按设备同步，请在设备端或后台「设备管理」中修改')
    }
    const deviceRows = await db
      .select({ id: devices.id, role: devices.role, settings: devices.settings })
      .from(devices)
      .where(eq(devices.id, req.device.id))
      .limit(1)
    const deviceRow = deviceRows[0]
    if (!deviceRow) throw notFound('设备不存在')
    if (deviceRow.role !== 'terminal') {
      throw forbidden('仅一体机设备参与设置同步')
    }
    const input = req.validated as { settings: Record<string, unknown> }
    // 作息键写班级（同一班级的设备共享）；其余键写本设备。
    // 网页端「设置 → 作息时间」与后台作息页改的是同一份数据。
    const schedulePatch = pickScheduleSettings(input.settings)
    const patch = withoutScheduleSettings(input.settings)
    const current = (deviceRow.settings as Record<string, unknown> | null) ?? {}
    const merged = { ...current, ...patch }
    await db.update(devices).set({ settings: merged as never }).where(eq(devices.id, deviceRow.id))
    if (Object.keys(schedulePatch).length) {
      await saveClassSchedule(classId, schedulePatch)
    }
    broadcastChange({ classId, scope: 'settings', action: 'update' })
    ok(res, { settings: { ...(await getClassSchedule(classId)), ...merged } })
  } catch (error) {
    next(error)
  }
})

router.post('/uploads/token', writeLimiter, requireWritable, validateBody(uploadTokenSchema), async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    const input = req.validated as { fileName: string; mime: string; size: number }
    if (!env.qiniu.accessKey || !env.qiniu.secretKey || !env.qiniu.bucket) {
      throw badRequest('图床未配置，请联系管理员')
    }
    const ext = input.mime === 'image/png' ? 'png' : input.mime === 'image/webp' ? 'webp' : 'jpg'
    const date = new Date()
    const key = 'class/' + classId + '/' + date.getFullYear() + '/' + String(date.getMonth() + 1).padStart(2, '0') + '/' + newId() + '.' + ext
    const mac = new qiniu.auth.digest.Mac(env.qiniu.accessKey, env.qiniu.secretKey)
    const options = { scope: env.qiniu.bucket + ':' + key, expires: 3600, fsizeLimit: 10 * 1024 * 1024, mimeLimit: input.mime }
    const policy = new qiniu.rs.PutPolicy(options)
    const uploadToken = policy.uploadToken(mac)
    ok(res, {
      uploadToken,
      key,
      domain: env.qiniu.domain,
      url: 'https://' + env.qiniu.domain + '/' + key,
      expiresIn: 3600,
    })
  } catch (error) {
    next(error)
  }
})

/**
 * 教师端登录引导：给一体机返回本班的班级码 + 教师授权码（没有就自动建一条）。
 *
 * 为什么需要这个接口：设备登录后只能拿到自己的 accessCodeId，拿不到授权码明文，
 * 而老师要在一体机上用手机/电脑登录时又必须知道班级码和教师授权码。
 * 只允许一体机（terminal）调用，避免老师/学生设备互相拿到别人的授权码。
 */
router.get('/access-code', readLimiter, async (req, res, next) => {
  try {
    const classId = await resolveClassId(req)
    if (req.device && req.device.role !== 'terminal') {
      throw forbidden('只有一体机可以获取教师登录信息')
    }

    const classRows = await db
      .select({ classCode: classes.classCode, classUid: classes.classUid, name: classes.name })
      .from(classes)
      .where(eq(classes.id, classId))
      .limit(1)
    const classRow = classRows[0]
    if (!classRow) throw notFound('班级不存在')

    const now = new Date()
    const pickTeacherCode = async () => {
      const rows = await db
        .select()
        .from(classAccessCodes)
        .where(
          and(
            eq(classAccessCodes.classId, classId),
            eq(classAccessCodes.role, 'teacher'),
            eq(classAccessCodes.enabled, true),
          ),
        )
        .orderBy(asc(classAccessCodes.createdAt))
      return rows.find((row) => !row.expiresAt || row.expiresAt > now) ?? null
    }

    let codeRow = await pickTeacherCode()
    let created = false
    if (!codeRow) {
      // 生成 10 位授权码；极小概率撞码时重试，仍然冲突就让数据库唯一索引兜底报错
      for (let attempt = 0; attempt < 6 && !codeRow; attempt += 1) {
        const code = newAccessCode()
        try {
          const id = newId()
          await db.insert(classAccessCodes).values({
            id,
            classId,
            code,
            role: 'teacher',
            permission: 'write',
            label: '教师端 · 自动生成',
            enabled: true,
            createdBy: req.user?.id ?? null,
          })
          const rows = await db.select().from(classAccessCodes).where(eq(classAccessCodes.id, id)).limit(1)
          codeRow = rows[0] ?? null
          created = Boolean(codeRow)
        } catch {
          codeRow = await pickTeacherCode()
        }
      }
      if (!codeRow) throw conflict('教师授权码生成失败，请稍后重试')
      void writeAudit({
        actorType: req.device ? 'device' : 'user',
        actorId: req.device?.id ?? req.user?.id ?? null,
        classId,
        action: 'accessCode.create.auto',
        target: codeRow.id,
        ip: clientIp(req),
      })
    }

    ok(res, {
      classCode: classRow.classCode,
      classUid: classRow.classUid,
      className: classRow.name,
      accessCode: codeRow.code,
      accessCodeId: codeRow.id,
      label: codeRow.label,
      created,
    })
  } catch (error) {
    next(error)
  }
})

export default router
