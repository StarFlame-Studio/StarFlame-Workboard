import { randomBytes } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { db } from '../db/index.js'
import { classAccessCodes, classMembers, classes, users } from '../db/schema.js'
import { newAccessCode, newClassCode, newClassUid, newId, newPassword } from '../lib/ids.js'
import { hashPassword } from '../lib/password.js'
import { writeAudit } from '../lib/audit.js'
import { badRequest, conflict } from '../lib/http.js'
import { seedSubjects } from './classService.js'

export interface QuickClassInput {
  name: string
  grade?: string | null
  school?: string | null
}

export interface QuickClassResult {
  classId: string
  classCode: string
  classUid: string
  claimCode: string
  terminalCode: string
  teacherCode: string
}

/**
 * 班级是否仍处在「快速开始后、等待后台认领」的状态。
 * 以 settings.claim 为准：认领成功后服务端会移除 claim，
 * 不能再用负责人是否有星焰通行证来判断——后台账号也可能是用户名密码账号。
 */
export function classBindingState(settings: unknown): { ownerBound: boolean; claimCode: string | null } {
  const root = settings && typeof settings === 'object' && !Array.isArray(settings)
    ? (settings as Record<string, unknown>)
    : null
  const claim = root?.claim && typeof root.claim === 'object' && !Array.isArray(root.claim)
    ? (root.claim as Record<string, unknown>)
    : null
  const claimCode = typeof claim?.code === 'string' ? claim.code.trim() : ''
  return { ownerBound: claimCode.length === 0, claimCode: claimCode || null }
}

async function uniqueClassCode(): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = newClassCode()
    const dup = await db.select({ id: classes.id }).from(classes).where(eq(classes.classCode, candidate)).limit(1)
    if (dup.length === 0) return candidate
  }
  throw conflict('班级码生成失败，请重试')
}

async function uniqueClassUid(): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = newClassUid()
    const dup = await db.select({ id: classes.id }).from(classes).where(eq(classes.classUid, candidate)).limit(1)
    if (dup.length === 0) return candidate
  }
  throw conflict('班级ID生成失败，请重试')
}

/**
 * 欢迎页「快速开始」的云端模式：免登录创建一个云端班级。
 * 先挂在一个不可登录的占位账号下（passport 为空），后台凭绑定码认领后转到真实账号。
 */
export async function createQuickClass(input: QuickClassInput): Promise<QuickClassResult> {
  const name = input.name.trim()
  const grade = input.grade?.trim() || null
  const school = input.school?.trim() || null
  if (!name) throw badRequest('班级名称不能为空')

  const classCode = await uniqueClassCode()
  const classUid = await uniqueClassUid()
  const claimCode = newAccessCode()
  const terminalCode = newAccessCode()
  let teacherCode = newAccessCode()
  for (let attempt = 0; attempt < 6 && teacherCode === terminalCode; attempt += 1) {
    teacherCode = newAccessCode()
  }

  const classId = newId()
  const ownerId = newId()
  const ownerUsername = 'quick_' + randomBytes(6).toString('hex')
  const ownerPasswordHash = await hashPassword(newPassword(24))
  const settings = { claim: { code: claimCode, createdAt: new Date().toISOString() } }

  await db.transaction(async (tx) => {
    await tx.insert(users).values({
      id: ownerId,
      username: ownerUsername,
      passwordHash: ownerPasswordHash,
      name: ('待绑定 · ' + name).slice(0, 32),
      role: 'teacher',
    })
    await tx.insert(classes).values({
      id: classId,
      name,
      grade,
      school,
      classCode,
      classUid,
      ownerId,
      settings,
      status: 'active',
    })
    await tx.insert(classMembers).values({ classId, userId: ownerId, role: 'owner' })
    await tx.insert(classAccessCodes).values({
      id: newId(),
      classId,
      code: terminalCode,
      role: 'terminal',
      permission: 'write',
      label: '一体机 · 快速建班授权码',
      enabled: true,
      createdBy: ownerId,
    })
    await tx.insert(classAccessCodes).values({
      id: newId(),
      classId,
      code: teacherCode,
      role: 'teacher',
      permission: 'write',
      label: '教师 · 快速建班授权码',
      enabled: true,
      createdBy: ownerId,
    })
  })
  await seedSubjects(classId)
  await writeAudit({
    actorType: 'system',
    classId,
    action: 'class.quick-create',
    target: classId,
    detail: { name, classCode },
  })

  return { classId, classCode, classUid, claimCode, terminalCode, teacherCode }
}

/**
 * 后台凭绑定码认领快速创建的班级：把班级负责人转成当前登录账号。
 * 已绑定过（负责人已有通行证）时拒绝，避免一码多绑。
 */
export async function claimQuickClass(claimCode: string, userId: string): Promise<{ classId: string; className: string }> {
  const code = claimCode.trim()
  if (!code) throw badRequest('请输入绑定码')

  const result = await db.transaction(async (tx) => {
    // 事务内锁定班级行，避免两个账号同时认领同一绑定码
    const rows = await tx
      .select({
        id: classes.id,
        name: classes.name,
        ownerId: classes.ownerId,
        ownerPassport: users.passportUserId,
      })
      .from(classes)
      .leftJoin(users, eq(users.id, classes.ownerId))
      .where(sql`json_unquote(json_extract(${classes.settings}, '$.claim.code')) = ${code}`)
      .limit(1)
      .for('update')
    const row = rows[0]
    if (!row) throw badRequest('绑定码无效或已被使用')
    if (row.ownerPassport) throw conflict('该班级已绑定后台账号')

    // 清掉占位负责人，避免班级成员里残留一个不可登录的账号
    await tx.delete(classMembers).where(and(eq(classMembers.classId, row.id), eq(classMembers.userId, row.ownerId)))
    const existing = await tx
      .select({ role: classMembers.role })
      .from(classMembers)
      .where(and(eq(classMembers.classId, row.id), eq(classMembers.userId, userId)))
      .limit(1)
    if (existing[0]) {
      await tx.update(classMembers).set({ role: 'owner' }).where(and(eq(classMembers.classId, row.id), eq(classMembers.userId, userId)))
    } else {
      await tx.insert(classMembers).values({ classId: row.id, userId, role: 'owner' })
    }
    await tx
      .update(classes)
      .set({ ownerId: userId, settings: sql`JSON_REMOVE(${classes.settings}, '$.claim')` })
      .where(eq(classes.id, row.id))
    return row
  })
  await writeAudit({ actorType: 'user', actorId: userId, classId: result.id, action: 'class.claim', target: result.id })

  return { classId: result.id, className: result.name }
}
