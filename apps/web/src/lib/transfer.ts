import { getData, postData } from '@/lib/api'
import { LOCAL_CLASS_ID, isLocalMode } from '@/lib/dataSource'
import {
  enqueuePending,
  findExtra,
  getActiveClassId,
  getCacheClassSnapshot,
  readAttendance,
  saveSnapshot,
  setExtra,
} from '@/lib/localCache'
import type { BoardBootstrap, ExamItem, HomeworkItem, NoticeItem, SubjectInfo } from '@starflame/shared'

/** 全量备份的格式标识与版本：服务端与前端必须一致 */
export const FULL_FORMAT = 'starflame-board-full'
export const FULL_VERSION = 1

export interface TransferTeacher {
  id?: string
  name: string
  subject?: string | null
  isHeadTeacher?: boolean
  sortIndex?: number
}

export interface TransferList {
  id?: string
  name: string
  isDefault?: boolean
  sortIndex?: number
}

export interface TransferStudent {
  id?: string
  listId?: string | null
  name: string
  studentNo?: string | null
  status?: 'active' | 'left'
  sortIndex?: number
}

export interface TransferHomework {
  subjectId: string
  content: string
  dueDate: string
  status?: 'draft' | 'published'
}

export interface TransferExam {
  id?: string
  title: string
  note?: string | null
  room?: string | null
  status?: 'planned' | 'finished'
  createdAt?: string | null
  subjects: Array<{
    subjectId?: string | null
    name?: string | null
    startAt: string
    endAt: string
    room?: string | null
    note?: string | null
    sortIndex?: number
  }>
}

export interface TransferAttendance {
  date: string
  studentId: string
  status?: 'present' | 'absent' | 'late' | 'excluded'
  note?: string | null
}

export interface TransferNotice {
  title?: string
  content?: string
  level?: 'info' | 'urgent'
  pinned?: boolean
  popup?: boolean
  fullscreen?: boolean
  speak?: boolean
  status?: 'scheduled' | 'sent'
  publishAt?: string | null
  expireAt?: string | null
}

export interface TransferCustomCard {
  title: string
  content?: string
  sortIndex?: number
}

export interface TransferData {
  subjects: Array<Partial<SubjectInfo> & { name: string }>
  teachers: TransferTeacher[]
  lists: TransferList[]
  students: TransferStudent[]
  homework: TransferHomework[]
  exams: TransferExam[]
  attendance: TransferAttendance[]
  notices: TransferNotice[]
  customCards: TransferCustomCard[]
}

export interface TransferPayload {
  format: string
  version: number
  exportedAt: string
  app?: { version?: string }
  class: { id: string; name: string; grade?: string | null; school?: string | null }
  settings: Record<string, unknown>
  data: TransferData
}

export interface TransferCounts {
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

/** 统计一份备份里各类数据的条数，用于界面展示与导入确认 */
export function countTransfer(payload: TransferPayload): TransferCounts {
  const data = payload.data ?? ({} as TransferData)
  return {
    subjects: data.subjects?.length ?? 0,
    teachers: data.teachers?.length ?? 0,
    lists: data.lists?.length ?? 0,
    students: data.students?.length ?? 0,
    homework: data.homework?.length ?? 0,
    exams: data.exams?.length ?? 0,
    attendance: data.attendance?.length ?? 0,
    notices: data.notices?.length ?? 0,
    customCards: data.customCards?.length ?? 0,
    settings: Object.keys(payload.settings ?? {}).length,
  }
}

export function isFullPayload(value: unknown): value is TransferPayload {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return record.format === FULL_FORMAT && typeof record.data === 'object' && record.data !== null
}

// ---------------- 导出 ----------------

function readExtraItems<T>(classId: string, url: string): T[] {
  const cached = findExtra(classId, url) as { items?: T[] } | undefined
  return Array.isArray(cached?.items) ? (cached!.items as T[]) : []
}

/** 从本机缓存组装全量备份（本地数据 / 本地缓存模式下使用） */
function buildLocalPayload(classId: string): TransferPayload {
  const snapshot = getCacheClassSnapshot(classId) as BoardBootstrap | null
  const attendance = readAttendance(classId) as { date?: string; records?: Array<{ studentId: string; status?: string; note?: string | null }> } | null
  return {
    format: FULL_FORMAT,
    version: FULL_VERSION,
    exportedAt: new Date().toISOString(),
    class: {
      id: classId,
      name: snapshot?.class?.name ?? '本机班级',
      grade: snapshot?.class?.grade ?? null,
      school: snapshot?.class?.school ?? null,
    },
    settings: (snapshot?.settings ?? {}) as Record<string, unknown>,
    data: {
      subjects: (snapshot?.subjects ?? []).map((item) => ({
        id: item.id,
        code: item.code,
        name: item.name,
        color: item.color,
        icon: item.icon,
        sortIndex: item.sortIndex,
        enabled: item.enabled,
      })),
      teachers: readExtraItems<TransferTeacher>(classId, '/board/teachers'),
      lists: readExtraItems<TransferList>(classId, '/board/lists'),
      students: (snapshot?.students ?? []).map((item) => ({
        id: item.id,
        name: item.name,
        studentNo: item.studentNo,
        status: item.status,
        sortIndex: item.sortIndex,
      })),
      homework: (snapshot?.homework ?? []).map((item) => ({
        subjectId: item.subjectId,
        content: item.content,
        dueDate: item.dueDate,
        status: item.status,
      })),
      exams: (snapshot?.exams ?? []).map((item) => ({
        id: item.id,
        title: item.title,
        note: item.note,
        status: item.status,
        subjects: (item.subjects ?? []).map((sub) => ({
          subjectId: sub.subjectId,
          name: sub.name ?? null,
          startAt: sub.startAt,
          endAt: sub.endAt,
          room: sub.room,
          note: sub.note,
        })),
      })),
      attendance: (attendance?.records ?? []).map((record) => ({
        date: attendance?.date ?? new Date().toISOString().slice(0, 10),
        studentId: record.studentId,
        status: (record.status ?? 'present') as TransferAttendance['status'],
        note: record.note ?? null,
      })),
      notices: (snapshot?.notices ?? []).map((item) => ({
        title: item.title,
        content: item.content,
        level: item.level,
        pinned: item.pinned,
        popup: item.popup,
        fullscreen: item.fullscreen,
        speak: item.speak,
        publishAt: item.publishAt,
        expireAt: item.expireAt,
      })),
      customCards: readExtraItems<TransferCustomCard>(classId, '/board/custom-cards'),
    },
  }
}

/** 网络类错误（断网 / 请求没有响应），这类失败才回退到本机缓存 */
function isNetworkError(error: unknown): boolean {
  const detail = error as { status?: number; code?: string; response?: unknown }
  if (detail?.response) return false
  if (typeof detail?.status === 'number' && detail.status > 0) return false
  return true
}

/** 导出全量备份：在线走服务端，本地模式或断网时从缓存组装 */
export async function exportTransfer(): Promise<TransferPayload> {
  const localClassId = getActiveClassId() ?? LOCAL_CLASS_ID
  if (isLocalMode()) return buildLocalPayload(localClassId)
  try {
    return await getData<TransferPayload>('/board/transfer/export')
  } catch (error) {
    // 断网瞬间点导出：退回本机缓存，至少能把当前看板带走
    if (isNetworkError(error) && getCacheClassSnapshot(localClassId)) return buildLocalPayload(localClassId)
    throw error
  }
}

// ---------------- 本地导入（离线 / 本地模式） ----------------

function tempId(prefix: string): string {
  return 'local_' + prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

/**
 * 把全量备份合并进本机缓存。
 * 匹配规则与服务端保持一致：科目按 code→name、学生按姓名、作业按科目+日期、
 * 考试按标题、通知按标题+发布时间、卡片按标题、教师按姓名、名单按名称。
 */
function mergeLocal(classId: string, payload: TransferPayload, mode: 'merge' | 'replace'): TransferCounts {
  const snapshot = getCacheClassSnapshot(classId) as BoardBootstrap | null
  if (!snapshot) throw new Error('本机还没有班级缓存，请先联网加载一次再导入')
  const data = payload.data ?? ({} as TransferData)
  const counts: TransferCounts = {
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
  const replacing = mode === 'replace'

  // 科目
  const subjectIdMap = new Map<string, string>()
  const subjects: SubjectInfo[] = replacing ? [] : [...(snapshot.subjects ?? [])]
  for (const [index, item] of (data.subjects ?? []).entries()) {
    const name = text(item.name).trim()
    if (!name) continue
    const code = text(item.code)
    const existing = subjects.find((row) => (code && row.code === code) || row.name === name)
    if (existing) {
      existing.name = name
      if (item.color !== undefined) existing.color = (item.color as string | null) ?? null
      if (item.icon !== undefined) existing.icon = (item.icon as string | null) ?? null
      if (typeof item.sortIndex === 'number') existing.sortIndex = item.sortIndex
      if (typeof item.enabled === 'boolean') existing.enabled = item.enabled
      if (item.id) subjectIdMap.set(String(item.id), existing.id)
      continue
    }
    const id = text(item.id) || tempId('sj')
    subjects.push({
      id,
      code: code || 'custom-' + id.slice(-8),
      name,
      color: (item.color as string | null) ?? null,
      icon: (item.icon as string | null) ?? null,
      sortIndex: typeof item.sortIndex === 'number' ? item.sortIndex : index,
      enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
    })
    if (item.id) subjectIdMap.set(String(item.id), id)
    counts.subjects += 1
  }
  const mapSubject = (value: unknown): string => {
    const raw = text(value)
    if (!raw) return ''
    const mapped = subjectIdMap.get(raw)
    if (mapped) return mapped
    return subjects.some((row) => row.id === raw) ? raw : ''
  }

  // 学生
  const students = replacing ? [] : [...(snapshot.students ?? [])]
  const studentIdMap = new Map<string, string>()
  for (const [index, item] of (data.students ?? []).entries()) {
    const name = text(item.name).trim()
    if (!name) continue
    const existing = students.find((row) => row.name === name)
    const patch = {
      studentNo: item.studentNo ?? null,
      status: item.status === 'left' ? ('left' as const) : ('active' as const),
      sortIndex: typeof item.sortIndex === 'number' ? item.sortIndex : index,
    }
    if (existing) {
      Object.assign(existing, patch)
      if (item.id) studentIdMap.set(String(item.id), existing.id)
      continue
    }
    const id = text(item.id) || tempId('su')
    students.push({ id, name, ...patch })
    if (item.id) studentIdMap.set(String(item.id), id)
    counts.students += 1
  }

  // 作业
  const homework: HomeworkItem[] = replacing ? [] : [...(snapshot.homework ?? [])]
  const today = snapshot.date ?? new Date().toISOString().slice(0, 10)
  for (const item of data.homework ?? []) {
    const subjectId = mapSubject(item.subjectId)
    if (!subjectId || !/^\d{4}-\d{2}-\d{2}$/.test(text(item.dueDate))) continue
    const existing = homework.find((row) => row.subjectId === subjectId && row.dueDate === item.dueDate)
    const content = text(item.content)
    if (existing) {
      existing.content = content
      existing.status = item.status === 'draft' ? 'draft' : 'published'
      existing.version = (existing.version ?? 1) + 1
      continue
    }
    homework.push({
      id: tempId('hw'),
      subjectId,
      content,
      dueDate: item.dueDate,
      status: item.status === 'draft' ? 'draft' : 'published',
      version: 1,
      updatedAt: new Date().toISOString(),
    })
    counts.homework += 1
  }
  // 本地快照只保留当天作业，导入的历史作业不影响看板，但保留在数组里也没意义 → 按日期过滤
  const visibleHomework = homework.filter((row) => row.dueDate === today)

  // 考试
  const exams: ExamItem[] = replacing ? [] : [...(snapshot.exams ?? [])]
  for (const item of data.exams ?? []) {
    const title = text(item.title).trim()
    if (!title) continue
    const prepared = (item.subjects ?? [])
      .filter((sub) => sub.startAt && sub.endAt)
      .map((sub, index) => ({
        id: tempId('ex'),
        subjectId: mapSubject(sub.subjectId),
        name: sub.name ?? null,
        startAt: sub.startAt,
        endAt: sub.endAt,
        room: sub.room ?? null,
        note: sub.note ?? null,
        sortIndex: typeof sub.sortIndex === 'number' ? sub.sortIndex : index,
      }))
    if (!prepared.length) continue
    const existing = exams.find((row) => row.title === title)
    if (existing) {
      existing.subjects = prepared
      existing.note = item.note ?? null
      existing.status = item.status === 'finished' ? 'finished' : 'planned'
      continue
    }
    exams.push({
      id: tempId('exam'),
      title,
      note: item.note ?? null,
      status: item.status === 'finished' ? 'finished' : 'planned',
      subjects: prepared,
    })
    counts.exams += 1
  }

  // 通知
  const notices: NoticeItem[] = replacing ? [] : [...(snapshot.notices ?? [])]
  for (const item of data.notices ?? []) {
    const title = text(item.title).trim()
    const content = text(item.content)
    if (!title && !content) continue
    const publishAt = text(item.publishAt) || new Date().toISOString()
    if (notices.some((row) => row.title === title && row.publishAt === publishAt)) continue
    notices.push({
      id: tempId('nt'),
      title,
      content,
      level: item.level === 'urgent' ? 'urgent' : 'info',
      pinned: item.pinned === true,
      popup: item.popup !== false,
      fullscreen: item.fullscreen === true,
      speak: item.speak === true,
      publishAt,
      expireAt: item.expireAt ?? null,
      readAt: null,
    })
    counts.notices += 1
  }

  saveSnapshot(classId, snapshot.class?.name ?? '本机班级', {
    ...snapshot,
    settings: { ...snapshot.settings, ...(payload.settings ?? {}) },
    subjects,
    students,
    homework: visibleHomework,
    exams,
    notices,
    stats: { ...snapshot.stats, studentCount: students.filter((row) => row.status !== 'left').length },
  })
  counts.settings = Object.keys(payload.settings ?? {}).length

  // 集合副本（教师 / 名单 / 自定义卡片）
  const mergeList = <T extends { name?: string; title?: string }>(url: string, incoming: T[], key: 'name' | 'title'): number => {
    const current = readExtraItems<T>(classId, url)
    const next = replacing ? [] : [...current]
    let added = 0
    for (const item of incoming) {
      const value = text((item as Record<string, unknown>)[key]).trim()
      if (!value) continue
      const existing = next.find((row) => text((row as Record<string, unknown>)[key]).trim() === value)
      if (existing) {
        Object.assign(existing, item)
        continue
      }
      next.push({ ...item })
      added += 1
    }
    setExtra(classId, url + '|{}', { items: next })
    return added
  }
  counts.teachers = mergeList('/board/teachers', data.teachers ?? [], 'name')
  counts.lists = mergeList('/board/lists', data.lists ?? [], 'name')
  counts.customCards = mergeList('/board/custom-cards', data.customCards ?? [], 'title')

  // 考勤：本机只保存最近一次
  const current = readAttendance(classId) as { date?: string; records?: Array<{ studentId: string; status: string; note: string | null }> } | null
  if (current?.records) {
    const records = [...current.records]
    for (const item of data.attendance ?? []) {
      const studentId = studentIdMap.get(text(item.studentId)) ?? text(item.studentId)
      if (!students.some((row) => row.id === studentId)) continue
      const found = records.find((row) => row.studentId === studentId)
      if (found) found.status = item.status ?? 'present'
      else {
        records.push({ studentId, status: item.status ?? 'present', note: item.note ?? null })
        counts.attendance += 1
      }
    }
    setExtra(classId, '/board/attendance|' + JSON.stringify({ date: current.date ?? '' }), {
      date: current.date,
      records,
    })
  }
  return counts
}

export interface ImportOutcome extends TransferCounts {
  mode: 'merge' | 'replace'
  local: boolean
}

/** 导入全量备份：在线走服务端；本地模式合并进本机缓存 */
export async function importTransfer(payload: TransferPayload, mode: 'merge' | 'replace'): Promise<ImportOutcome> {
  if (isLocalMode()) {
    const classId = getActiveClassId() ?? LOCAL_CLASS_ID
    const counts = mergeLocal(classId, payload, mode)
    // 本地缓存模式下班级在云端真实存在：排队一条整体导入，联网后自动推上去。
    // 本地独立班级（local-standalone）云端没有对应记录，只落本机。
    if (classId !== LOCAL_CLASS_ID) {
      enqueuePending(classId, {
        kind: 'other',
        method: 'post',
        url: '/board/transfer/import',
        body: { mode, payload },
        label: '导入全量备份',
      })
    }
    return { ...counts, mode, local: true }
  }
  try {
    const result = await postData<{ mode: 'merge' | 'replace' } & TransferCounts>('/board/transfer/import', {
      mode,
      payload,
    })
    return { ...result, local: false }
  } catch (error) {
    if (!isNetworkError(error)) throw error
    // 断网：合并进本机缓存并排队，联网后自动推上去
    const classId = getActiveClassId() ?? LOCAL_CLASS_ID
    if (!getCacheClassSnapshot(classId)) throw error
    const counts = mergeLocal(classId, payload, mode)
    if (classId !== LOCAL_CLASS_ID) {
      enqueuePending(classId, {
        kind: 'other',
        method: 'post',
        url: '/board/transfer/import',
        body: { mode, payload },
        label: '导入全量备份',
      })
    }
    return { ...counts, mode, local: true }
  }
}
