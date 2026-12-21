import { DEFAULT_BOARD_SETTINGS, DEFAULT_SUBJECTS, type BoardBootstrap, type AttendanceRecordItem, type StudentItem } from '@starflame/shared'
import { getClassCache } from './localCache'

export const LOCAL_CLASS_ID = 'local-standalone'
export const LOCAL_CLASS_NAME = '本地模式班级'
const STORAGE_KEY = 'sf.board.standalone.v1'

interface LocalList { id: string; name: string }
type LocalStudent = StudentItem & { listId?: string | null }
export interface StandaloneBoard {
  version: 1
  snapshot: BoardBootstrap & { students: LocalStudent[] }
  attendance: Record<string, AttendanceRecordItem[]>
  lists: LocalList[]
  teachers: Array<Record<string, unknown>>
}

export function todayString(): string {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

export function emptyLocalBoard(date = todayString()): BoardBootstrap {
  return {
    class: { id: LOCAL_CLASS_ID, name: LOCAL_CLASS_NAME, grade: null, school: null, status: 'active' },
    settings: { ...DEFAULT_BOARD_SETTINGS },
    date,
    subjects: DEFAULT_SUBJECTS.map((item, index) => ({
      id: 'local-subject-' + item.code, code: item.code, name: item.name,
      color: item.color, icon: item.icon, sortIndex: index, enabled: true,
    })),
    homework: [], exams: [], notices: [], globalAnnouncements: [], students: [],
    stats: { studentCount: 0, homeworkCount: 0, hasAttendanceToday: false },
  }
}

export function saveStandaloneBoard(board: StandaloneBoard): void {
  // A failed write must reach the editor, so it never reports a save that will vanish on reload.
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(board))
  } catch {
    throw new Error('无法保存本地数据，请检查本机存储空间和浏览器存储权限')
  }
}

export function readStandaloneBoard(): StandaloneBoard {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (raw !== null) {
    const board = JSON.parse(raw) as StandaloneBoard
    if (board?.version !== 1 || board.snapshot?.class.id !== LOCAL_CLASS_ID) {
      throw new Error('无法读取本地看板数据')
    }
    return board
  }

  // Older releases put genuinely standalone data in the shared cache under a reserved ID.
  // Copy only that record, leaving cloud classrooms and their queue untouched.
  const legacy = getClassCache(LOCAL_CLASS_ID)
  const snapshot: StandaloneBoard['snapshot'] = legacy?.snapshot?.class.id === LOCAL_CLASS_ID
    ? legacy.snapshot : emptyLocalBoard()
  const attendance = legacy?.attendance as { date?: string; records?: AttendanceRecordItem[] } | null | undefined
  function items<T>(path: string): T[] {
    const value = legacy?.extras?.[path + '|{}'] as { items?: T[] } | undefined
    return Array.isArray(value?.items) ? value.items : []
  }
  const students = new Map(items<LocalStudent>('/board/students').map(item => [item.id, item.listId]))
  snapshot.students = snapshot.students.map(item => ({ ...item, listId: students.get(item.id) ?? null }))
  const board: StandaloneBoard = {
    version: 1,
    snapshot,
    attendance: attendance?.date && Array.isArray(attendance.records) ? { [attendance.date]: attendance.records } : {},
    lists: items<LocalList>('/board/lists').filter(item => item.id),
    teachers: items<Record<string, unknown>>('/board/teachers'),
  }
  if (legacy) saveStandaloneBoard(board)
  return board
}
