import { Router } from 'express'
import { and, asc, count, desc, eq, inArray, isNull, like, or } from 'drizzle-orm'
import {
  classCreateSchema,
  classJoinSchema,
  classUpdateSchema,
  noticeBatchSchema,
  noticeBroadcastSchema,
  noticeDeleteBatchSchema,
  noticeUpdateSchema,
  classClaimSchema,
  feedbackReplySchema,
  featureIdeaCreateSchema,
  featureIdeaUpdateSchema,
  feedbackUpdateSchema,
  noticeDisplayRuleError,
  globalAnnouncementCreateSchema,
  globalAnnouncementUpdateSchema,
  accessCodeCreateSchema,
  accessCodeUpdateSchema,
  userCreateSchema,
  userUpdateSchema,
  CHANGELOG,
  DEVICE_ROLE_LABEL,
  ERROR_CODE,
  type ChangelogArea,
  type DeviceRole,
  type GlobalAnnouncementAudience,
} from '@starflame/shared'
import { db } from '../db/index.js'
import {
  auditLogs,
  classAccessCodes,
  classMembers,
  classes,
  devices,
  feedback,
  featureIdeas,
  featureVotes,
  globalAnnouncements,
  homework,
  noticeReads,
  noticeReplies,
  notices,
  students,
  subjects,
  systemSettings,
  users,
} from '../db/schema.js'
import {
  accessCodeTaken,
  badRequest,
  classCodeTaken,
  classNotFound,
  classUidTaken,
  conflict,
  forbidden,
  notFound,
  ok,
  param,
  unauthorized,
} from '../lib/http.js'
import { newAccessCode, newClassCode, newClassUid, newId } from '../lib/ids.js'
import { hashPassword } from '../lib/password.js'
import { writeAudit } from '../lib/audit.js'
import { readWallpaperSources, saveWallpaperSources, type WallpaperSource } from '../services/wallpaperSources.js'
import {
  clearReleaseNoteOverride,
  isKnownVersion,
  readReleaseNotes,
  setReleaseNoteOverride,
} from '../services/releaseNotes.js'
import { logger } from '../logger.js'
import { clientIp, loginLimiter, readLimiter, writeLimiter } from '../middleware/rateLimit.js'
import { requireAdmin, requireUser } from '../middleware/auth.js'
import { HttpError } from '../lib/http.js'
import { validateBody } from '../middleware/validate.js'
import { issueTokens, userPayload } from './auth.js'
import { pickPassportToken, verifyPassportToken } from '../services/passport.js'
import { seedSubjects } from '../services/classService.js'
import { claimQuickClass } from '../services/quickClass.js'
import {
  normalizeGlobalAnnouncementAudience,
} from '../services/globalAnnouncementAudience.js'
import { getClassSchedule, pickScheduleSettings, saveClassSchedule, withoutScheduleSettings } from '../services/boardSettings.js'
import { deviceActivityAt, forgetDeviceActivity, isDeviceOnline } from '../services/devicePresence.js'
import { invalidate, invalidateClass, invalidateDeviceSettings, invalidateDeviceTokens, invalidateUser } from '../services/cache.js'
import {
  broadcastChange,
  broadcastAllChange,
  deviceCommandState,
  disconnectDeviceSockets,
  hasPendingDeviceCommand,
  queueDeviceCommand,
  sendDeviceCommand,
} from '../realtime/socket.js'

const router = Router()

/** 「加入班级」：任何已登录账号都能凭班级ID加入，不要求管理员 */
router.post('/classes/join', requireUser, writeLimiter, validateBody(classJoinSchema), async (req, res, next) => {
  try {
    const input = req.validated as { classUid: string }
    const classUid = input.classUid.trim()
    const rows = await db.select().from(classes).where(eq(classes.classUid, classUid)).limit(1)
    const targetClass = rows[0]
    if (!targetClass || targetClass.status !== 'active') throw classNotFound()

    const existing = await db
      .select({ role: classMembers.role })
      .from(classMembers)
      .where(and(eq(classMembers.classId, targetClass.id), eq(classMembers.userId, req.user!.id)))
      .limit(1)
    if (existing.length === 0) {
      await db.insert(classMembers).values({ classId: targetClass.id, userId: req.user!.id, role: 'teacher' })
    }
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      classId: targetClass.id,
      action: 'class.join',
      target: targetClass.id,
      ip: clientIp(req),
    })
    ok(res, {
      id: targetClass.id,
      name: targetClass.name,
      grade: targetClass.grade,
      school: targetClass.school,
      classCode: targetClass.classCode,
      alreadyJoined: existing.length > 0,
    })
  } catch (error) {
    next(error)
  }
})

/**
 * 权限守卫：管理员放行全部接口；普通教师账号（注册即得）只能读班级列表与班级详情，
 * 其余（用户、设备、审计、概览、写操作）一律拒绝。
 */
function requireStaff(req: Parameters<typeof requireAdmin>[0], res: Parameters<typeof requireAdmin>[1], next: Parameters<typeof requireAdmin>[2]): void {
  const role = req.user?.role
  if (role === 'owner' || role === 'admin') {
    next()
    return
  }
  const isClassRead = req.method === 'GET' && /^\/(classes|classes\/[^/]+)\/?$/.test(req.path)
  if (isClassRead) {
    next()
    return
  }
  next(forbidden('需要管理员权限'))
}

/**
 * 星焰通行证免密登录：前端先在当前页向通行证换取 JWT，再带 JWT 调这里换成作业板会话。
 * 只认管理员名单里已有的邮箱（或已绑定的通行证 ID），未命中一律 403。
 */
router.post('/login-with-passport', loginLimiter, async (req, res, next) => {
  try {
    const token = pickPassportToken(req)
    if (!token) throw badRequest('缺少星焰通行证令牌')

    let identity: { passportUserId: string; email: string }
    try {
      identity = verifyPassportToken(token)
    } catch {
      throw unauthorized('星焰通行证令牌无效或已过期，请重新获取验证码')
    }

    const rows = await db
      .select()
      .from(users)
      .where(or(eq(users.passportUserId, identity.passportUserId), eq(users.email, identity.email)))
      .limit(1)
    const user = rows[0]
    if (!user) throw forbidden('该星焰通行证未绑定作业板管理员权限，请联系超级管理员')
    if (user.status !== 'active') throw forbidden('该账号已停用，请联系超级管理员')

    // 首次按邮箱命中时顺手记下通行证 ID，之后按 ID 直连，邮箱改了也认得出本人
    if (!user.passportUserId) {
      try {
        await db.update(users).set({ passportUserId: identity.passportUserId }).where(eq(users.id, user.id))
      } catch {
        // 已被别的账号占用时忽略，不阻断本次登录
      }
    }

    const tokens = await issueTokens(req, user)
    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id))
    await writeAudit({
      actorType: 'user',
      actorId: user.id,
      action: 'user.login.passport',
      target: user.id,
      detail: { email: identity.email, passportUserId: identity.passportUserId },
      ip: clientIp(req),
    })
    ok(res, { ...tokens, user: userPayload(user) })
  } catch (error) {
    next(error)
  }
})

/**
 * 老账号密码登录后的通行证绑定：校验通行证 JWT，把通行证身份写进当前登录账号。
 * 绑定成功后该账号之后的登录即可走邮箱验证码。
 */
router.post('/passport/bind', requireUser, loginLimiter, async (req, res, next) => {
  try {
    const token = pickPassportToken(req)
    if (!token) throw badRequest('缺少星焰通行证令牌')

    let identity: { passportUserId: string; email: string }
    try {
      identity = verifyPassportToken(token)
    } catch {
      throw unauthorized('星焰通行证令牌无效或已过期，请重新获取验证码')
    }

    const current = req.user
    if (!current) throw unauthorized()

    const taken = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.passportUserId, identity.passportUserId))
      .limit(1)
    if (taken[0] && taken[0].id !== current.id) {
      throw conflict('该星焰通行证已绑定到其他作业板账号，请联系超级管理员')
    }

    const rows = await db.select().from(users).where(eq(users.id, current.id)).limit(1)
    const user = rows[0]
    if (!user) throw unauthorized()
    if (user.passportUserId && user.passportUserId !== identity.passportUserId) {
      throw conflict('该账号已绑定其他星焰通行证，请联系超级管理员解绑')
    }

    const patch: Record<string, unknown> = { passportUserId: identity.passportUserId, updatedAt: new Date() }
    // 账号还没填邮箱时，顺手用通行证邮箱补上，方便以后直接按邮箱登录
    if (!user.email && identity.email) patch.email = identity.email
    await db.update(users).set(patch).where(eq(users.id, user.id))

    const updated = { ...user, passportUserId: identity.passportUserId, email: (patch.email as string) ?? user.email }
    await writeAudit({
      actorType: 'user',
      actorId: user.id,
      action: 'user.passport.bind',
      target: user.id,
      detail: { email: identity.email, passportUserId: identity.passportUserId },
      ip: clientIp(req),
    })
    ok(res, { user: userPayload(updated) }, '已绑定星焰通行证')
  } catch (error) {
    next(error)
  }
})

/** 未绑定通行证的老账号只能看到绑定接口，其余管理接口一律拦截 */
function requirePassportBound(
  req: Parameters<typeof requireUser>[0],
  _res: Parameters<typeof requireUser>[1],
  next: Parameters<typeof requireUser>[2],
): void {
  if (req.user && !req.user.passportBound) {
    next(new HttpError(403, ERROR_CODE.PASSPORT_UNBOUND, '请先绑定星焰通行证账号'))
    return
  }
  next()
}

router.use(requireUser, requirePassportBound, requireStaff, readLimiter)

// 后台写操作成功后统一失效相关缓存并广播到其它实例（令牌/设备/用户/班级）
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') {
    next()
    return
  }
  res.on('finish', () => {
    if (res.statusCode < 200 || res.statusCode >= 300) return
    invalidateDeviceTokens()
    const classId = (req.params.classId ?? req.params.id ?? req.body?.classId) as string | undefined
    if (classId && (req.path.startsWith('/classes') || req.path.startsWith('/access-codes') || req.path.startsWith('/notices'))) {
      invalidateClass(String(classId))
    }
    if (req.path.startsWith('/users') && req.params.id) invalidateUser(String(req.params.id))
    if (req.path.startsWith('/passport/bind') && req.user) invalidateUser(req.user.id)
    if (req.path.startsWith('/devices') && req.params.id) invalidateDeviceSettings(String(req.params.id))
    // 全局公告对所有班级生效，写入后清掉所有班级的看板缓存
    if (req.path.startsWith('/global-announcements')) invalidate('class:')
  })
  next()
})

type StaffRequest = Parameters<typeof requireAdmin>[0]

/** 超级管理员（owner）：可以跨班级查看，并管理用户、审计与系统设置 */
function isOwner(req: StaffRequest): boolean {
  return req.user?.role === 'owner'
}

/** 管理员可管理的班级：自己创建的 + 已加入的；超级管理员返回 null 表示全部班级 */
async function accessibleClassIds(req: StaffRequest): Promise<string[] | null> {
  if (isOwner(req)) return null
  const userId = req.user!.id
  const owned = await db.select({ id: classes.id }).from(classes).where(eq(classes.ownerId, userId))
  const joined = await db
    .select({ classId: classMembers.classId })
    .from(classMembers)
    .where(eq(classMembers.userId, userId))
  return Array.from(new Set([...owned.map((row) => row.id), ...joined.map((row) => row.classId)]))
}

/** 班级级权限：超级管理员放行；其他人必须是该班负责人或成员（加入班级后即拥有该班全部权限） */
async function requireClassAccess(req: StaffRequest, classId: string): Promise<void> {
  if (isOwner(req)) return
  const rows = await db.select({ ownerId: classes.ownerId }).from(classes).where(eq(classes.id, classId)).limit(1)
  if (!rows[0]) throw notFound('班级不存在')
  if (rows[0].ownerId === req.user!.id) return
  const member = await db
    .select({ userId: classMembers.userId })
    .from(classMembers)
    .where(and(eq(classMembers.classId, classId), eq(classMembers.userId, req.user!.id)))
    .limit(1)
  if (member.length === 0) throw forbidden('无权管理该班级')
}

/** owner 专属接口守卫：用户、审计与系统设置只有超级管理员可用 */
function requireOwner(req: StaffRequest, res: Parameters<typeof requireAdmin>[1], next: Parameters<typeof requireAdmin>[2]): void {
  if (!isOwner(req)) {
    next(forbidden('只有超级管理员可以访问'))
    return
  }
  next()
}

function pageParams(query: Record<string, unknown>) {
  const page = Math.max(1, Number(query.page ?? 1) || 1)
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 20) || 20))
  return { page, pageSize, offset: (page - 1) * pageSize }
}

router.get('/overview', async (req, res, next) => {
  try {
    // 管理员只统计自己创建/加入的班级；超级管理员统计全站
    const scopedIds = await accessibleClassIds(req)
    const classScope = scopedIds ? inArray(classes.id, scopedIds.length > 0 ? scopedIds : ['__none__']) : undefined
    const deviceScope = scopedIds ? inArray(devices.classId, scopedIds.length > 0 ? scopedIds : ['__none__']) : undefined
    const [classCount] = await db.select({ value: count() }).from(classes).where(and(eq(classes.status, 'active'), classScope))
    const userCount = isOwner(req)
      ? (await db.select({ value: count() }).from(users).where(eq(users.status, 'active')))[0]
      : { value: 0 }
    const [deviceCount] = await db.select({ value: count() }).from(devices).where(and(eq(devices.status, 'active'), deviceScope))
    const today = new Date().toISOString().slice(0, 10)
    const [homeworkCount] = await db
      .select({ value: count() })
      .from(homework)
      .where(and(eq(homework.dueDate, today), scopedIds ? inArray(homework.classId, scopedIds.length > 0 ? scopedIds : ['__none__']) : undefined))
    const [studentCount] = await db
      .select({ value: count() })
      .from(students)
      .where(and(eq(students.status, 'active'), scopedIds ? inArray(students.classId, scopedIds.length > 0 ? scopedIds : ['__none__']) : undefined))
    ok(res, {
      classCount: classCount?.value ?? 0,
      userCount: userCount?.value ?? 0,
      deviceCount: deviceCount?.value ?? 0,
      homeworkToday: homeworkCount?.value ?? 0,
      studentCount: studentCount?.value ?? 0,
      date: today,
    })
  } catch (error) {
    next(error)
  }
})

router.get('/classes', async (req, res, next) => {
  try {
    const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>)
    const keyword = String(req.query.keyword ?? '').trim()
    const accessible = await accessibleClassIds(req)

    const filters = [eq(classes.status, 'active')]
    if (keyword) filters.push(like(classes.name, '%' + keyword + '%'))
    if (accessible) filters.push(inArray(classes.id, accessible.length > 0 ? accessible : ['__none__']))
    const where = and(...filters)

    const items = await db
      .select({
        id: classes.id,
        name: classes.name,
        grade: classes.grade,
        school: classes.school,
        classCode: classes.classCode,
        classUid: classes.classUid,
        status: classes.status,
        ownerId: classes.ownerId,
        ownerName: users.name,
        createdAt: classes.createdAt,
      })
      .from(classes)
      .leftJoin(users, eq(users.id, classes.ownerId))
      .where(where)
      // 同一秒创建的班级排序不稳定，补一个 id 兜底，避免翻页时漏行 / 重复行
      .orderBy(desc(classes.createdAt), desc(classes.id))
      .limit(pageSize)
      .offset(offset)

    const [totalRow] = await db.select({ value: count() }).from(classes).where(where)
    ok(res, { items, total: totalRow?.value ?? 0, page, pageSize })
  } catch (error) {
    next(error)
  }
})

/** 随机生成本班授权码（10 位），保证唯一 */
function randomAccessCode(): string {
  return newAccessCode()
}

/** 生成一个本班尚未使用过的授权码；同一班级内不允许重复，跨班级可以重复 */
async function uniqueAccessCode(classId: string): Promise<string> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const candidate = randomAccessCode()
    const dup = await db
      .select({ id: classAccessCodes.id })
      .from(classAccessCodes)
      .where(and(eq(classAccessCodes.classId, classId), eq(classAccessCodes.code, candidate)))
      .limit(1)
    if (dup.length === 0) return candidate
  }
  throw conflict('授权码生成失败，请重试')
}

router.post('/classes', writeLimiter, validateBody(classCreateSchema), async (req, res, next) => {
  try {
    const input = req.validated as {
      name: string
      grade?: string | null
      school?: string | null
      classCode: string
      classUid: string
      ownerId?: string
    }
    // 管理员只能在自建班级里担任负责人；指定他人负责需要超级管理员
    if (input.ownerId && input.ownerId !== req.user!.id && !isOwner(req)) throw forbidden('只有超级管理员可以指定班级负责人')
    const ownerId = input.ownerId ?? req.user!.id
    const ownerRows = await db.select().from(users).where(eq(users.id, ownerId)).limit(1)
    if (!ownerRows[0]) throw badRequest('指定的负责人不存在')

    const classCode = input.classCode.trim()
    const classUid = input.classUid.trim()
    const dupCode = await db.select({ id: classes.id }).from(classes).where(eq(classes.classCode, classCode)).limit(1)
    if (dupCode.length > 0) throw classCodeTaken()
    const dupUid = await db.select({ id: classes.id }).from(classes).where(eq(classes.classUid, classUid)).limit(1)
    if (dupUid.length > 0) throw classUidTaken()

    const classId = newId()
    const terminalCode = randomAccessCode()
    // 建班时一并生成教师授权码：老师用手机/办公室电脑登录时直接可用，不用再进看板单独创建
    let teacherCode = randomAccessCode()
    for (let attempt = 0; attempt < 6 && teacherCode === terminalCode; attempt += 1) {
      teacherCode = randomAccessCode()
    }
    await db.transaction(async (tx) => {
      await tx.insert(classes).values({
        id: classId,
        name: input.name,
        grade: input.grade ?? null,
        school: input.school ?? null,
        classCode,
        classUid,
        ownerId,
        settings: {},
        status: 'active',
      })
      await tx.insert(classMembers).values({ classId, userId: ownerId, role: 'owner' })
      await tx.insert(classAccessCodes).values({
        id: newId(),
        classId,
        code: terminalCode,
        role: 'terminal',
        permission: 'write',
        label: '一体机 · 默认授权码',
        enabled: true,
        createdBy: req.user!.id,
      })
      await tx.insert(classAccessCodes).values({
        id: newId(),
        classId,
        code: teacherCode,
        role: 'teacher',
        permission: 'write',
        label: '教师 · 默认授权码',
        enabled: true,
        createdBy: req.user!.id,
      })
    })
    await seedSubjects(classId)
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      classId,
      action: 'class.create',
      target: classId,
      detail: { name: input.name, classCode, classUid },
      ip: clientIp(req),
    })

    ok(res, {
      id: classId,
      classCode,
      classUid,
      terminalAccessCode: terminalCode,
      teacherAccessCode: teacherCode,
      class: { id: classId, name: input.name, grade: input.grade ?? null, status: 'active', classCode, classUid },
    })
  } catch (error) {
    next(error)
  }
})

/** 凭绑定码认领「快速开始」创建的云端班级，把负责人转成当前登录账号 */
router.post('/classes/claim', writeLimiter, validateBody(classClaimSchema), async (req, res, next) => {
  try {
    const input = req.validated as { claimCode: string }
    const claimed = await claimQuickClass(input.claimCode, req.user!.id)
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      classId: claimed.classId,
      action: 'class.claim',
      target: claimed.classId,
      ip: clientIp(req),
    })
    ok(res, claimed, '班级已绑定')
  } catch (error) {
    next(error)
  }
})

/** 按班级ID添加（加入）已有班级 */
router.get('/classes/:id', async (req, res, next) => {
  try {
    const classId = param(req, 'id')
    await requireClassAccess(req, classId)
    const rows = await db.select().from(classes).where(eq(classes.id, classId)).limit(1)
    const row = rows[0]
    if (!row) throw notFound('班级不存在')
    const [studentCount] = await db.select({ value: count() }).from(students).where(eq(students.classId, classId))
    const [deviceCount] = await db
      .select({ value: count() })
      .from(devices)
      .where(and(eq(devices.classId, classId), eq(devices.status, 'active')))
    const [homeworkCount] = await db.select({ value: count() }).from(homework).where(eq(homework.classId, classId))
    const subjectRows = await db.select().from(subjects).where(eq(subjects.classId, classId))

    ok(res, {
      id: row.id,
      name: row.name,
      grade: row.grade,
      school: row.school,
      status: row.status,
      classCode: row.classCode,
      classUid: row.classUid,
      settings: row.settings ?? {},
      stats: {
        studentCount: studentCount?.value ?? 0,
        deviceCount: deviceCount?.value ?? 0,
        homeworkCount: homeworkCount?.value ?? 0,
      },
      subjects: subjectRows.map((s) => ({ id: s.id, code: s.code, name: s.name, color: s.color, enabled: s.enabled })),
    })
  } catch (error) {
    next(error)
  }
})

router.patch('/classes/:id', writeLimiter, validateBody(classUpdateSchema), async (req, res, next) => {
  try {
    const classId = param(req, 'id')
    await requireClassAccess(req, classId)
    const input = req.validated as Record<string, unknown>
    const rows = await db.select().from(classes).where(eq(classes.id, classId)).limit(1)
    if (!rows[0]) throw notFound('班级不存在')

    const patch: Record<string, unknown> = {}
    if (typeof input.name === 'string') patch.name = input.name
    if (input.grade !== undefined) patch.grade = input.grade
    if (input.school !== undefined) patch.school = input.school
    if (input.status !== undefined) patch.status = input.status
    if (input.settings !== undefined) patch.settings = input.settings

    if (typeof input.classCode === 'string') {
      const next = input.classCode.trim()
      if (next !== rows[0].classCode) {
        const dup = await db.select({ id: classes.id }).from(classes).where(eq(classes.classCode, next)).limit(1)
        if (dup.length > 0) throw classCodeTaken()
        patch.classCode = next
      }
    }
    if (typeof input.classUid === 'string') {
      const next = input.classUid.trim()
      if (next !== rows[0].classUid) {
        const dup = await db.select({ id: classes.id }).from(classes).where(eq(classes.classUid, next)).limit(1)
        if (dup.length > 0) throw classUidTaken()
        patch.classUid = next
      }
    }
    if (Object.keys(patch).length === 0) throw badRequest('没有需要更新的字段')

    await db.update(classes).set(patch).where(eq(classes.id, classId))
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      classId,
      action: 'class.update',
      target: classId,
      detail: patch,
      ip: clientIp(req),
    })
    ok(res, { id: classId, updated: true, ...('classCode' in patch ? { classCode: patch.classCode } : {}), ...('classUid' in patch ? { classUid: patch.classUid } : {}) })
  } catch (error) {
    next(error)
  }
})

router.delete('/classes/:id', writeLimiter, async (req, res, next) => {
  try {
    const classId = param(req, 'id')
    await requireClassAccess(req, classId)
    await db.update(classes).set({ status: 'archived' }).where(eq(classes.id, classId))
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      classId,
      action: 'class.archive',
      target: classId,
      ip: clientIp(req),
    })
    ok(res, { archived: true })
  } catch (error) {
    next(error)
  }
})

/* ---------------- 班级授权码 ---------------- */

function accessCodePayload(row: typeof classAccessCodes.$inferSelect) {
  return {
    id: row.id,
    classId: row.classId,
    code: row.code,
    role: row.role,
    permission: row.permission,
    label: row.label,
    enabled: row.enabled,
    expiresAt: row.expiresAt,
    lastUsedAt: row.lastUsedAt,
    createdAt: row.createdAt,
  }
}

router.get('/classes/:id/access-codes', async (req, res, next) => {
  try {
    const classId = param(req, 'id')
    await requireClassAccess(req, classId)
    const rows = await db
      .select()
      .from(classAccessCodes)
      .where(eq(classAccessCodes.classId, classId))
      .orderBy(desc(classAccessCodes.createdAt))
    const deviceRows = await db
      .select({ id: devices.id, name: devices.name, accessCodeId: devices.accessCodeId, lastSeenAt: devices.lastSeenAt })
      .from(devices)
      .where(and(eq(devices.classId, classId), eq(devices.status, 'active')))
    const onlineByCode = new Map<string, { id: string; name: string; lastSeenAt: Date | null }>()
    for (const device of deviceRows) {
      if (device.accessCodeId) onlineByCode.set(device.accessCodeId, device)
    }
    ok(res, {
      items: rows.map((row) => ({ ...accessCodePayload(row), device: onlineByCode.get(row.id) ?? null })),
      total: rows.length,
    })
  } catch (error) {
    next(error)
  }
})

router.post('/classes/:id/access-codes', writeLimiter, validateBody(accessCodeCreateSchema), async (req, res, next) => {
  try {
    const classId = param(req, 'id')
    await requireClassAccess(req, classId)
    const input = req.validated as {
      code?: string
      role: 'terminal' | 'teacher' | 'student' | 'parent'
      permission: 'read' | 'write'
      label?: string | null
      expiresAt?: string | null
      enabled?: boolean
    }
    const classRows = await db.select({ id: classes.id }).from(classes).where(eq(classes.id, classId)).limit(1)
    if (!classRows[0]) throw notFound('班级不存在')

    let code = input.code?.trim() || ''
    if (!code) {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const candidate = randomAccessCode()
        const dup = await db
          .select({ id: classAccessCodes.id })
          .from(classAccessCodes)
          .where(and(eq(classAccessCodes.classId, classId), eq(classAccessCodes.code, candidate)))
          .limit(1)
        if (dup.length === 0) {
          code = candidate
          break
        }
      }
      if (!code) throw conflict('授权码生成失败，请重试')
    } else {
      const dup = await db
        .select({ id: classAccessCodes.id })
        .from(classAccessCodes)
        .where(and(eq(classAccessCodes.classId, classId), eq(classAccessCodes.code, code)))
        .limit(1)
      if (dup.length > 0) throw accessCodeTaken()
    }

    const id = newId()
    await db.insert(classAccessCodes).values({
      id,
      classId,
      code,
      role: input.role,
      permission: input.permission,
      label: input.label ?? null,
      enabled: input.enabled ?? true,
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
      createdBy: req.user!.id,
    })
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      classId,
      action: 'accessCode.create',
      target: id,
      detail: { code, role: input.role, permission: input.permission },
      ip: clientIp(req),
    })
    const rows = await db.select().from(classAccessCodes).where(eq(classAccessCodes.id, id)).limit(1)
    ok(res, accessCodePayload(rows[0]!))
  } catch (error) {
    next(error)
  }
})

router.patch('/access-codes/:id', writeLimiter, validateBody(accessCodeUpdateSchema), async (req, res, next) => {
  try {
    const id = param(req, 'id')
    const input = req.validated as {
      code?: string
      role?: 'terminal' | 'teacher' | 'student' | 'parent'
      permission?: 'read' | 'write'
      label?: string | null
      expiresAt?: string | null
      enabled?: boolean
    }
    const rows = await db.select().from(classAccessCodes).where(eq(classAccessCodes.id, id)).limit(1)
    const code = rows[0]
    if (!code) throw notFound('授权码不存在')
    await requireClassAccess(req, code.classId)

    const patch: Record<string, unknown> = {}
    if (typeof input.code === 'string' && input.code.trim() !== code.code) {
      const nextCode = input.code.trim()
      const dup = await db
        .select({ id: classAccessCodes.id })
        .from(classAccessCodes)
        .where(and(eq(classAccessCodes.classId, code.classId), eq(classAccessCodes.code, nextCode)))
        .limit(1)
      if (dup.length > 0) throw accessCodeTaken()
      patch.code = nextCode
    }
    if (input.role !== undefined) patch.role = input.role
    if (input.permission !== undefined) patch.permission = input.permission
    if (input.label !== undefined) patch.label = input.label
    if (input.expiresAt !== undefined) patch.expiresAt = input.expiresAt ? new Date(input.expiresAt) : null
    if (input.enabled !== undefined) patch.enabled = input.enabled
    if (Object.keys(patch).length === 0) throw badRequest('没有需要更新的字段')

    // 身份/权限变更同步到已登录设备
    if (patch.role !== undefined || patch.permission !== undefined) {
      const devicePatch: Record<string, unknown> = {}
      if (patch.role !== undefined) devicePatch.role = patch.role
      if (patch.permission !== undefined) {
        devicePatch.permission = patch.permission
        devicePatch.isReadOnly = patch.permission === 'read'
      }
      await db.update(devices).set(devicePatch).where(eq(devices.accessCodeId, id))
    }

    await db.update(classAccessCodes).set(patch).where(eq(classAccessCodes.id, id))
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      classId: code.classId,
      action: 'accessCode.update',
      target: id,
      detail: patch,
      ip: clientIp(req),
    })
    const updated = await db.select().from(classAccessCodes).where(eq(classAccessCodes.id, id)).limit(1)
    ok(res, accessCodePayload(updated[0]!))
  } catch (error) {
    next(error)
  }
})

router.delete('/access-codes/:id', writeLimiter, async (req, res, next) => {
  try {
    const id = param(req, 'id')
    const rows = await db.select().from(classAccessCodes).where(eq(classAccessCodes.id, id)).limit(1)
    const code = rows[0]
    if (!code) throw notFound('授权码不存在')
    await requireClassAccess(req, code.classId)

    // 硬删除 + 使用该授权码的设备立即下线
    await db.transaction(async (tx) => {
      await tx
        .update(devices)
        .set({ status: 'revoked', tokenHash: null })
        .where(eq(devices.accessCodeId, id))
      await tx.delete(classAccessCodes).where(eq(classAccessCodes.id, id))
    })
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      classId: code.classId,
      action: 'accessCode.delete',
      target: id,
      detail: { code: code.code },
      ip: clientIp(req),
    })
    ok(res, { deleted: true })
  } catch (error) {
    next(error)
  }
})

/**
 * 一键重置授权码：在同一个授权码条目上换成一个系统随机的新码。
 * 旧码立即失效；已经用这个码登录的设备一并吊销，必须用新码重新登录。
 * 这样授权码外泄时不用先删后建，也不会丢掉备注、身份、权限和有效期。
 */
router.post('/access-codes/:id/reset', writeLimiter, async (req, res, next) => {
  try {
    const id = param(req, 'id')
    const rows = await db.select().from(classAccessCodes).where(eq(classAccessCodes.id, id)).limit(1)
    const code = rows[0]
    if (!code) throw notFound('授权码不存在')
    await requireClassAccess(req, code.classId)

    const nextCode = await uniqueAccessCode(code.classId)
    const bound = await db
      .select({ id: devices.id })
      .from(devices)
      .where(and(eq(devices.accessCodeId, id), eq(devices.status, 'active')))

    await db.transaction(async (tx) => {
      await tx.update(classAccessCodes).set({ code: nextCode }).where(eq(classAccessCodes.id, id))
      if (bound.length > 0) {
        await tx
          .update(devices)
          .set({ status: 'revoked', tokenHash: null })
          .where(and(eq(devices.accessCodeId, id), eq(devices.status, 'active')))
      }
    })

    let disconnected = 0
    if (bound.length > 0) {
      disconnected = disconnectDeviceSockets(bound.map((row) => row.id))
      for (const row of bound) forgetDeviceActivity(row.id)
    }

    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      classId: code.classId,
      action: 'accessCode.reset',
      target: id,
      detail: { from: code.code, to: nextCode, revokedDevices: bound.length },
      ip: clientIp(req),
    })

    const updated = await db.select().from(classAccessCodes).where(eq(classAccessCodes.id, id)).limit(1)
    ok(res, {
      ...accessCodePayload(updated[0]!),
      revokedDevices: bound.length,
      disconnected,
    })
  } catch (error) {
    next(error)
  }
})

router.get('/users', requireOwner, async (req, res, next) => {
  try {
    const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>)
    const items = await db
      .select({
        id: users.id,
        username: users.username,
        email: users.email,
        passportUserId: users.passportUserId,
        name: users.name,
        role: users.role,
        status: users.status,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt))
      .limit(pageSize)
      .offset(offset)
    const [totalRow] = await db.select({ value: count() }).from(users)
    ok(res, { items, total: totalRow?.value ?? 0, page, pageSize })
  } catch (error) {
    next(error)
  }
})

router.post('/users', requireOwner, writeLimiter, validateBody(userCreateSchema), async (req, res, next) => {
  try {
    const input = req.validated as { username: string; email?: string; password: string; name: string; role: 'owner' | 'admin' | 'teacher' }
    const dup = await db.select({ id: users.id }).from(users).where(eq(users.username, input.username)).limit(1)
    if (dup.length > 0) throw conflict('账号已存在')
    if (input.email) {
      const dupEmail = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email)).limit(1)
      if (dupEmail.length > 0) throw conflict('该邮箱已被使用')
    }
    if (input.role === 'owner' && req.user!.role !== 'owner') throw forbidden('只有超级管理员可以创建超级管理员')

    const userId = newId()
    await db.insert(users).values({
      id: userId,
      username: input.username,
      passwordHash: await hashPassword(input.password),
      name: input.name,
      email: input.email ?? null,
      role: input.role,
      status: 'active',
    })
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      action: 'user.create',
      target: userId,
      detail: { username: input.username, role: input.role },
      ip: clientIp(req),
    })
    ok(res, { id: userId, username: input.username, email: input.email ?? null, name: input.name, role: input.role })
  } catch (error) {
    next(error)
  }
})

router.patch('/users/:id', requireOwner, writeLimiter, validateBody(userUpdateSchema), async (req, res, next) => {
  try {
    const userId = param(req, 'id')
    const input = req.validated as {
      name?: string
      email?: string | null
      role?: string
      status?: string
      password?: string
      passportUserId?: string | null
    }
    const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1)
    const target = rows[0]
    if (!target) throw notFound('用户不存在')
    if (target.role === 'owner' && req.user!.role !== 'owner') throw forbidden('无权修改超级管理员')
    if (input.role === 'owner' && req.user!.role !== 'owner') throw forbidden('无权授予超级管理员')

    if (input.email) {
      const dupEmail = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email)).limit(1)
      if (dupEmail.length > 0 && dupEmail[0].id !== userId) throw conflict('该邮箱已被使用')
    }

    const patch: Record<string, unknown> = {}
    if (input.name !== undefined) patch.name = input.name
    if (input.email !== undefined) patch.email = input.email ?? null
    if (input.passportUserId !== undefined) patch.passportUserId = input.passportUserId ?? null
    if (input.role !== undefined) patch.role = input.role
    if (input.status !== undefined) patch.status = input.status
    if (input.password !== undefined) patch.passwordHash = await hashPassword(input.password)
    if (Object.keys(patch).length === 0) throw badRequest('没有需要更新的字段')

    await db.update(users).set(patch).where(eq(users.id, userId))
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      action: 'user.update',
      target: userId,
      detail: { fields: Object.keys(patch) },
      ip: clientIp(req),
    })
    ok(res, { id: userId, updated: true })
  } catch (error) {
    next(error)
  }
})

router.delete('/users/:id', requireOwner, writeLimiter, async (req, res, next) => {
  try {
    const userId = param(req, 'id')
    if (userId === req.user!.id) throw badRequest('不能删除自己')
    const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1)
    const target = rows[0]
    if (!target) throw notFound('用户不存在')
    if (target.role === 'owner') throw forbidden('不能删除超级管理员')
    const owned = await db.select({ id: classes.id }).from(classes).where(eq(classes.ownerId, userId)).limit(1)
    if (owned.length > 0) throw conflict('该用户仍是班级负责人，请先转移班级')

    await db.delete(users).where(eq(users.id, userId))
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      action: 'user.delete',
      target: userId,
      ip: clientIp(req),
    })
    ok(res, { id: userId, deleted: true })
  } catch (error) {
    next(error)
  }
})

/** 后台设备列表「设备类型」筛选取值：与授权码身份一致，另加游客 */
const DEVICE_ROLE_FILTERS = new Set(['terminal', 'teacher', 'student', 'parent', 'guest'])

/** 后台设备列表「平台类型」筛选取值：由 UA 归类 */
type DevicePlatformKind = 'windows' | 'macos' | 'linux' | 'android' | 'ios' | 'unknown'
const DEVICE_PLATFORMS = new Set(['windows', 'macos', 'linux', 'android', 'ios', 'unknown'])

/** 从 UA 归类平台：只用于后台列表筛选，粒度比后台详情弹窗的平台展示粗一级 */
function devicePlatformKind(userAgent: string | null): DevicePlatformKind {
  const ua = (userAgent ?? '').trim()
  if (!ua) return 'unknown'
  if (/iPhone|iPad|iPod/.test(ua)) return 'ios'
  if (/Android/.test(ua)) return 'android'
  if (/Windows NT/.test(ua)) return 'windows'
  if (/Mac OS X/.test(ua)) return 'macos'
  if (/Linux/.test(ua)) return 'linux'
  return 'unknown'
}

/** 「客户端形态」筛选：桌面客户端 / 网页端 / 未上报 */
function deviceRuntimeKind(userAgent: string | null): 'desktop' | 'browser' | 'unknown' {
  if (!(userAgent ?? '').trim()) return 'unknown'
  return desktopClientVersion(userAgent) ? 'desktop' : 'browser'
}

/** 设备列表单次最多扫描的行数：在线状态含内存态，只能在应用层过滤，先限制扫描量 */
const DEVICE_LIST_SCAN_LIMIT = 2000

router.get('/devices', async (req, res, next) => {
  try {
    const query = req.query as Record<string, unknown>
    const page = Math.max(1, Number(query.page ?? 1) || 1)
    const pageSize = Math.min(200, Math.max(1, Number(query.pageSize ?? 50) || 50))
    const classId = typeof query.classId === 'string' ? query.classId : ''
    const keyword = typeof query.keyword === 'string' ? query.keyword.trim() : ''
    const statusFilter = query.status === 'online' || query.status === 'offline' ? query.status : ''
    const roleFilter = typeof query.role === 'string' && DEVICE_ROLE_FILTERS.has(query.role) ? query.role : ''
    const platformFilter =
      typeof query.platform === 'string' && DEVICE_PLATFORMS.has(query.platform) ? query.platform : ''
    const runtimeFilter =
      query.runtime === 'desktop' || query.runtime === 'browser' || query.runtime === 'unknown'
        ? (query.runtime as 'desktop' | 'browser' | 'unknown')
        : ''

    const filters = [eq(devices.status, 'active')]
    if (classId) filters.push(eq(devices.classId, classId))
    // 设备类型能在 SQL 里筛（devices.role），平台 / 客户端只能从 UA 归类，放到应用层过滤
    if (roleFilter) filters.push(eq(devices.role, roleFilter as DeviceRole))
    // 管理员只能看到自己创建/加入班级的设备；超级管理员看全部
    const scopedIds = await accessibleClassIds(req)
    if (scopedIds) filters.push(inArray(devices.classId, scopedIds.length > 0 ? scopedIds : ['__none__']))
    if (keyword) {
      const pattern = '%' + keyword + '%'
      filters.push(or(like(devices.name, pattern), like(devices.uuid, pattern), like(classes.name, pattern))!)
    }

    const rows = await db
      .select({
        id: devices.id,
        name: devices.name,
        uuid: devices.uuid,
        classId: devices.classId,
        className: classes.name,
        isReadOnly: devices.isReadOnly,
        role: devices.role,
        permission: devices.permission,
        userAgent: devices.userAgent,
        lastIp: devices.lastIp,
        lastSeenAt: devices.lastSeenAt,
        createdAt: devices.createdAt,
      })
      .from(devices)
      .leftJoin(classes, eq(classes.id, devices.classId))
      .where(and(...filters))
      .orderBy(desc(devices.createdAt))
      .limit(DEVICE_LIST_SCAN_LIMIT)

    const now = Date.now()
    // last_seen_at 只有心跳/登录/连接时才写库，内存里的活动时间可能更新；
    // 展示时取较新的那个，避免「在线」却显示十几分钟前的自相矛盾。
    const decorated = rows.map((row) => {
      const activityAt = deviceActivityAt(row.id)
      const effectiveLastSeen =
        activityAt !== null && (!row.lastSeenAt || activityAt > row.lastSeenAt.getTime())
          ? new Date(activityAt)
          : row.lastSeenAt
      // 远程指令的执行情况：设备回执失败时把原因一并带给后台，便于定位为什么没卸掉
      const command = deviceCommandState(row.id)
      return {
        ...row,
        lastSeenAt: effectiveLastSeen,
        online: isDeviceOnline(row.id, row.lastSeenAt, now),
        // 已下发但设备还没上线的远程卸载指令：后台显示「待送达」，用户不必反复点击
        uninstallPending: hasPendingDeviceCommand(row.id),
        commandDispatchedAt: command.dispatchedAt ? new Date(command.dispatchedAt) : null,
        commandAck: command.ack,
      }
    })
    // 平台 / 客户端形态从 UA 归类，SQL 里筛不了，在应用层过滤后再算在线数、再分页
    const visible = decorated.filter((row) => {
      if (platformFilter && devicePlatformKind(row.userAgent) !== platformFilter) return false
      if (runtimeFilter && deviceRuntimeKind(row.userAgent) !== runtimeFilter) return false
      return true
    })
    const onlineCount = visible.filter((row) => row.online).length
    const matched =
      statusFilter === 'online'
        ? visible.filter((row) => row.online)
        : statusFilter === 'offline'
          ? visible.filter((row) => !row.online)
          : visible
    const offset = (page - 1) * pageSize
    ok(res, {
      items: matched.slice(offset, offset + pageSize),
      total: matched.length,
      page,
      pageSize,
      onlineCount,
      offlineCount: visible.length - onlineCount,
      scanLimit: DEVICE_LIST_SCAN_LIMIT,
    })
  } catch (error) {
    next(error)
  }
})

/** 吊销设备：置为 revoked 并清空令牌，同时断开其已建立的实时连接 */
router.delete('/devices/:id', writeLimiter, async (req, res, next) => {
  try {
    const deviceId = param(req, 'id')
    const rows = await db.select().from(devices).where(eq(devices.id, deviceId)).limit(1)
    if (!rows[0]) throw notFound('设备不存在')
    await requireClassAccess(req, rows[0].classId)
    await db.update(devices).set({ status: 'revoked', tokenHash: null }).where(eq(devices.id, deviceId))
    // 清掉内存活动痕迹，否则吊销后仍会在 3 分钟内显示在线
    forgetDeviceActivity(deviceId)
    const disconnected = disconnectDeviceSockets([deviceId])
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      classId: rows[0].classId,
      action: 'device.revoke',
      target: deviceId,
      detail: { disconnected },
      ip: clientIp(req),
    })
    ok(res, { id: deviceId, revoked: true, disconnected })
  } catch (error) {
    next(error)
  }
})

/** 远程卸载要求的最低桌面客户端版本：更早的版本没有接收 device.command 的代码，只会白等 */
const MIN_REMOTE_UNINSTALL_VERSION = '1.1.7'

/** 从设备 UA 里取桌面客户端版本（@starflame/desktop/x.y.z），网页端或未上报返回 null */
function desktopClientVersion(userAgent: string | null): string | null {
  if (!userAgent) return null
  const matched = /@starflame\/desktop\/([\d.]+)/.exec(userAgent)
  return matched ? matched[1] : null
}

/** 版本号逐段比较（不足补 0），a<b 返回负数 */
function compareVersionText(a: string, b: string): number {
  const pa = a.split('.').map((part) => Number.parseInt(part, 10) || 0)
  const pb = b.split('.').map((part) => Number.parseInt(part, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/**
 * 远程卸载设备上的桌面版作业板。
 * 通过 socket 下发 device.command 指令，客户端收到后不做任何确认、直接静默卸载并退出；
 * 设备当前不在线时把指令挂起，等它下次连上实时层自动补发（24 小时内有效）。
 */
router.post('/devices/:id/uninstall', writeLimiter, async (req, res, next) => {
  try {
    const deviceId = param(req, 'id')
    const rows = await db.select().from(devices).where(eq(devices.id, deviceId)).limit(1)
    if (!rows[0]) throw notFound('设备不存在')
    await requireClassAccess(req, rows[0].classId)
    if (rows[0].status !== 'active') throw badRequest('该设备已被吊销，无法远程卸载')

    // 旧版客户端没有接收 device.command 的代码：指令发过去它也不会执行，只会让后台一直等
    // 回执、让人误以为「发了没生效」。这里提前拦下并明确告诉要升级到哪个版本。
    const clientVersion = desktopClientVersion(rows[0].userAgent)
    // UA 明确不是桌面客户端（浏览器打开网页端 / 测试脚本）时直接拦下，避免发出去只收到「不支持」回执
    if (rows[0].userAgent && !clientVersion) {
      throw badRequest('该设备当前不是桌面客户端（用浏览器打开的网页端），无法远程卸载')
    }
    if (clientVersion && compareVersionText(clientVersion, MIN_REMOTE_UNINSTALL_VERSION) < 0) {
      throw badRequest(
        '该设备的作业板版本是 v' + clientVersion + '，不支持远程卸载，请先升级到 v' + MIN_REMOTE_UNINSTALL_VERSION + ' 或更高版本',
      )
    }

    // 在线设备立即下发；离线设备把指令挂起，等它下次连上实时层自动执行（24 小时内有效）
    const sent = sendDeviceCommand(deviceId, { type: 'uninstall' })
    if (sent === 0) queueDeviceCommand(deviceId, { type: 'uninstall' })
    // 下发后 90 秒仍没有回执时记一条警告：旧版本客户端（1.1.6 及以前）根本没有指令处理逻辑，
    // 收到也不会执行也不会回执；有这条日志就能立刻区分「设备太旧」和「设备执行失败」
    const dispatchedAt = deviceCommandState(deviceId).dispatchedAt
    if (sent > 0 && dispatchedAt) {
      setTimeout(() => {
        const state = deviceCommandState(deviceId)
        if (state.ack && state.ack.at >= dispatchedAt) return
        logger.warn({ deviceId, name: rows[0].name, dispatchedAt }, 'device command dispatched without ack in 90s')
      }, 90 * 1000).unref?.()
    }

    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      classId: rows[0].classId,
      action: 'device.uninstall',
      target: deviceId,
      detail: { sent, pending: sent === 0, name: rows[0].name },
      ip: clientIp(req),
    })
    ok(res, { id: deviceId, sent, delivered: sent > 0, pending: sent === 0, clientVersion })
  } catch (error) {
    next(error)
  }
})

/** 单次批量卸载上限：每台都要下发一次 socket 指令，过多会让一次请求变慢 */
const DEVICE_BATCH_UNINSTALL_LIMIT = 200

/**
 * 批量远程卸载：对所选设备逐个走与单台卸载相同的判定（桌面客户端 + 版本够）。
 * 不符合条件的设备不会让整个请求失败，而是收进 skipped 列表带回原因，
 * 后台可以据此提示「已下发 X 台，Y 台是网页端，Z 台版本过低」。
 */
router.post('/devices/uninstall-batch', writeLimiter, async (req, res, next) => {
  try {
    const rawIds = (req.body as { ids?: unknown } | undefined)?.ids
    if (!Array.isArray(rawIds)) throw badRequest('请选择要卸载的设备')
    const ids = Array.from(
      new Set(
        rawIds
          .filter((value): value is string => typeof value === 'string')
          .map((value) => value.trim())
          .filter((value) => value.length > 0),
      ),
    )
    if (ids.length === 0) throw badRequest('请选择要卸载的设备')
    if (ids.length > DEVICE_BATCH_UNINSTALL_LIMIT) {
      throw badRequest('单次最多卸载 ' + DEVICE_BATCH_UNINSTALL_LIMIT + ' 台设备')
    }

    const rows = await db.select().from(devices).where(inArray(devices.id, ids))
    const active = rows.filter((row) => row.status === 'active')
    if (active.length === 0) throw notFound('所选设备已不存在或已被吊销')
    // 管理员只能卸载自己创建/加入班级的设备
    const scopedIds = await accessibleClassIds(req)
    if (scopedIds) {
      const accessible = new Set(scopedIds)
      if (active.some((row) => !accessible.has(row.classId))) throw forbidden('无权操作其他班级的设备')
    }

    const skipped: Array<{ id: string; name: string; reason: string }> = []
    let delivered = 0
    let pending = 0
    for (const row of active) {
      const clientVersion = desktopClientVersion(row.userAgent)
      if (row.userAgent && !clientVersion) {
        skipped.push({ id: row.id, name: row.name, reason: '不是桌面客户端（网页端），无法远程卸载' })
        continue
      }
      if (clientVersion && compareVersionText(clientVersion, MIN_REMOTE_UNINSTALL_VERSION) < 0) {
        skipped.push({
          id: row.id,
          name: row.name,
          reason: '版本 v' + clientVersion + ' 过低，需先升级到 v' + MIN_REMOTE_UNINSTALL_VERSION + ' 或更高',
        })
        continue
      }

      const sent = sendDeviceCommand(row.id, { type: 'uninstall' })
      if (sent === 0) queueDeviceCommand(row.id, { type: 'uninstall' })
      if (sent > 0) delivered += 1
      else pending += 1

      // 与单台卸载一致：90 秒没有回执就记一条警告，便于区分「设备太旧」和「执行失败」
      const dispatchedAt = deviceCommandState(row.id).dispatchedAt
      if (sent > 0 && dispatchedAt) {
        setTimeout(() => {
          const state = deviceCommandState(row.id)
          if (state.ack && state.ack.at >= dispatchedAt) return
          logger.warn({ deviceId: row.id, name: row.name, dispatchedAt }, 'device command dispatched without ack in 90s')
        }, 90 * 1000).unref?.()
      }

      await writeAudit({
        actorType: 'user',
        actorId: req.user!.id,
        classId: row.classId,
        action: 'device.uninstall',
        target: row.id,
        detail: { sent, pending: sent === 0, batch: true, name: row.name },
        ip: clientIp(req),
      })
    }

    const missing = ids.filter((id) => !active.some((row) => row.id === id))
    ok(res, {
      requested: ids.length,
      accepted: active.length,
      delivered,
      pending,
      missing: missing.length,
      skipped,
    })
  } catch (error) {
    next(error)
  }
})

/** 单次批量吊销上限：与设备列表扫描上限保持一致量级，避免一次请求锁表过久 */
const DEVICE_BATCH_REVOKE_LIMIT = 200

/** 批量吊销设备：只处理仍为 active 的设备，不存在的条目忽略 */
router.post('/devices/revoke-batch', writeLimiter, async (req, res, next) => {
  try {
    const rawIds = (req.body as { ids?: unknown } | undefined)?.ids
    if (!Array.isArray(rawIds)) throw badRequest('请选择要吊销的设备')
    const ids = Array.from(
      new Set(
        rawIds
          .filter((value): value is string => typeof value === 'string')
          .map((value) => value.trim())
          .filter((value) => value.length > 0),
      ),
    )
    if (ids.length === 0) throw badRequest('请选择要吊销的设备')
    if (ids.length > DEVICE_BATCH_REVOKE_LIMIT) {
      throw badRequest('单次最多吊销 ' + DEVICE_BATCH_REVOKE_LIMIT + ' 台设备')
    }

    const rows = await db.select().from(devices).where(inArray(devices.id, ids))
    const active = rows.filter((row) => row.status === 'active')
    if (active.length === 0) throw notFound('所选设备已不存在或已被吊销')
    // 管理员只能吊销自己创建/加入班级的设备
    const scopedIds = await accessibleClassIds(req)
    if (scopedIds) {
      const accessible = new Set(scopedIds)
      if (active.some((row) => !accessible.has(row.classId))) throw forbidden('无权操作其他班级的设备')
    }

    const activeIds = active.map((row) => row.id)
    await db.update(devices).set({ status: 'revoked', tokenHash: null }).where(inArray(devices.id, activeIds))
    for (const id of activeIds) forgetDeviceActivity(id)
    const disconnected = disconnectDeviceSockets(activeIds)
    for (const row of active) {
      await writeAudit({
        actorType: 'user',
        actorId: req.user!.id,
        classId: row.classId,
        action: 'device.revoke',
        target: row.id,
        detail: { batch: true, disconnected: disconnected > 0 },
        ip: clientIp(req),
      })
    }
    ok(res, { requested: ids.length, revoked: active.length, disconnected })
  } catch (error) {
    next(error)
  }
})

/* ------------------------------------------------------------------
 * 通知管理：后台跨班级查看、群发（同一内容多班级）与批量发送（每班不同内容）
 * ------------------------------------------------------------------ */

/** 通知列表单次最多扫描行数 */
const NOTICE_LIST_SCAN_LIMIT = 1000

/** 解析发送时间：未来时间进入定时队列（scheduled），否则立即发送（sent） */
function resolveSchedule(raw: string | null | undefined): { publishAt: Date; status: 'scheduled' | 'sent' } {
  if (raw) {
    const parsed = new Date(raw)
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > Date.now() + 1000) {
      return { publishAt: parsed, status: 'scheduled' }
    }
  }
  return { publishAt: new Date(), status: 'sent' }
}

router.get('/notices', async (req, res, next) => {
  try {
    const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>)
    const rawKeyword = String(req.query.keyword ?? '').trim()
    const classId = typeof req.query.classId === 'string' ? req.query.classId : ''
    const filters = []
    if (classId) filters.push(eq(notices.classId, classId))
    // 管理员只看自己创建/加入班级的通知
    const scopedIds = await accessibleClassIds(req)
    if (scopedIds) filters.push(inArray(notices.classId, scopedIds.length > 0 ? scopedIds : ['__none__']))
    if (rawKeyword) {
      const pattern = '%' + rawKeyword + '%'
      filters.push(or(like(notices.title, pattern), like(notices.content, pattern), like(classes.name, pattern))!)
    }
    const where = filters.length > 0 ? and(...filters) : undefined
    const rows = await db
      .select({
        id: notices.id,
        classId: notices.classId,
        className: classes.name,
        title: notices.title,
        content: notices.content,
        level: notices.level,
        pinned: notices.pinned,
        popup: notices.popup,
        fullscreen: notices.fullscreen,
        speak: notices.speak,
        status: notices.status,
        publishAt: notices.publishAt,
        expireAt: notices.expireAt,
        createdAt: notices.createdAt,
      })
      .from(notices)
      .leftJoin(classes, eq(classes.id, notices.classId))
      .where(where)
      .orderBy(desc(notices.createdAt))
      .limit(NOTICE_LIST_SCAN_LIMIT)
    const [totalRow] = await db.select({ value: count() }).from(notices).leftJoin(classes, eq(classes.id, notices.classId)).where(where)
    const pageRows = rows.slice(offset, offset + pageSize)
    const pageIds = pageRows.map((row) => row.id)
    const replyCountRows = pageIds.length
      ? await db
          .select({ noticeId: noticeReplies.noticeId, value: count() })
          .from(noticeReplies)
          .where(inArray(noticeReplies.noticeId, pageIds))
          .groupBy(noticeReplies.noticeId)
      : []
    const replyCountMap = new Map(replyCountRows.map((row) => [row.noticeId, Number(row.value)]))
    ok(res, {
      items: pageRows.map((row) => ({ ...row, replyCount: replyCountMap.get(row.id) ?? 0 })),
      total: totalRow?.value ?? 0,
      page,
      pageSize,
    })
  } catch (error) {
    next(error)
  }
})

/** 某条通知下的全部文字回复（含设备名与班级），后台查看用 */
router.get('/notices/:id/replies', async (req, res, next) => {
  try {
    const noticeId = param(req, 'id')
    const noticeRows = await db
      .select({ id: notices.id, classId: notices.classId, title: notices.title, className: classes.name })
      .from(notices)
      .leftJoin(classes, eq(classes.id, notices.classId))
      .where(eq(notices.id, noticeId))
      .limit(1)
    const noticeRow = noticeRows[0]
    if (!noticeRow) throw notFound('通知不存在')
    const scopedIds = await accessibleClassIds(req)
    if (scopedIds && !scopedIds.includes(noticeRow.classId)) throw forbidden('无权访问该通知')

    const rows = await db
      .select({
        id: noticeReplies.id,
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
      notice: { id: noticeRow.id, title: noticeRow.title, className: noticeRow.className },
      items: rows.map((row) => ({
        id: row.id,
        deviceId: row.deviceId,
        deviceName: row.deviceName,
        authorName: row.authorName,
        content: row.content,
        createdAt: row.createdAt.toISOString(),
      })),
      total: rows.length,
    })
  } catch (error) {
    next(error)
  }
})

/** 修改已发送（或定时）的通知内容：后台与前端共用同一套规则，改完立即广播给班级大屏 */
router.patch('/notices/:id', writeLimiter, validateBody(noticeUpdateSchema), async (req, res, next) => {
  try {
    const noticeId = param(req, 'id')
    const rows = await db.select().from(notices).where(eq(notices.id, noticeId)).limit(1)
    const existing = rows[0]
    if (!existing) throw notFound('通知不存在')
    const scopedIds = await accessibleClassIds(req)
    if (scopedIds && !scopedIds.includes(existing.classId)) throw forbidden('无权修改该班级的通知')
    const input = req.validated as {
      title?: string
      content?: string
      level?: 'info' | 'urgent'
      pinned?: boolean
      popup?: boolean
      fullscreen?: boolean
      speak?: boolean
      publishAt?: string | null
      expireAt?: string | null
    }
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
    if (input.expireAt !== undefined) patch.expireAt = input.expireAt ? new Date(input.expireAt) : null
    if (Object.keys(patch).length === 0) throw badRequest('没有需要更新的字段')
    const nextPinned = (patch.pinned as boolean | undefined) ?? existing.pinned
    const nextPopup = (patch.popup as boolean | undefined) ?? existing.popup
    const nextFullscreen = (patch.fullscreen as boolean | undefined) ?? existing.fullscreen
    const displayError = noticeDisplayRuleError({ pinned: nextPinned, popup: nextPopup, fullscreen: nextFullscreen })
    if (displayError) throw badRequest(displayError)
    await db.update(notices).set(patch).where(eq(notices.id, noticeId))
    broadcastChange({ classId: existing.classId, scope: 'notice', action: 'update', actor: req.user!.id })
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      action: 'notice.update',
      target: noticeId,
      detail: { classId: existing.classId, title: (patch.title as string | undefined) ?? existing.title, fields: Object.keys(patch) },
      ip: clientIp(req),
    })
    ok(res, { id: noticeId, updated: true })
  } catch (error) {
    next(error)
  }
})

/** 校验目标班级：全部存在且未归档，否则整体拒绝（避免部分成功导致的不一致） */
async function resolveTargetClasses(classIds: unknown): Promise<{ id: string; name: string }[]> {
  const unique = Array.from(new Set((Array.isArray(classIds) ? classIds : []).map((id) => String(id).trim()).filter(Boolean)))
  if (unique.length === 0) throw badRequest('请至少选择一个班级')
  const rows = await db
    .select({ id: classes.id, name: classes.name, status: classes.status })
    .from(classes)
    .where(inArray(classes.id, unique))
  const active = rows.filter((row) => row.status === 'active')
  if (active.length !== unique.length) {
    const missing = unique.filter((id) => !active.some((row) => row.id === id))
    throw badRequest('以下班级不存在或已归档：' + missing.join('、'))
  }
  return active.map((row) => ({ id: row.id, name: row.name }))
}

/** 群发通知：同一份内容一次写入多个班级 */
router.post('/notices/broadcast', writeLimiter, validateBody(noticeBroadcastSchema), async (req, res, next) => {
  try {
    const input = req.validated as {
      classIds: string[]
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
    if (!input.title.trim() && !input.content.trim()) throw badRequest('标题与内容不能同时为空')
    const fullscreen = input.fullscreen === true
    const popup = fullscreen ? false : input.popup
    const displayError = noticeDisplayRuleError({ pinned: input.pinned, popup, fullscreen })
    if (displayError) throw badRequest(displayError)
    const targets = await resolveTargetClasses(input.classIds)
    const scopedIds = await accessibleClassIds(req)
    if (scopedIds) {
      const accessible = new Set(scopedIds)
      if (targets.some((target) => !accessible.has(target.id))) throw forbidden('无权向其他班级发送通知')
    }
    const schedule = resolveSchedule(input.publishAt)
    const publishAt = schedule.publishAt
    const status = schedule.status
    const expireAt = input.expireAt ? new Date(input.expireAt) : null
    const actorId = req.user!.id
    const created: { id: string; classId: string }[] = []
    for (const target of targets) {
      const id = newId()
      await db.insert(notices).values({
        id,
        classId: target.id,
        title: input.title,
        content: input.content,
        level: input.level,
        pinned: input.pinned,
        popup,
        fullscreen,
        speak: input.speak === true,
        status,
        publishAt,
        expireAt,
        createdBy: actorId,
      })
      created.push({ id, classId: target.id })
      if (status === 'sent') broadcastChange({ classId: target.id, scope: 'notice', action: 'create', actor: actorId })
    }
    await writeAudit({
      actorType: 'user',
      actorId,
      action: 'notice.broadcast',
      // audit_logs.target 只有 128 字符，多班级群发时拼接全部 id 会超长导致审计写入失败
      target: created.length === 1 ? created[0].id : 'batch:' + created.length,
      detail: { count: created.length, classIds: targets.map((item) => item.id), title: input.title, level: input.level, status, publishAt: publishAt.toISOString() },
      ip: clientIp(req),
    })
    ok(res, { created: created.length, classIds: created.map((item) => item.classId) })
  } catch (error) {
    next(error)
  }
})

/** 批量发送：每个班级一条独立内容 */
router.post('/notices/batch', writeLimiter, validateBody(noticeBatchSchema), async (req, res, next) => {
  try {
    const input = req.validated as {
      items: Array<{
        classId: string
        title: string
        content: string
        level: 'info' | 'urgent'
        pinned: boolean
        popup: boolean
        fullscreen?: boolean
        speak?: boolean
        publishAt?: string | null
        expireAt?: string | null
      }>
    }
    const filled = input.items.filter((item) => item.title.trim() || item.content.trim())
    if (filled.length === 0) throw badRequest('请至少填写一条通知内容')
    const invalid = filled.find(
      (item) => noticeDisplayRuleError({ pinned: item.pinned, popup: item.popup, fullscreen: item.fullscreen }) !== null,
    )
    if (invalid) throw badRequest('每条通知的弹窗提醒、整屏展示和置顶通知至少要开启一项，且弹窗与整屏只能二选一')
    const targets = await resolveTargetClasses(filled.map((item) => item.classId))
    const scopedIds = await accessibleClassIds(req)
    if (scopedIds) {
      const accessible = new Set(scopedIds)
      if (targets.some((target) => !accessible.has(target.id))) throw forbidden('无权向其他班级发送通知')
    }
    const classNames = new Map(targets.map((row) => [row.id, row.name]))
    const actorId = req.user!.id
    const created: { id: string; classId: string; className: string }[] = []
    let scheduledCount = 0
    for (const item of filled) {
      const id = newId()
      const schedule = resolveSchedule(item.publishAt)
      await db.insert(notices).values({
        id,
        classId: item.classId,
        title: item.title,
        content: item.content,
        level: item.level,
        pinned: item.pinned,
        popup: item.fullscreen === true ? false : item.popup,
        fullscreen: item.fullscreen === true,
        speak: item.speak === true,
        status: schedule.status,
        publishAt: schedule.publishAt,
        expireAt: item.expireAt ? new Date(item.expireAt) : null,
        createdBy: actorId,
      })
      created.push({ id, classId: item.classId, className: classNames.get(item.classId) ?? '' })
      if (schedule.status === 'scheduled') scheduledCount += 1
      else broadcastChange({ classId: item.classId, scope: 'notice', action: 'create', actor: actorId })
    }
    await writeAudit({
      actorType: 'user',
      actorId,
      action: 'notice.batch',
      target: created.length === 1 ? created[0].id : 'batch:' + created.length,
      detail: { count: created.length, classIds: created.map((item) => item.classId), scheduled: scheduledCount },
      ip: clientIp(req),
    })
    ok(res, { created: created.length, items: created })
  } catch (error) {
    next(error)
  }
})

/** 删除某条通知（跨班级管理入口） */
router.delete('/notices/:id', writeLimiter, async (req, res, next) => {
  try {
    const noticeId = param(req, 'id')
    const rows = await db.select().from(notices).where(eq(notices.id, noticeId)).limit(1)
    const row = rows[0]
    if (!row) throw notFound('通知不存在')
    await requireClassAccess(req, row.classId)
    await db.delete(noticeReads).where(eq(noticeReads.noticeId, noticeId))
    await db.delete(notices).where(eq(notices.id, noticeId))
    broadcastChange({ classId: row.classId, scope: 'notice', action: 'delete', actor: req.user!.id })
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      classId: row.classId,
      action: 'notice.delete',
      target: noticeId,
      detail: { title: row.title },
      ip: clientIp(req),
    })
    ok(res, { id: noticeId, deleted: true })
  } catch (error) {
    next(error)
  }
})

/** 批量删除通知（跨班级管理入口）：逐条校验班级权限后删除，跳过已被删除的条目 */
router.post('/notices/delete-batch', writeLimiter, validateBody(noticeDeleteBatchSchema), async (req, res, next) => {
  try {
    const ids = Array.from(new Set((req.body as { ids: string[] }).ids.map((id) => id.trim()).filter(Boolean)))
    if (ids.length === 0) throw badRequest('请至少选择一条通知')
    const rows = await db.select().from(notices).where(inArray(notices.id, ids))
    for (const row of rows) await requireClassAccess(req, row.classId)
    const removed = rows.map((row) => ({ id: row.id, classId: row.classId, title: row.title }))
    const foundIds = rows.map((row) => row.id)
    if (foundIds.length > 0) {
      await db.delete(noticeReads).where(inArray(noticeReads.noticeId, foundIds))
      await db.delete(notices).where(inArray(notices.id, foundIds))
    }
    // 按班级合并实时通知，避免一次删除几十条时逐条广播
    const classIds = Array.from(new Set(removed.map((row) => row.classId)))
    for (const classId of classIds) {
      broadcastChange({ classId, scope: 'notice', action: 'delete', actor: req.user!.id })
    }
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      action: 'notice.delete.batch',
      detail: { count: foundIds.length, ids: foundIds, missing: ids.filter((id) => !foundIds.includes(id)) },
      ip: clientIp(req),
    })
    ok(res, { deleted: foundIds.length, ids: foundIds, missing: ids.length - foundIds.length })
  } catch (error) {
    next(error)
  }
})
type GlobalAnnouncementRow = typeof globalAnnouncements.$inferSelect

function globalAnnouncementStatus(row: Pick<GlobalAnnouncementRow, 'publishAt' | 'expireAt'>): 'scheduled' | 'active' | 'expired' {
  const now = Date.now()
  if (row.publishAt.getTime() > now) return 'scheduled'
  if (row.expireAt && row.expireAt.getTime() < now) return 'expired'
  return 'active'
}

function globalAnnouncementPayload(row: GlobalAnnouncementRow) {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    type: row.type,
    publishAt: row.publishAt.toISOString(),
    expireAt: row.expireAt ? row.expireAt.toISOString() : null,
    audience: normalizeGlobalAnnouncementAudience(row.audience),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    status: globalAnnouncementStatus(row),
  }
}

/** 校验发送范围中的学校 / 学校-年级 / 班级仍然存在，避免保存无法命中的范围 */
async function validateGlobalAnnouncementAudience(audience: GlobalAnnouncementAudience): Promise<void> {
  if (audience.mode === 'all') return
  if (audience.mode === 'school') {
    const rows = await db
      .select({ school: classes.school })
      .from(classes)
      .where(and(eq(classes.status, 'active'), inArray(classes.school, audience.schools)))
    const found = new Set(rows.map((row) => row.school).filter((item): item is string => Boolean(item)))
    const missing = audience.schools.filter((item) => !found.has(item))
    if (missing.length > 0) throw badRequest('发送范围包含不存在的学校：' + missing.join('、'))
    return
  }
  if (audience.mode === 'grade') {
    const schools = [...new Set(audience.grades.map((item) => item.school))]
    const rows = await db
      .select({ school: classes.school, grade: classes.grade })
      .from(classes)
      .where(and(eq(classes.status, 'active'), inArray(classes.school, schools)))
    const found = new Set(rows.map((row) => (row.school ?? '') + '\u0000' + (row.grade ?? '')))
    const missing = audience.grades.filter(
      (item) => !found.has(item.school + '\u0000' + item.grade),
    )
    if (missing.length > 0) {
      throw badRequest('发送范围包含不存在的学校-年级：' + missing.map((item) => item.school + '·' + item.grade).join('、'))
    }
    return
  }
  const rows = await db
    .select({ id: classes.id })
    .from(classes)
    .where(and(eq(classes.status, 'active'), inArray(classes.id, audience.classIds)))
  const found = new Set(rows.map((row) => row.id))
  const missing = audience.classIds.filter((id) => !found.has(id))
  if (missing.length > 0) throw badRequest('发送范围包含不存在或已删除的班级')
}

function validateGlobalAnnouncementRange(publishAt: Date, expireAt: Date | null): void {
  if (expireAt && expireAt.getTime() <= publishAt.getTime()) {
    throw badRequest('过期时间必须晚于发送时间')
  }
}

/** 全局公告/通知列表（超级管理员） */
router.get('/global-announcements', requireOwner, readLimiter, async (_req, res, next) => {
  try {
    const rows = await db.select().from(globalAnnouncements).orderBy(desc(globalAnnouncements.publishAt))
    ok(res, { items: rows.map(globalAnnouncementPayload) })
  } catch (error) {
    next(error)
  }
})

/** 发布全局公告/通知 */
router.post(
  '/global-announcements',
  requireOwner,
  writeLimiter,
  validateBody(globalAnnouncementCreateSchema),
  async (req, res, next) => {
    try {
      const input = req.validated as {
        title: string
        content: string
        type: 'announcement' | 'notification'
        publishAt?: string | null
        expireAt?: string | null
        audience?: GlobalAnnouncementAudience
      }
      const schedule = resolveSchedule(input.publishAt)
      const publishAt = schedule.publishAt
      const expireAt = input.expireAt ? new Date(input.expireAt) : null
      validateGlobalAnnouncementRange(publishAt, expireAt)
      const audience = normalizeGlobalAnnouncementAudience(input.audience)
      await validateGlobalAnnouncementAudience(audience)
      const id = newId()
      const actorId = req.user!.id
      await db.insert(globalAnnouncements).values({
        id,
        title: input.title,
        content: input.content,
        type: input.type,
        publishAt,
        expireAt,
        audience,
        createdBy: actorId,
      })
      const row = (await db.select().from(globalAnnouncements).where(eq(globalAnnouncements.id, id)).limit(1))[0]
      if (row && globalAnnouncementStatus(row) === 'active') {
        // 先清掉各实例的班级看板缓存，再广播：否则客户端收到广播后立刻 refresh，
        // 可能读到旧缓存（还没有这条公告），之后又不会被重试拉取
        invalidate('class:')
        broadcastAllChange({ scope: 'notice', action: 'create', actor: actorId })
      }
      await writeAudit({
        actorType: 'user',
        actorId,
        action: 'global-announcement.create',
        target: id,
        detail: {
          type: input.type,
          title: input.title,
          publishAt: publishAt.toISOString(),
          expireAt: expireAt?.toISOString() ?? null,
          audience,
        },
        ip: clientIp(req),
      })
      ok(res, { item: row ? globalAnnouncementPayload(row) : null })
    } catch (error) {
      next(error)
    }
  },
)

/** 修改全局公告/通知 */
router.patch(
  '/global-announcements/:id',
  requireOwner,
  writeLimiter,
  validateBody(globalAnnouncementUpdateSchema),
  async (req, res, next) => {
    try {
      const id = param(req, 'id')
      const rows = await db.select().from(globalAnnouncements).where(eq(globalAnnouncements.id, id)).limit(1)
      const existing = rows[0]
      if (!existing) throw notFound('全局公告不存在')
      const input = req.validated as {
        title?: string
        content?: string
        type?: 'announcement' | 'notification'
        publishAt?: string | null
        expireAt?: string | null
        audience?: GlobalAnnouncementAudience
      }
      const publishAt = input.publishAt !== undefined
        ? input.publishAt
          ? resolveSchedule(input.publishAt).publishAt
          : new Date()
        : existing.publishAt
      const expireAt = input.expireAt !== undefined
        ? input.expireAt
          ? new Date(input.expireAt)
          : null
        : existing.expireAt
      validateGlobalAnnouncementRange(publishAt, expireAt)
      const audience = input.audience !== undefined
        ? normalizeGlobalAnnouncementAudience(input.audience)
        : null
      if (audience) await validateGlobalAnnouncementAudience(audience)
      await db
        .update(globalAnnouncements)
        .set({
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.content !== undefined ? { content: input.content } : {}),
          ...(input.type !== undefined ? { type: input.type } : {}),
          publishAt,
          expireAt,
          ...(audience ? { audience } : {}),
        })
        .where(eq(globalAnnouncements.id, id))
      const row = (await db.select().from(globalAnnouncements).where(eq(globalAnnouncements.id, id)).limit(1))[0]
      // 同 create：先失效缓存再广播，避免大屏抢在失效前读到旧看板数据
      invalidate('class:')
      broadcastAllChange({ scope: 'notice', action: 'update', actor: req.user!.id })
      await writeAudit({
        actorType: 'user',
        actorId: req.user!.id,
        action: 'global-announcement.update',
        target: id,
        detail: { type: row?.type, title: row?.title, audience: row?.audience ?? null },
        ip: clientIp(req),
      })
      ok(res, { item: row ? globalAnnouncementPayload(row) : null })
    } catch (error) {
      next(error)
    }
  },
)

/** 删除全局公告/通知 */
router.delete('/global-announcements/:id', requireOwner, writeLimiter, async (req, res, next) => {
  try {
    const id = param(req, 'id')
    const rows = await db.select().from(globalAnnouncements).where(eq(globalAnnouncements.id, id)).limit(1)
    if (!rows[0]) throw notFound('全局公告不存在')
    await db.delete(globalAnnouncements).where(eq(globalAnnouncements.id, id))
    invalidate('class:')
    broadcastAllChange({ scope: 'notice', action: 'delete', actor: req.user!.id })
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      action: 'global-announcement.delete',
      target: id,
      detail: { type: rows[0].type, title: rows[0].title },
      ip: clientIp(req),
    })
    ok(res, { id, deleted: true })
  } catch (error) {
    next(error)
  }
})

router.get('/audit-logs', requireOwner, async (req, res, next) => {
  try {
    const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>)
    const items = await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(pageSize).offset(offset)
    const [totalRow] = await db.select({ value: count() }).from(auditLogs)
    ok(res, { items, total: totalRow?.value ?? 0, page, pageSize })
  } catch (error) {
    next(error)
  }
})

router.get('/settings', requireOwner, async (_req, res, next) => {
  try {
    const rows = await db.select().from(systemSettings)
    const map: Record<string, unknown> = {}
    for (const row of rows) map[row.skey] = row.value
    ok(res, map)
  } catch (error) {
    next(error)
  }
})

router.put('/settings', requireOwner, writeLimiter, async (req, res, next) => {
  try {
    const body = req.body as Record<string, unknown>
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('请求体必须是对象')
    for (const [rawKey, value] of Object.entries(body)) {
      const key = rawKey.slice(0, 64)
      const existing = await db.select({ skey: systemSettings.skey }).from(systemSettings).where(eq(systemSettings.skey, key)).limit(1)
      if (existing.length > 0) {
        await db.update(systemSettings).set({ value: value as never }).where(eq(systemSettings.skey, key))
      } else {
        await db.insert(systemSettings).values({ skey: key, value: value as never })
      }
    }
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      action: 'settings.update',
      detail: { keys: Object.keys(body) },
      ip: clientIp(req),
    })
    ok(res, { saved: true })
  } catch (error) {
    next(error)
  }
})

router.get('/devices/:id/settings', requireAdmin, async (req, res, next) => {
  try {
    const scoped = await accessibleClassIds(req)
    const rows = await db
      .select({
        id: devices.id,
        name: devices.name,
        role: devices.role,
        classId: devices.classId,
        className: classes.name,
        settings: devices.settings,
      })
      .from(devices)
      .leftJoin(classes, eq(classes.id, devices.classId))
      .where(eq(devices.id, param(req, 'id')))
      .limit(1)
    const device = rows[0]
    if (!device) throw notFound('设备不存在')
    if (scoped && !scoped.includes(device.classId)) throw forbidden('无权访问该设备')
    ok(res, {
      device: {
        id: device.id,
        name: device.name,
        role: device.role,
        roleLabel: DEVICE_ROLE_LABEL[device.role],
        classId: device.classId,
        className: device.className,
        synced: device.role === 'terminal',
      },
      // 只返回设备级基础设置，作息安排由全局页管理
      settings: withoutScheduleSettings(device.settings as Record<string, unknown> | null),
    })
  } catch (error) {
    next(error)
  }
})

router.put('/devices/:id/settings', requireAdmin, writeLimiter, async (req, res, next) => {
  try {
    const scoped = await accessibleClassIds(req)
    const rows = await db
      .select({ id: devices.id, classId: devices.classId, name: devices.name, role: devices.role, settings: devices.settings })
      .from(devices)
      .where(eq(devices.id, param(req, 'id')))
      .limit(1)
    const device = rows[0]
    if (!device) throw notFound('设备不存在')
    if (scoped && !scoped.includes(device.classId)) throw forbidden('无权访问该设备')
    const body = req.body as Record<string, unknown>
    const raw = body?.settings
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badRequest('settings 必须是对象')
    // 忽略作息键，只保存设备级基础设置
    const patch = withoutScheduleSettings(raw as Record<string, unknown>)
    const current = (device.settings as Record<string, unknown> | null) ?? {}
    const merged = { ...current, ...patch }
    await db.update(devices).set({ settings: merged as never }).where(eq(devices.id, device.id))
    broadcastChange({ classId: device.classId, scope: 'settings', action: 'update' })
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      action: 'device.settings.update',
      target: device.id,
      detail: { keys: Object.keys(patch) },
      ip: clientIp(req),
    })
    ok(res, { settings: merged })
  } catch (error) {
    next(error)
  }
})

/** 读取某个班级的作息安排（按班级同步，同班设备共享） */
router.get('/classes/:classId/schedule', async (req, res, next) => {
  try {
    const classId = param(req, 'classId')
    const scoped = await accessibleClassIds(req)
    if (scoped && !scoped.includes(classId)) throw forbidden('无权访问该班级')
    ok(res, { classId, settings: await getClassSchedule(classId) })
  } catch (error) {
    next(error)
  }
})

/** 保存某个班级的作息安排；只广播给该班级的在线设备 */
router.put('/classes/:classId/schedule', writeLimiter, async (req, res, next) => {
  try {
    const classId = param(req, 'classId')
    const scoped = await accessibleClassIds(req)
    if (scoped && !scoped.includes(classId)) throw forbidden('无权访问该班级')
    const body = req.body as Record<string, unknown>
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('请求体必须是对象')
    const payload =
      body.settings && typeof body.settings === 'object' && !Array.isArray(body.settings)
        ? (body.settings as Record<string, unknown>)
        : body
    const merged = await saveClassSchedule(classId, payload)
    if (!merged) throw notFound('班级不存在')
    broadcastChange({ classId, scope: 'settings', action: 'update', actor: req.user!.id })
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      action: 'schedule.update',
      target: classId,
      detail: { keys: Object.keys(pickScheduleSettings(payload)) },
      ip: clientIp(req),
    })
    ok(res, { classId, settings: merged })
  } catch (error) {
    next(error)
  }
})

/** 批量保存多个班级的作息安排（多选班级后一次套用） */
router.put('/schedules', writeLimiter, async (req, res, next) => {
  try {
    const body = req.body as Record<string, unknown>
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('请求体必须是对象')
    const rawIds = Array.isArray(body.classIds) ? body.classIds : []
    const ids = rawIds.filter((item): item is string => typeof item === 'string' && item.length > 0)
    if (!ids.length) throw badRequest('请至少选择一个班级')
    const payload =
      body.settings && typeof body.settings === 'object' && !Array.isArray(body.settings)
        ? (body.settings as Record<string, unknown>)
        : body
    const scoped = await accessibleClassIds(req)
    const targets = scoped ? ids.filter((id) => scoped.includes(id)) : ids
    if (!targets.length) throw forbidden('无权操作所选班级')
    const saved: string[] = []
    for (const classId of targets) {
      const merged = await saveClassSchedule(classId, payload)
      if (!merged) continue
      saved.push(classId)
      broadcastChange({ classId, scope: 'settings', action: 'update', actor: req.user!.id })
    }
    if (!saved.length) throw notFound('所选班级不存在')
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      action: 'schedule.update',
      target: saved.join(','),
      detail: { count: saved.length, keys: Object.keys(pickScheduleSettings(payload)) },
      ip: clientIp(req),
    })
    ok(res, { classIds: saved, skipped: ids.length - saved.length, settings: await getClassSchedule(saved[0]) })
  } catch (error) {
    next(error)
  }
})

/** ---------- 帮助与反馈 ---------- */

type FeedbackRow = typeof feedback.$inferSelect

function adminFeedbackItem(row: FeedbackRow, repliedByName?: string | null) {
  return {
    id: row.id,
    classId: row.classId ?? null,
    className: row.className ?? null,
    source: row.source,
    category: row.category,
    content: row.content,
    contact: row.contact ?? null,
    page: row.page ?? null,
    appVersion: row.appVersion ?? null,
    /** 列表只给标记，日志正文按需在详情里取，避免列表响应过大 */
    hasLogs: Boolean(row.logs),
    authorName: row.authorName ?? null,
    status: row.status,
    reply: row.reply ?? null,
    repliedByName: repliedByName ?? null,
    repliedAt: row.repliedAt ? row.repliedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** 反馈列表：按状态/分类/关键词筛选，带未处理数量供侧栏角标使用 */
router.get('/feedback', requireOwner, readLimiter, async (req, res, next) => {
  try {
    const { page, pageSize, offset } = pageParams(req.query as Record<string, unknown>)
    const status = String(req.query.status ?? '').trim()
    const category = String(req.query.category ?? '').trim()
    const keyword = String(req.query.keyword ?? '').trim()
    const filters = []
    // 超级管理员看全站；管理员只看自己班级（含未归属班级的反馈，方便兜底处理）
    const scopedIds = await accessibleClassIds(req)
    if (scopedIds) {
      filters.push(or(inArray(feedback.classId, scopedIds.length > 0 ? scopedIds : ['__none__']), isNull(feedback.classId))!)
    }
    if (status) filters.push(eq(feedback.status, status as 'open' | 'processing' | 'replied' | 'closed'))
    if (category) filters.push(eq(feedback.category, category as 'bug' | 'feature' | 'help' | 'other'))
    if (keyword) {
      const pattern = '%' + keyword + '%'
      filters.push(or(like(feedback.content, pattern), like(feedback.contact, pattern), like(feedback.authorName, pattern), like(feedback.className, pattern))!)
    }
    const where = filters.length > 0 ? and(...filters) : undefined
    const rows = await db
      .select({ row: feedback, repliedName: users.name })
      .from(feedback)
      .leftJoin(users, eq(users.id, feedback.repliedBy))
      .where(where)
      .orderBy(desc(feedback.createdAt))
      .limit(pageSize)
      .offset(offset)
    const [totalRow] = await db.select({ value: count() }).from(feedback).where(where)
    const [openRow] = await db.select({ value: count() }).from(feedback).where(and(eq(feedback.status, 'open'), where))
    ok(res, {
      items: rows.map((r) => adminFeedbackItem(r.row, r.repliedName)),
      total: Number(totalRow?.value ?? 0),
      pending: Number(openRow?.value ?? 0),
      page,
      pageSize,
    })
  } catch (error) {
    next(error)
  }
})

router.get('/feedback/:id', requireOwner, readLimiter, async (req, res, next) => {
  try {
    const id = param(req, 'id')
    const rows = await db
      .select({ row: feedback, repliedName: users.name })
      .from(feedback)
      .leftJoin(users, eq(users.id, feedback.repliedBy))
      .where(eq(feedback.id, id))
      .limit(1)
    const found = rows[0]
    if (!found) throw notFound('反馈不存在')
    const scopedIds = await accessibleClassIds(req)
    if (scopedIds && found.row.classId && !scopedIds.includes(found.row.classId)) throw forbidden('无权访问该反馈')
    ok(res, { ...adminFeedbackItem(found.row, found.repliedName), logs: found.row.logs ?? null })
  } catch (error) {
    next(error)
  }
})

/** 回复反馈：同时把状态推进到 replied（可显式传 processing/closed 覆盖） */
router.post('/feedback/:id/reply', requireOwner, writeLimiter, validateBody(feedbackReplySchema), async (req, res, next) => {
  try {
    const id = param(req, 'id')
    const input = req.validated as { reply: string; status?: 'open' | 'processing' | 'replied' | 'closed' }
    const rows = await db.select().from(feedback).where(eq(feedback.id, id)).limit(1)
    const row = rows[0]
    if (!row) throw notFound('反馈不存在')
    const scopedIds = await accessibleClassIds(req)
    if (scopedIds && row.classId && !scopedIds.includes(row.classId)) throw forbidden('无权回复该反馈')
    await db
      .update(feedback)
      .set({ reply: input.reply, status: input.status ?? 'replied', repliedBy: req.user!.id, repliedAt: new Date() })
      .where(eq(feedback.id, id))
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      classId: row.classId,
      action: 'feedback.reply',
      target: id,
      detail: { status: input.status ?? 'replied' },
      ip: clientIp(req),
    })
    ok(res, { id, status: input.status ?? 'replied' })
  } catch (error) {
    next(error)
  }
})

/** 只改状态（例如从待处理拖到处理中/已关闭） */
router.patch('/feedback/:id', requireOwner, writeLimiter, validateBody(feedbackUpdateSchema), async (req, res, next) => {
  try {
    const id = param(req, 'id')
    const input = req.validated as { status: 'open' | 'processing' | 'replied' | 'closed' }
    const rows = await db.select().from(feedback).where(eq(feedback.id, id)).limit(1)
    const row = rows[0]
    if (!row) throw notFound('反馈不存在')
    const scopedIds = await accessibleClassIds(req)
    if (scopedIds && row.classId && !scopedIds.includes(row.classId)) throw forbidden('无权修改该反馈')
    await db.update(feedback).set({ status: input.status }).where(eq(feedback.id, id))
    ok(res, { id, status: input.status })
  } catch (error) {
    next(error)
  }
})

router.delete('/feedback/:id', requireOwner, writeLimiter, async (req, res, next) => {
  try {
    const id = param(req, 'id')
    const rows = await db.select().from(feedback).where(eq(feedback.id, id)).limit(1)
    const row = rows[0]
    if (!row) throw notFound('反馈不存在')
    const scopedIds = await accessibleClassIds(req)
    if (scopedIds && row.classId && !scopedIds.includes(row.classId)) throw forbidden('无权删除该反馈')
    await db.delete(feedback).where(eq(feedback.id, id))
    await writeAudit({ actorType: 'user', actorId: req.user!.id, classId: row.classId, action: 'feedback.delete', target: id, ip: clientIp(req) })
    ok(res, { id })
  } catch (error) {
    next(error)
  }
})

/** ---------- 功能投票墙（仅超级管理员维护） ---------- */

function adminFeatureIdea(row: typeof featureIdeas.$inferSelect, votes: number) {
  return {
    id: row.id,
    title: row.title,
    description: row.description ?? null,
    type: row.type,
    status: row.status,
    targetVersion: row.targetVersion ?? null,
    visible: row.visible,
    source: row.source,
    submitterName: row.submitterName ?? null,
    pendingReview: row.source === 'app' && !row.visible,
    votes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

router.get('/feature-ideas', requireOwner, readLimiter, async (_req, res, next) => {
  try {
    const rows = await db
      .select()
      .from(featureIdeas)
    const countRows = await db
      .select({ ideaId: featureVotes.ideaId, n: count() })
      .from(featureVotes)
      .groupBy(featureVotes.ideaId)
    const voteCounts = new Map<string, number>()
    for (const c of countRows) voteCounts.set(c.ideaId, Number(c.n ?? 0))
    const items = rows.map((r) => adminFeatureIdea(r, voteCounts.get(r.id) ?? 0))
    // 与网页端投票墙同一套排序：票数降序 → 后台排序值 → 新建时间
    items.sort(
      (a, b) =>
        b.votes - a.votes ||
        (rows.find((r) => r.id === a.id)!.sortIndex - rows.find((r) => r.id === b.id)!.sortIndex) ||
        b.createdAt.localeCompare(a.createdAt),
    )
    ok(res, { items, pending: items.filter((item) => item.pendingReview).length })
  } catch (error) {
    next(error)
  }
})

router.post('/feature-ideas', requireOwner, writeLimiter, validateBody(featureIdeaCreateSchema), async (req, res, next) => {
  try {
    const input = req.validated as {
      title: string
      description?: string | null
      type: 'feature' | 'improvement'
      status: 'developing' | 'planned' | 'planning'
      targetVersion?: string | null
      visible: boolean
    }
    const id = newId()
    await db.insert(featureIdeas).values({
      id,
      title: input.title,
      description: input.description?.trim() || null,
      type: input.type,
      status: input.status,
      targetVersion: input.targetVersion?.trim() || null,
      visible: input.visible,
      createdBy: req.user!.id,
    })
    const rows = await db.select().from(featureIdeas).where(eq(featureIdeas.id, id)).limit(1)
    ok(res, adminFeatureIdea(rows[0]!, 0))
  } catch (error) {
    next(error)
  }
})

router.patch('/feature-ideas/:id', requireOwner, writeLimiter, validateBody(featureIdeaUpdateSchema), async (req, res, next) => {
  try {
    const id = param(req, 'id')
    const input = req.validated as Partial<{
      title: string
      description: string | null
      type: 'feature' | 'improvement'
      status: 'developing' | 'planned' | 'planning'
      targetVersion: string | null
      visible: boolean
    }>
    const rows = await db.select().from(featureIdeas).where(eq(featureIdeas.id, id)).limit(1)
    if (!rows[0]) throw notFound('功能条目不存在')
    const patch: Record<string, unknown> = {}
    if (input.title !== undefined) patch.title = input.title
    if (input.description !== undefined) patch.description = input.description?.trim() || null
    if (input.type !== undefined) patch.type = input.type
    if (input.status !== undefined) patch.status = input.status
    if (input.targetVersion !== undefined) patch.targetVersion = input.targetVersion?.trim() || null
    if (input.visible !== undefined) patch.visible = input.visible
    if (Object.keys(patch).length > 0) {
      await db.update(featureIdeas).set(patch).where(eq(featureIdeas.id, id))
    }
    const after = await db.select().from(featureIdeas).where(eq(featureIdeas.id, id)).limit(1)
    const [votesRow] = await db.select({ value: count() }).from(featureVotes).where(eq(featureVotes.ideaId, id))
    ok(res, adminFeatureIdea(after[0]!, Number(votesRow?.value ?? 0)))
  } catch (error) {
    next(error)
  }
})

router.delete('/feature-ideas/:id', requireOwner, writeLimiter, async (req, res, next) => {
  try {
    const id = param(req, 'id')
    await db.delete(featureVotes).where(eq(featureVotes.ideaId, id))
    await db.delete(featureIdeas).where(eq(featureIdeas.id, id))
    await writeAudit({ actorType: 'user', actorId: req.user!.id, action: 'feature_idea.delete', target: id, ip: clientIp(req) })
    ok(res, { id })
  } catch (error) {
    next(error)
  }
})

/* ---------------- 版本更新日志（超级管理员） ----------------
   默认内容在 @starflame/shared 的 CHANGELOG 里，这里只维护覆盖层：
   标题 / 摘要 / 详情（作业看板 + 后台管理面板）/ 是否开放下载。
   覆盖层写 system_settings.release.notes，删除覆盖即恢复默认。 */

const RELEASE_AREA_KEYS = ['added', 'improved', 'fixed'] as const
const RELEASE_MAX_ITEMS = 40
const RELEASE_MAX_ITEM_LENGTH = 300

function cleanReleaseText(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  return value.replace(/\r\n?/g, '\n').trim().slice(0, max)
}

function parseReleaseArea(value: unknown): ChangelogArea | null {
  if (value === null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw badRequest('详情格式不正确')
  const source = value as Record<string, unknown>
  const area: ChangelogArea = {}
  for (const key of RELEASE_AREA_KEYS) {
    const raw = source[key]
    if (raw === undefined) continue
    if (!Array.isArray(raw)) throw badRequest('详情条目必须是数组')
    const items = raw
      .map((item) => cleanReleaseText(item, RELEASE_MAX_ITEM_LENGTH))
      .filter((item) => item.length > 0)
      .slice(0, RELEASE_MAX_ITEMS)
    if (items.length > 0) area[key] = items
  }
  return area
}

router.get('/release-notes', requireOwner, async (_req, res, next) => {
  try {
    const data = await readReleaseNotes()
    ok(res, { entries: CHANGELOG, overrides: data.overrides })
  } catch (error) {
    next(error)
  }
})

router.put('/release-notes/:version', requireOwner, writeLimiter, async (req, res, next) => {
  try {
    const version = param(req, 'version')
    if (!isKnownVersion(version)) throw notFound('版本不存在')
    const body = req.body as Record<string, unknown>
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('请求体必须是对象')

    const patch: {
      title?: string
      summary?: string
      board?: ChangelogArea | null
      admin?: ChangelogArea | null
      downloadEnabled?: boolean
    } = {}
    if (body.title !== undefined) patch.title = cleanReleaseText(body.title, 60)
    if (body.summary !== undefined) patch.summary = cleanReleaseText(body.summary, 240)
    if (body.board !== undefined) patch.board = parseReleaseArea(body.board)
    if (body.admin !== undefined) patch.admin = parseReleaseArea(body.admin)
    if (body.downloadEnabled !== undefined) {
      if (typeof body.downloadEnabled !== 'boolean') throw badRequest('开放下载必须是布尔值')
      patch.downloadEnabled = body.downloadEnabled
    }

    const saved = await setReleaseNoteOverride(version, patch, req.user!.id)
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      action: 'release_note.update',
      target: version,
      detail: patch,
      ip: clientIp(req),
    })
    ok(res, { version, override: saved })
  } catch (error) {
    next(error)
  }
})

router.delete('/release-notes/:version', requireOwner, writeLimiter, async (req, res, next) => {
  try {
    const version = param(req, 'version')
    if (!isKnownVersion(version)) throw notFound('版本不存在')
    await clearReleaseNoteOverride(version)
    await writeAudit({
      actorType: 'user',
      actorId: req.user!.id,
      action: 'release_note.reset',
      target: version,
      ip: clientIp(req),
    })
    ok(res, { version })
  } catch (error) {
    next(error)
  }
})


/**
 * 在线随机壁纸图源（超级管理员）。
 * 网页端设置 → 外观 → 背景「在线随机」页签从这里读取启用项；停用后网页端隐藏，删除后旧 token 显示「壁纸图源不可用」。
 */
router.get('/wallpaper-sources', requireOwner, async (_req, res, next) => {
  try {
    ok(res, { items: await readWallpaperSources() })
  } catch (error) {
    next(error)
  }
})

function parseWallpaperInput(body: unknown, partial: boolean): Partial<WallpaperSource> {
  if (!body || typeof body !== 'object') throw badRequest('请求体格式不正确')
  const raw = body as Record<string, unknown>
  const out: Partial<WallpaperSource> = {}
  if (!partial || raw.name !== undefined) {
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    if (!name) throw badRequest('图源名称不能为空')
    out.name = name.slice(0, 40)
  }
  if (!partial || raw.url !== undefined) {
    const url = typeof raw.url === 'string' ? raw.url.trim() : ''
    if (!/^https?:\/\//i.test(url)) throw badRequest('图源地址必须是 http(s) 链接')
    out.url = url.slice(0, 500)
  }
  if (raw.description !== undefined) out.description = typeof raw.description === 'string' ? raw.description.trim().slice(0, 120) : ''
  if (raw.enabled !== undefined) out.enabled = raw.enabled !== false
  if (raw.sort !== undefined) {
    const sort = Number(raw.sort)
    if (!Number.isFinite(sort)) throw badRequest('排序值不正确')
    out.sort = sort
  }
  return out
}

router.post('/wallpaper-sources', requireOwner, writeLimiter, async (req, res, next) => {
  try {
    const list = await readWallpaperSources()
    const input = parseWallpaperInput(req.body, false)
    const id = newId()
    list.push({
      id,
      name: input.name!,
      description: input.description ?? '',
      url: input.url!,
      enabled: input.enabled !== false,
      sort: input.sort ?? (list.length ? Math.max(...list.map((item) => item.sort)) + 10 : 10),
    })
    await saveWallpaperSources(list)
    await writeAudit({ actorType: 'user', actorId: req.user!.id, action: 'wallpaper.source.create', target: id, detail: input.name!, ip: clientIp(req) })
    ok(res, { items: await readWallpaperSources() })
  } catch (error) {
    next(error)
  }
})

router.patch('/wallpaper-sources/:id', requireOwner, writeLimiter, async (req, res, next) => {
  try {
    const id = param(req, 'id')
    const list = await readWallpaperSources()
    const index = list.findIndex((item) => item.id === id)
    if (index < 0) throw notFound('图源不存在')
    const patch = parseWallpaperInput(req.body, true)
    list[index] = { ...list[index]!, ...patch }
    await saveWallpaperSources(list)
    await writeAudit({ actorType: 'user', actorId: req.user!.id, action: 'wallpaper.source.update', target: id, detail: JSON.stringify(patch), ip: clientIp(req) })
    ok(res, { items: await readWallpaperSources() })
  } catch (error) {
    next(error)
  }
})

router.delete('/wallpaper-sources/:id', requireOwner, writeLimiter, async (req, res, next) => {
  try {
    const id = param(req, 'id')
    const list = await readWallpaperSources()
    if (!list.some((item) => item.id === id)) throw notFound('图源不存在')
    await saveWallpaperSources(list.filter((item) => item.id !== id))
    await writeAudit({ actorType: 'user', actorId: req.user!.id, action: 'wallpaper.source.delete', target: id, ip: clientIp(req) })
    ok(res, { items: await readWallpaperSources() })
  } catch (error) {
    next(error)
  }
})

export default router
