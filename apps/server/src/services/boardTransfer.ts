import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { DEFAULT_SCHEDULE_SETTINGS, withoutScheduleSettings } from '@starflame/shared'
import { db } from '../db/index.js'
import {
  attendanceRecords,
  classes,
  customCards,
  examSubjects,
  exams,
  homework,
  noticeReplies,
  notices,
  studentLists,
  students,
  subjects,
  teachers,
} from '../db/schema.js'
import { newId } from '../lib/ids.js'
import { getClassSchedule, saveClassSchedule } from './boardSettings.js'

/** 全量备份文件的格式标识与版本 */
export const TRANSFER_FORMAT = 'starflame-board-full'
export const TRANSFER_VERSION = 1

export interface TransferPayload {
  format: string
  version: number
  exportedAt: string
  app?: { version?: string }
  class: { id: string; name: string; grade: string | null; school: string | null }
  settings: Record<string, unknown>
  data: {
    subjects: Array<Record<string, unknown>>
    teachers: Array<Record<string, unknown>>
    lists: Array<Record<string, unknown>>
    students: Array<Record<string, unknown>>
    homework: Array<Record<string, unknown>>
    exams: Array<Record<string, unknown>>
    attendance: Array<Record<string, unknown>>
    notices: Array<Record<string, unknown>>
    customCards: Array<Record<string, unknown>>
  }
}

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null
}

/**
 * 导出班级的全部数据与设置。
 * deviceSettings 由调用方传入（设备级设置按设备同步，不属于班级），
 * 作息键单独取自班级设置，导出的 settings 是两者合并后的「本班当前生效」视图。
 */
export async function exportClassData(
  classId: string,
  deviceSettings: Record<string, unknown>,
  appVersion?: string,
): Promise<TransferPayload> {
  const [classRow] = await db.select().from(classes).where(eq(classes.id, classId)).limit(1)
  if (!classRow) throw new Error('班级不存在')

  const subjectRows = await db
    .select()
    .from(subjects)
    .where(eq(subjects.classId, classId))
    .orderBy(asc(subjects.sortIndex))
  const teacherRows = await db
    .select()
    .from(teachers)
    .where(eq(teachers.classId, classId))
    .orderBy(asc(teachers.sortIndex))
  const listRows = await db
    .select()
    .from(studentLists)
    .where(eq(studentLists.classId, classId))
    .orderBy(asc(studentLists.sortIndex))
  const studentRows = await db
    .select()
    .from(students)
    .where(eq(students.classId, classId))
    .orderBy(asc(students.sortIndex))
  const homeworkRows = await db
    .select()
    .from(homework)
    .where(eq(homework.classId, classId))
    .orderBy(asc(homework.dueDate))
  const examRows = await db
    .select()
    .from(exams)
    .where(eq(exams.classId, classId))
    .orderBy(asc(exams.createdAt))
  const examIds = examRows.map((row) => row.id)
  const examSubjectRows = examIds.length
    ? await db
        .select()
        .from(examSubjects)
        .where(inArray(examSubjects.examId, examIds))
        .orderBy(asc(examSubjects.startAt))
    : []
  const attendanceRows = await db
    .select()
    .from(attendanceRecords)
    .where(eq(attendanceRecords.classId, classId))
    .orderBy(asc(attendanceRecords.date))
  const noticeRows = await db
    .select()
    .from(notices)
    .where(eq(notices.classId, classId))
    .orderBy(asc(notices.publishAt))
  const customRows = await db
    .select()
    .from(customCards)
    .where(eq(customCards.classId, classId))
    .orderBy(asc(customCards.sortIndex))

  const schedule = await getClassSchedule(classId)

  return {
    format: TRANSFER_FORMAT,
    version: TRANSFER_VERSION,
    exportedAt: new Date().toISOString(),
    app: appVersion ? { version: appVersion } : undefined,
    class: { id: classRow.id, name: classRow.name, grade: classRow.grade, school: classRow.school },
    // 作息在前、设备设置在后的合并结果：作息属于班级，其余按设备
    settings: { ...withoutScheduleSettings(deviceSettings), ...schedule },
    data: {
      subjects: subjectRows.map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        color: row.color,
        icon: row.icon,
        sortIndex: row.sortIndex,
        enabled: row.enabled,
      })),
      teachers: teacherRows.map((row) => ({
        id: row.id,
        name: row.name,
        subject: row.subject,
        isHeadTeacher: row.isHeadTeacher,
        sortIndex: row.sortIndex,
      })),
      lists: listRows.map((row) => ({
        id: row.id,
        name: row.name,
        isDefault: row.isDefault,
        sortIndex: row.sortIndex,
      })),
      students: studentRows.map((row) => ({
        id: row.id,
        listId: row.listId,
        name: row.name,
        studentNo: row.studentNo,
        status: row.status,
        sortIndex: row.sortIndex,
      })),
      homework: homeworkRows.map((row) => ({
        subjectId: row.subjectId,
        content: row.content ?? '',
        dueDate: row.dueDate,
        status: row.status,
      })),
      exams: examRows.map((row) => ({
        id: row.id,
        title: row.title,
        note: row.note,
        room: row.room,
        status: row.status,
        createdAt: iso(row.createdAt),
        subjects: examSubjectRows
          .filter((item) => item.examId === row.id)
          .map((item) => ({
            subjectId: item.subjectId,
            name: item.name,
            startAt: iso(item.startAt),
            endAt: iso(item.endAt),
            room: item.room,
            note: item.note,
            sortIndex: item.sortIndex,
          })),
      })),
      attendance: attendanceRows.map((row) => ({
        date: row.date,
        studentId: row.studentId,
        status: row.status,
        note: row.note,
      })),
      notices: noticeRows.map((row) => ({
        title: row.title,
        content: row.content ?? '',
        level: row.level,
        pinned: row.pinned,
        popup: row.popup,
        fullscreen: row.fullscreen,
        speak: row.speak,
        status: row.status,
        publishAt: iso(row.publishAt),
        expireAt: iso(row.expireAt),
      })),
      customCards: customRows.map((row) => ({
        title: row.title,
        content: row.content ?? '',
        sortIndex: row.sortIndex,
      })),
    },
  }
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function asStringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : fallback
}

function asBool(value: unknown): boolean {
  return value === true
}

function asArray(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? (value.filter((item) => item && typeof item === 'object') as Array<Record<string, unknown>>) : []
}

function toDate(value: unknown): Date | null {
  const text = asStringOrNull(value)
  if (!text) return null
  const date = new Date(text)
  return Number.isNaN(date.getTime()) ? null : date
}

export interface ImportResult {
  mode: 'merge' | 'replace'
  subjects: number
  teachers: number
  lists: number
  students: number
  homework: number
  exams: number
  attendance: number
  notices: number
  customCards: number
  settings: number
}

/**
 * 导入全量备份。
 *
 * 匹配规则（merge 模式）：
 * - 科目按 code 优先、其次按 name 匹配，保序更新；匹配不上才新建（并重映射作业/考试里的科目 ID）
 * - 教师按 name、名单按 name、学生按（名单 + 姓名）、自定义卡片按 title、通知按（标题 + 发布时间）
 * - 作业按（科目 + 日期）、考试按（标题 + 首场开始时间）、考勤按（日期 + 学生）做 upsert
 *
 * replace 模式会先清空本班的这些数据再写入，等同于「用备份还原这个班级」。
 */
export async function importClassData(
  classId: string,
  payload: TransferPayload,
  mode: 'merge' | 'replace',
  actorId: string,
): Promise<ImportResult> {
  const data = payload.data ?? ({} as TransferPayload['data'])
  const result: ImportResult = {
    mode,
    subjects: 0,
    teachers: 0,
    lists: 0,
    students: 0,
    homework: 0,
    exams: 0,
    attendance: 0,
    notices: 0,
    customCards: 0,
    settings: 0,
  }

  if (mode === 'replace') {
    const examIds = (await db.select({ id: exams.id }).from(exams).where(eq(exams.classId, classId))).map((r) => r.id)
    if (examIds.length) await db.delete(examSubjects).where(inArray(examSubjects.examId, examIds))
    const noticeIds = (await db.select({ id: notices.id }).from(notices).where(eq(notices.classId, classId))).map((r) => r.id)
    if (noticeIds.length) await db.delete(noticeReplies).where(inArray(noticeReplies.noticeId, noticeIds))
    await db.delete(exams).where(eq(exams.classId, classId))
    await db.delete(homework).where(eq(homework.classId, classId))
    await db.delete(attendanceRecords).where(eq(attendanceRecords.classId, classId))
    await db.delete(notices).where(eq(notices.classId, classId))
    await db.delete(customCards).where(eq(customCards.classId, classId))
    await db.delete(teachers).where(eq(teachers.classId, classId))
    await db.delete(students).where(eq(students.classId, classId))
    await db.delete(studentLists).where(eq(studentLists.classId, classId))
    await db.delete(subjects).where(eq(subjects.classId, classId))
  }

  // ---------- 科目 ----------
  const existingSubjects = await db
    .select()
    .from(subjects)
    .where(eq(subjects.classId, classId))
    .orderBy(asc(subjects.sortIndex))
  const byCode = new Map(existingSubjects.map((row) => [row.code, row]))
  const byName = new Map(existingSubjects.map((row) => [row.name, row]))
  const subjectIdMap = new Map<string, string>()
  const usedCodes = new Set(existingSubjects.map((row) => row.code))

  for (const [index, item] of asArray(data.subjects).entries()) {
    const oldId = asString(item.id)
    const name = asString(item.name).trim().slice(0, 32)
    if (!name) continue
    const code = asString(item.code).trim().slice(0, 32)
    const matched = (code ? byCode.get(code) : undefined) ?? byName.get(name)
    const patch = {
      name,
      color: asStringOrNull(item.color),
      icon: asStringOrNull(item.icon),
      sortIndex: asNumber(item.sortIndex, index),
      enabled: item.enabled === undefined ? true : asBool(item.enabled),
    }
    if (matched) {
      await db.update(subjects).set(patch).where(eq(subjects.id, matched.id))
      if (oldId) subjectIdMap.set(oldId, matched.id)
      continue
    }
    const id = newId()
    // 唯一索引是 (classId, code)：备份里的 code 若已被别的科目占用，就退回按 id 派生
    let nextCode = code && !usedCodes.has(code) ? code : 'custom-' + id.slice(-8)
    if (usedCodes.has(nextCode)) nextCode = 'custom-' + id.slice(-8)
    usedCodes.add(nextCode)
    await db.insert(subjects).values({ id, classId, ...patch, code: nextCode })
    if (oldId) subjectIdMap.set(oldId, id)
    result.subjects += 1
  }
  const mappedSubject = (value: unknown): string | null => {
    const raw = asStringOrNull(value)
    if (!raw) return null
    return subjectIdMap.get(raw) ?? (existingSubjects.some((row) => row.id === raw) ? raw : null)
  }

  // ---------- 名单 ----------
  const existingLists = await db
    .select()
    .from(studentLists)
    .where(eq(studentLists.classId, classId))
    .orderBy(asc(studentLists.sortIndex))
  const listByName = new Map(existingLists.map((row) => [row.name, row]))
  const listIdMap = new Map<string, string | null>()
  for (const [index, item] of asArray(data.lists).entries()) {
    const oldId = asString(item.id)
    const name = asString(item.name).trim().slice(0, 32)
    if (!name) continue
    if (asBool(item.isDefault)) {
      if (oldId) listIdMap.set(oldId, null)
      continue
    }
    const matched = listByName.get(name)
    if (matched) {
      if (oldId) listIdMap.set(oldId, matched.id)
      continue
    }
    const id = newId()
    await db.insert(studentLists).values({
      id,
      classId,
      name,
      isDefault: false,
      sortIndex: asNumber(item.sortIndex, index),
    })
    if (oldId) listIdMap.set(oldId, id)
    result.lists += 1
  }

  // ---------- 学生 ----------
  const existingStudents = await db.select().from(students).where(eq(students.classId, classId))
  const studentKey = (listId: string | null, name: string) => (listId ?? '') + '|' + name
  const studentByKey = new Map(existingStudents.map((row) => [studentKey(row.listId, row.name), row]))
  const studentIdMap = new Map<string, string>()
  for (const [index, item] of asArray(data.students).entries()) {
    const oldId = asString(item.id)
    const name = asString(item.name).trim().slice(0, 32)
    if (!name) continue
    const oldListId = asStringOrNull(item.listId)
    const listId = oldListId ? (listIdMap.get(oldListId) ?? null) : null
    const key = studentKey(listId, name)
    const patch = {
      studentNo: asStringOrNull(item.studentNo),
      status: item.status === 'left' ? ('left' as const) : ('active' as const),
      sortIndex: asNumber(item.sortIndex, index),
    }
    const matched = studentByKey.get(key)
    if (matched) {
      await db.update(students).set(patch).where(eq(students.id, matched.id))
      if (oldId) studentIdMap.set(oldId, matched.id)
      continue
    }
    const id = newId()
    await db.insert(students).values({ id, classId, listId, name, ...patch })
    if (oldId) studentIdMap.set(oldId, id)
    studentByKey.set(key, { id } as never)
    result.students += 1
  }

  // ---------- 教师 ----------
  const existingTeachers = await db
    .select()
    .from(teachers)
    .where(eq(teachers.classId, classId))
  const teacherByName = new Map(existingTeachers.map((row) => [row.name, row]))
  for (const [index, item] of asArray(data.teachers).entries()) {
    const name = asString(item.name).trim().slice(0, 32)
    if (!name) continue
    const patch = {
      subject: asStringOrNull(item.subject),
      isHeadTeacher: asBool(item.isHeadTeacher),
      sortIndex: asNumber(item.sortIndex, index),
    }
    const matched = teacherByName.get(name)
    if (matched) {
      await db.update(teachers).set(patch).where(eq(teachers.id, matched.id))
      continue
    }
    const id = newId()
    await db.insert(teachers).values({ id, classId, name, ...patch })
    teacherByName.set(name, { id } as never)
    result.teachers += 1
  }

  // ---------- 作业 ----------
  const existingHomework = await db.select().from(homework).where(eq(homework.classId, classId))
  const homeworkKey = (subjectId: string, dueDate: string) => subjectId + '|' + dueDate
  const homeworkByKey = new Map(existingHomework.map((row) => [homeworkKey(row.subjectId, row.dueDate), row]))
  for (const item of asArray(data.homework)) {
    const subjectId = mappedSubject(item.subjectId)
    const dueDate = asString(item.dueDate)
    if (!subjectId || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) continue
    const content = asString(item.content).slice(0, 4000)
    const matched = homeworkByKey.get(homeworkKey(subjectId, dueDate))
    if (matched) {
      await db
        .update(homework)
        .set({ content, version: matched.version + 1, updatedBy: actorId })
        .where(eq(homework.id, matched.id))
      continue
    }
    await db.insert(homework).values({
      id: newId(),
      classId,
      subjectId,
      content,
      dueDate,
      status: item.status === 'draft' ? 'draft' : 'published',
      version: 1,
      updatedBy: actorId,
    })
    result.homework += 1
  }

  // ---------- 考试 ----------
  const existingExams = await db.select().from(exams).where(eq(exams.classId, classId))
  const existingExamIds = existingExams.map((row) => row.id)
  const existingExamSubjects = existingExamIds.length
    ? await db.select().from(examSubjects).where(inArray(examSubjects.examId, existingExamIds))
    : []
  const examSignature = (title: string, firstStart: string | null) => title + '|' + (firstStart ?? '')
  const examBySignature = new Map<string, (typeof existingExams)[number]>()
  for (const exam of existingExams) {
    const own = existingExamSubjects.filter((item) => item.examId === exam.id).sort((a, b) => a.startAt.getTime() - b.startAt.getTime())
    examBySignature.set(examSignature(exam.title, own[0] ? iso(own[0].startAt) : null), exam)
  }
  for (const item of asArray(data.exams)) {
    const title = asString(item.title).trim().slice(0, 64)
    if (!title) continue
    const rawSubjects = asArray(item.subjects)
    const prepared = rawSubjects
      .map((sub, index) => {
        const startAt = toDate(sub.startAt)
        const endAt = toDate(sub.endAt)
        if (!startAt || !endAt) return null
        return {
          subjectId: mappedSubject(sub.subjectId),
          name: asStringOrNull(sub.name),
          startAt,
          endAt,
          room: asStringOrNull(sub.room),
          note: asStringOrNull(sub.note),
          sortIndex: asNumber(sub.sortIndex, index),
        }
      })
      .filter((value): value is NonNullable<typeof value> => value !== null)
    if (!prepared.length) continue
    prepared.sort((a, b) => a.startAt.getTime() - b.startAt.getTime())
    const signature = examSignature(title, iso(prepared[0].startAt))
    const matched = mode === 'merge' ? examBySignature.get(signature) : undefined
    if (matched) {
      await db
        .update(exams)
        .set({ note: asStringOrNull(item.note), room: asStringOrNull(item.room), status: item.status === 'finished' ? 'finished' : 'planned' })
        .where(eq(exams.id, matched.id))
      await db.delete(examSubjects).where(eq(examSubjects.examId, matched.id))
      await db.insert(examSubjects).values(
        prepared.map((sub) => ({
          id: newId(),
          examId: matched.id,
          subjectId: sub.subjectId,
          name: sub.name,
          startAt: sub.startAt,
          endAt: sub.endAt,
          room: sub.room,
          note: sub.note,
          sortIndex: sub.sortIndex,
        })),
      )
      continue
    }
    const examId = newId()
    await db.insert(exams).values({
      id: examId,
      classId,
      title,
      note: asStringOrNull(item.note),
      room: asStringOrNull(item.room),
      status: item.status === 'finished' ? 'finished' : 'planned',
    })
    await db.insert(examSubjects).values(
      prepared.map((sub) => ({
        id: newId(),
        examId,
        subjectId: sub.subjectId,
        name: sub.name,
        startAt: sub.startAt,
        endAt: sub.endAt,
        room: sub.room,
        note: sub.note,
        sortIndex: sub.sortIndex,
      })),
    )
    result.exams += 1
  }

  // ---------- 考勤 ----------
  const existingAttendance = await db.select().from(attendanceRecords).where(eq(attendanceRecords.classId, classId))
  const attendanceByKey = new Map(existingAttendance.map((row) => [row.date + '|' + row.studentId, row]))
  for (const item of asArray(data.attendance)) {
    const date = asString(item.date)
    const studentId = asStringOrNull(item.studentId)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !studentId) continue
    const mappedStudent = studentIdMap.get(studentId) ?? (existingStudents.some((row) => row.id === studentId) ? studentId : null)
    if (!mappedStudent) continue
    const status = ['present', 'absent', 'late', 'excluded'].includes(asString(item.status))
      ? (asString(item.status) as 'present' | 'absent' | 'late' | 'excluded')
      : 'present'
    const note = asStringOrNull(item.note)
    const matched = attendanceByKey.get(date + '|' + mappedStudent)
    if (matched) {
      await db.update(attendanceRecords).set({ status, note, updatedBy: actorId }).where(eq(attendanceRecords.id, matched.id))
      continue
    }
    await db.insert(attendanceRecords).values({
      id: newId(),
      classId,
      date,
      studentId: mappedStudent,
      status,
      note,
      updatedBy: actorId,
    })
    result.attendance += 1
  }

  // ---------- 通知 ----------
  const existingNotices = await db.select().from(notices).where(eq(notices.classId, classId))
  const noticeByKey = new Map(existingNotices.map((row) => [row.title + '|' + iso(row.publishAt), row]))
  for (const item of asArray(data.notices)) {
    const title = asString(item.title).trim().slice(0, 64)
    const content = asString(item.content).slice(0, 2000)
    if (!title && !content) continue
    const publishAt = toDate(item.publishAt) ?? new Date()
    const key = title + '|' + iso(publishAt)
    if (noticeByKey.has(key)) continue
    await db.insert(notices).values({
      id: newId(),
      classId,
      title,
      content,
      level: item.level === 'urgent' ? 'urgent' : 'info',
      pinned: asBool(item.pinned),
      popup: item.popup === undefined ? true : asBool(item.popup),
      fullscreen: asBool(item.fullscreen),
      speak: asBool(item.speak),
      status: item.status === 'scheduled' ? 'scheduled' : 'sent',
      publishAt,
      expireAt: toDate(item.expireAt),
      createdBy: actorId || null,
    })
    result.notices += 1
  }

  // ---------- 自定义卡片 ----------
  const existingCards = await db.select().from(customCards).where(eq(customCards.classId, classId))
  const cardByTitle = new Map(existingCards.map((row) => [row.title, row]))
  for (const [index, item] of asArray(data.customCards).entries()) {
    const title = asString(item.title).trim().slice(0, 32)
    if (!title) continue
    const content = asString(item.content).slice(0, 4000)
    const sortIndex = asNumber(item.sortIndex, index)
    const matched = cardByTitle.get(title)
    if (matched) {
      await db.update(customCards).set({ content, sortIndex }).where(eq(customCards.id, matched.id))
      continue
    }
    await db.insert(customCards).values({ id: newId(), classId, title, content, sortIndex })
    cardByTitle.set(title, { id: 'x' } as never)
    result.customCards += 1
  }

  // ---------- 设置 ----------
  const incomingSettings = (payload.settings ?? {}) as Record<string, unknown>
  const schedulePatch: Record<string, unknown> = {}
  for (const key of Object.keys(DEFAULT_SCHEDULE_SETTINGS)) {
    if (key in incomingSettings) schedulePatch[key] = incomingSettings[key]
  }
  if (Object.keys(schedulePatch).length) {
    await saveClassSchedule(classId, schedulePatch)
  }
  result.settings = Object.keys(incomingSettings).length
  // 供 PATCH /settings 之外的调用方复用：设备级设置由路由层负责写回设备
  return result
}

/** 从导入载荷里挑出设备级（非作息）设置键，交给路由写回设备 */
export function pickDeviceSettings(settings: Record<string, unknown> | null | undefined): Record<string, unknown> {
  return withoutScheduleSettings(settings)
}

/** 判断一份 JSON 是否是本系统的全量备份 */
export function isTransferPayload(value: unknown): value is TransferPayload {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return record.format === TRANSFER_FORMAT && typeof record.data === 'object' && record.data !== null
}

/** 读取默认名单（listId 为 null）下的学生，导入时用于校验 */
export async function countDefaultStudents(classId: string): Promise<number> {
  const rows = await db
    .select({ id: students.id })
    .from(students)
    .where(and(eq(students.classId, classId), isNull(students.listId)))
  return rows.length
}
