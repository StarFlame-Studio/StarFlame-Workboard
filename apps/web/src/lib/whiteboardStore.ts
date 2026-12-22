/**
 * 手写板数据模型：可同步的笔画文档，按「卡片 key」存本机 IndexedDB。
 *
 * 为什么是文档而不是裸数组：
 * - 每笔有稳定 id：合并时能判断「同一笔」，不会重复添加
 * - 删除写成墓碑（deleted）：远端合并时不会把已删的笔画复活
 * - generation：清空时 +1，旧代数的内容不会被静默合并回来
 * - revision：本地每次改动 +1，将来与服务端版本比对做乐观锁
 * 坐标归一化 0~1、线宽为短边比例，换设备/换尺寸按比例还原。
 */
import {
  WHITEBOARD_MAX_DELETED,
  WHITEBOARD_MAX_DOC_BYTES,
  WHITEBOARD_MAX_POINTS_PER_STROKE,
  WHITEBOARD_MAX_STROKES,
} from '@starflame/shared'

export interface StrokePoint {
  /** 归一化坐标 0~1，随卡片尺寸缩放 */
  x: number
  y: number
  /** 压力（可选，部分触控笔才提供） */
  p?: number
}

export interface Stroke {
  /** 稳定 id：本地生成，合并时按它去重 */
  id: string
  color: string
  /** 归一化线宽：相对卡片短边的比例 */
  width: number
  points: StrokePoint[]
}

export interface WhiteboardDoc {
  /** 文档代数：清空一次 +1 */
  generation: number
  /** 本地修订号：每次保存 +1 */
  revision: number
  strokes: Stroke[]
  /** 已删除笔画的 id（墓碑），合并时用来防止被远端复活 */
  deleted: string[]
  updatedAt: number
  /**
   * 已同步到的云端版本号（服务端乐观锁 revision）。
   * 0 表示尚未同步过；旧版本文档没有该字段，按 0 处理。
   */
  baseRevision?: number
  /** 本机是否存在尚未上传成功的改动（离线队列靠它持久化重试） */
  pendingSync?: boolean
}

/** 撤销 / 重做栈里的一步操作（本机保存，不参与云端合并） */
export interface HistoryItem {
  index: number
  stroke: Stroke
}

export type WhiteboardAction =
  | { type: 'add'; stroke: Stroke }
  | { type: 'erase'; items: HistoryItem[] }
  | { type: 'clear'; strokes: Stroke[]; deleted: string[]; generation: number }

/** 撤销栈上限：条数与序列化大小双限制 */
export const MAX_HISTORY = 50
export const MAX_HISTORY_BYTES = 256 * 1024

/** 单卡上限：超出后丢弃最早的笔画，避免无限增长（与云端校验共用同一组常量） */
export const MAX_STROKES = WHITEBOARD_MAX_STROKES
/** 单笔上限：超出后不再追加点 */
export const MAX_POINTS_PER_STROKE = WHITEBOARD_MAX_POINTS_PER_STROKE
/** 文档序列化后的字节上限（超出时同样丢最早的笔画） */
export const MAX_DOC_BYTES = WHITEBOARD_MAX_DOC_BYTES
/** 删除墓碑上限：反复擦除不能让 deleted 无限增长 */
export const MAX_DELETED = WHITEBOARD_MAX_DELETED

export function emptyDoc(): WhiteboardDoc {
  return { generation: 0, revision: 0, strokes: [], deleted: [], updatedAt: 0, baseRevision: 0, pendingSync: false }
}

/**
 * 本机存储键：按班级隔离，避免同一浏览器切换班级后把上一个班的手写内容带过去。
 * 没有班级（尚未加载看板）时沿用旧键，兼容历史数据。
 */
export function whiteboardStorageKey(cardKey: string, classId?: string | null): string {
  return classId ? 'class:' + classId + ':' + cardKey : cardKey
}

export function newStrokeId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  } catch {
    // 忽略，走下面的兜底
  }
  return 's-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
}

const DB_NAME = 'sf-whiteboard'
const DB_VERSION = 2
const STORE = 'boards'

let dbPromise: Promise<IDBDatabase | null> | null = null

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
      request.onblocked = () => resolve(null)
    } catch {
      // 隐私模式等：退化为「只在内存里画」
      resolve(null)
    }
  })
  return dbPromise
}

export async function loadWhiteboard(key: string): Promise<WhiteboardDoc> {
  const db = await openDb()
  if (!db) return emptyDoc()
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly')
      const request = tx.objectStore(STORE).get(key)
      request.onsuccess = () => resolve(sanitizeDoc(request.result))
      request.onerror = () => resolve(emptyDoc())
    } catch {
      resolve(emptyDoc())
    }
  })
}

/**
 * 写入文档。返回 false 表示写入失败（如配额不足）—— 调用方应提示用户，
 * 不能假装保存成功。
 */
export async function saveWhiteboard(key: string, doc: WhiteboardDoc): Promise<boolean> {
  const db = await openDb()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(doc, key)
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
      tx.onabort = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}

export function trimHistory(actions: WhiteboardAction[]): WhiteboardAction[] {
  let list = actions.length > MAX_HISTORY ? actions.slice(actions.length - MAX_HISTORY) : actions
  const size = (): number => {
    try {
      return JSON.stringify(list).length
    } catch {
      return Number.MAX_SAFE_INTEGER
    }
  }
  while (list.length > 0 && size() > MAX_HISTORY_BYTES) list = list.slice(1)
  return list
}

export function sanitizeHistory(value: unknown): WhiteboardAction[] {
  if (!Array.isArray(value)) return []
  const out: WhiteboardAction[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Partial<WhiteboardAction> & Record<string, unknown>
    if (item.type === 'add') {
      const strokes = sanitizeStrokes([item.stroke])
      if (strokes[0]) out.push({ type: 'add', stroke: strokes[0] })
    } else if (item.type === 'erase' && Array.isArray(item.items)) {
      const items: HistoryItem[] = []
      for (const it of item.items) {
        if (!it || typeof it !== 'object') continue
        const entry = it as Partial<HistoryItem>
        const strokes = sanitizeStrokes([entry.stroke])
        if (!strokes[0]) continue
        items.push({ index: typeof entry.index === 'number' && entry.index >= 0 ? Math.floor(entry.index) : 0, stroke: strokes[0] })
      }
      if (items.length) out.push({ type: 'erase', items })
    } else if (item.type === 'clear') {
      out.push({
        type: 'clear',
        strokes: sanitizeStrokes(item.strokes),
        deleted: Array.isArray(item.deleted) ? item.deleted.filter((id): id is string => typeof id === 'string') : [],
        generation: typeof item.generation === 'number' && item.generation >= 0 ? Math.floor(item.generation) : 0,
      })
    }
  }
  return trimHistory(out)
}

export async function loadHistory(key: string): Promise<WhiteboardAction[]> {
  const db = await openDb()
  if (!db) return []
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly')
      const request = tx.objectStore(STORE).get(key + ':history')
      request.onsuccess = () => resolve(sanitizeHistory(request.result))
      request.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

export async function saveHistory(key: string, actions: WhiteboardAction[]): Promise<void> {
  const db = await openDb()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(trimHistory(actions), key + ':history')
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    } catch {
      resolve()
    }
  })
}

/** 容错：过滤结构不对的数据，坐标夹到 0~1；兼容旧版裸数组（迁移成文档） */
export function sanitizeDoc(value: unknown): WhiteboardDoc {
  if (Array.isArray(value)) {
    return { ...emptyDoc(), strokes: sanitizeStrokes(value) }
  }
  if (!value || typeof value !== 'object') return emptyDoc()
  const raw = value as Partial<WhiteboardDoc>
  const generation = intField(raw.generation)
  const revision = intField(raw.revision)
  const deleted = Array.isArray(raw.deleted)
    ? raw.deleted.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : []
  return {
    generation,
    revision,
    strokes: sanitizeStrokes(raw.strokes),
    deleted: [...new Set(deleted)],
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
    baseRevision: intField(raw.baseRevision),
    pendingSync: raw.pendingSync === true,
  }
}

function intField(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0
}

export function sanitizeStrokes(value: unknown): Stroke[] {
  if (!Array.isArray(value)) return []
  const out: Stroke[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Partial<Stroke>
    if (typeof item.color !== 'string' || !Array.isArray(item.points)) continue
    const id = typeof item.id === 'string' && item.id && !seen.has(item.id) ? item.id : newStrokeId()
    seen.add(id)
    const width = typeof item.width === 'number' && Number.isFinite(item.width) ? item.width : 0.004
    const points: StrokePoint[] = []
    for (const p of item.points) {
      if (!p || typeof p !== 'object') continue
      const pt = p as Partial<StrokePoint>
      if (typeof pt.x !== 'number' || typeof pt.y !== 'number') continue
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue
      points.push({
        x: Math.min(1, Math.max(0, pt.x)),
        y: Math.min(1, Math.max(0, pt.y)),
        p: typeof pt.p === 'number' && Number.isFinite(pt.p) ? pt.p : undefined,
      })
    }
    if (!points.length) continue
    out.push({ id, color: item.color, width, points })
  }
  return out
}

/** 序列化大小（大致字节数，用于容量判断） */
export function docBytes(doc: WhiteboardDoc): number {
  try {
    return JSON.stringify(doc).length
  } catch {
    return Number.MAX_SAFE_INTEGER
  }
}

/** 按数量与字节上限裁剪：保留最近的笔画 */
export function trimDoc(doc: WhiteboardDoc): WhiteboardDoc {
  let strokes = doc.strokes
  if (strokes.length > MAX_STROKES) strokes = strokes.slice(strokes.length - MAX_STROKES)
  let deleted = doc.deleted
  if (deleted.length > MAX_DELETED) deleted = deleted.slice(deleted.length - MAX_DELETED)
  let next = strokes === doc.strokes && deleted === doc.deleted ? doc : { ...doc, strokes, deleted }
  while (next.strokes.length > 1 && docBytes(next) > MAX_DOC_BYTES) {
    next = { ...next, strokes: next.strokes.slice(1) }
  }
  return next
}

export interface WhiteboardDocPayload {
  generation: number
  revision: number
  strokes: Stroke[]
  deleted: string[]
  updatedAt: number
}

export type WhiteboardDocCheck =
  | { ok: true; doc: WhiteboardDocPayload }
  | { ok: false; message: string }

/**
 * 导入 JSON 时的严格校验：规则逐条对齐 packages/shared/src/schemas.ts 的 whiteboardDocSchema
 * （含 .trim()、数值范围、数量与 512KB 上限），并只保留服务端会保留的字段。
 * 这样能保证「本机导入成功」的文档上传云端不会再被 400 拒绝。
 */
export function validateWhiteboardDoc(value: unknown): WhiteboardDocCheck {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, message: '文件内容不是手写板文档' }
  }
  const raw = value as Record<string, unknown>

  const generation = raw.generation
  if (typeof generation !== 'number' || !Number.isInteger(generation) || generation < 0) {
    return { ok: false, message: 'generation 必须是非负整数' }
  }
  const revision = raw.revision
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) {
    return { ok: false, message: 'revision 必须是非负整数' }
  }
  const updatedAt = raw.updatedAt
  if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt) || updatedAt < 0) {
    return { ok: false, message: 'updatedAt 必须是非负数字' }
  }

  if (!Array.isArray(raw.strokes)) return { ok: false, message: 'strokes 必须是数组' }
  if (raw.strokes.length > MAX_STROKES) {
    return { ok: false, message: '笔画数量超过上限（' + MAX_STROKES + '）' }
  }
  const strokes: Stroke[] = []
  for (let i = 0; i < raw.strokes.length; i += 1) {
    const item = raw.strokes[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, message: 'strokes[' + i + '] 不是笔画对象' }
    }
    const stroke = item as Record<string, unknown>
    if (typeof stroke.id !== 'string') return { ok: false, message: 'strokes[' + i + '].id 必须是字符串' }
    const id = stroke.id.trim()
    if (id.length < 1 || id.length > 64) return { ok: false, message: 'strokes[' + i + '].id 长度必须为 1~64' }
    if (typeof stroke.color !== 'string') return { ok: false, message: 'strokes[' + i + '].color 必须是字符串' }
    const color = stroke.color.trim()
    if (color.length < 1 || color.length > 32) return { ok: false, message: 'strokes[' + i + '].color 长度必须为 1~32' }
    const width = stroke.width
    if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0 || width > 0.1) {
      return { ok: false, message: 'strokes[' + i + '].width 必须在 0~0.1 之间（不含 0）' }
    }
    if (!Array.isArray(stroke.points)) return { ok: false, message: 'strokes[' + i + '].points 必须是数组' }
    if (stroke.points.length < 1 || stroke.points.length > MAX_POINTS_PER_STROKE) {
      return { ok: false, message: 'strokes[' + i + '].points 数量必须在 1~' + MAX_POINTS_PER_STROKE + ' 之间' }
    }
    const points: StrokePoint[] = []
    for (let j = 0; j < stroke.points.length; j += 1) {
      const point = stroke.points[j]
      if (!point || typeof point !== 'object' || Array.isArray(point)) {
        return { ok: false, message: 'strokes[' + i + '].points[' + j + '] 不是点对象' }
      }
      const pt = point as Record<string, unknown>
      const x = pt.x
      const y = pt.y
      if (typeof x !== 'number' || !Number.isFinite(x) || x < 0 || x > 1) {
        return { ok: false, message: 'strokes[' + i + '].points[' + j + '].x 必须在 0~1 之间' }
      }
      if (typeof y !== 'number' || !Number.isFinite(y) || y < 0 || y > 1) {
        return { ok: false, message: 'strokes[' + i + '].points[' + j + '].y 必须在 0~1 之间' }
      }
      const out: StrokePoint = { x, y }
      if (pt.p !== undefined) {
        const p = pt.p
        if (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 1) {
          return { ok: false, message: 'strokes[' + i + '].points[' + j + '].p 必须在 0~1 之间' }
        }
        out.p = p
      }
      points.push(out)
    }
    strokes.push({ id, color, width, points })
  }

  if (!Array.isArray(raw.deleted)) return { ok: false, message: 'deleted 必须是数组' }
  if (raw.deleted.length > MAX_DELETED) {
    return { ok: false, message: 'deleted 数量超过上限（' + MAX_DELETED + '）' }
  }
  const deleted: string[] = []
  for (let i = 0; i < raw.deleted.length; i += 1) {
    const entry = raw.deleted[i]
    if (typeof entry !== 'string') return { ok: false, message: 'deleted[' + i + '] 必须是字符串' }
    const id = entry.trim()
    if (id.length < 1 || id.length > 64) return { ok: false, message: 'deleted[' + i + '] 长度必须为 1~64' }
    deleted.push(id)
  }

  const doc: WhiteboardDocPayload = { generation, revision, strokes, deleted, updatedAt }
  if (JSON.stringify(doc).length > MAX_DOC_BYTES) {
    return { ok: false, message: '手写板内容超过 ' + Math.round(MAX_DOC_BYTES / 1024) + 'KB 上限' }
  }
  return { ok: true, doc }
}
