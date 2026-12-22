/**
 * 手写板云端同步的纯逻辑：接口请求、文档归一化、合并与比较。
 * 冲突决策与 UI 状态由 WhiteboardCard 负责，这里不依赖 Vue。
 */
import { http, type ApiEnvelope } from '@/lib/api'
import {
  sanitizeDoc,
  trimDoc,
  type Stroke,
  type WhiteboardDoc,
} from '@/lib/whiteboardStore'

export interface WhiteboardRemoteState {
  doc: WhiteboardDoc
  /** 服务端维护的乐观锁版本号 */
  revision: number
  updatedAt: string | null
}

export interface WhiteboardPutResult extends WhiteboardRemoteState {
  /** true 表示 baseRevision 已过期，doc/revision 是云端最新内容 */
  conflict: boolean
}

/** 只保留可同步的字段：baseRevision/pendingSync 属于本机同步状态，不上传 */
export function toCloudDoc(doc: WhiteboardDoc): WhiteboardDoc {
  return {
    generation: doc.generation,
    revision: doc.revision,
    strokes: doc.strokes,
    deleted: doc.deleted,
    updatedAt: doc.updatedAt,
  }
}

/**
 * MySQL JSON 列回读 double 时会丢最后几位（例：0.42666665883811816 → 0.4266666588381182），
 * 严格比较会把「内容没变」误判成「云端变了」→ 每次轮询/实时事件都 applyRemoteDoc，
 * 导致撤销栈被清空、角标反复闪「同步完成」。这里用 1e-9 的容差忽略这种浮点噪声；
 * 真实改动（坐标/宽度变化）远大于这个量级。
 */
const DOC_NUMBER_EPSILON = 1e-9

function sameDocValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a === 'number' && typeof b === 'number') {
    return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= DOC_NUMBER_EPSILON
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i += 1) {
      if (!sameDocValue(a[i], b[i])) return false
    }
    return true
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const left = a as Record<string, unknown>
    const right = b as Record<string, unknown>
    const keys = new Set([...Object.keys(left), ...Object.keys(right)])
    for (const key of keys) {
      const x = left[key]
      const y = right[key]
      if (x === undefined && y === undefined) continue
      if (!sameDocValue(x, y)) return false
    }
    return true
  }
  return false
}

/** 比较两份云端文档是否一致（忽略字段顺序，数字带 1e-9 容差） */
export function sameWhiteboardDoc(a: WhiteboardDoc, b: WhiteboardDoc): boolean {
  try {
    return sameDocValue(toCloudDoc(a), toCloudDoc(b))
  } catch {
    return false
  }
}

/** 是否有需要保留/同步的内容：清空后的代数也是内容（用来传播「已清空」） */
export function hasWhiteboardContent(doc: WhiteboardDoc): boolean {
  return doc.generation > 0 || doc.strokes.length > 0 || doc.deleted.length > 0
}

/**
 * 合并两份同代数的文档：
 * - 同一笔画 id 只保留一份
 * - 墓碑优先：任一方已删除的 id 不会复活
 * - 代数不同返回 null（清空/重写不能静默混在一起）
 */
export function mergeWhiteboardDocs(local: WhiteboardDoc, remote: WhiteboardDoc): WhiteboardDoc | null {
  if (local.generation !== remote.generation) return null
  const deletedIds = [...new Set([...local.deleted, ...remote.deleted])]
  const deletedSet = new Set(deletedIds)
  const byId = new Map<string, Stroke>()
  for (const stroke of local.strokes) {
    if (!deletedSet.has(stroke.id)) byId.set(stroke.id, stroke)
  }
  for (const stroke of remote.strokes) {
    if (!deletedSet.has(stroke.id) && !byId.has(stroke.id)) byId.set(stroke.id, stroke)
  }
  // 先按本机顺序排列，再接上云端新增的笔画，保证合并结果稳定
  const ordered: Stroke[] = []
  const used = new Set<string>()
  for (const stroke of local.strokes) {
    const item = byId.get(stroke.id)
    if (item && !used.has(item.id)) {
      ordered.push(item)
      used.add(item.id)
    }
  }
  for (const stroke of remote.strokes) {
    const item = byId.get(stroke.id)
    if (item && !used.has(item.id)) {
      ordered.push(item)
      used.add(item.id)
    }
  }
  for (const item of byId.values()) {
    if (!used.has(item.id)) ordered.push(item)
  }
  return trimDoc({
    generation: local.generation,
    revision: Math.max(local.revision, remote.revision) + 1,
    strokes: ordered,
    deleted: deletedIds,
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
    baseRevision: local.baseRevision ?? 0,
    pendingSync: false,
  })
}

export async function fetchWhiteboard(cardKey: string, classId: string): Promise<WhiteboardRemoteState> {
  const response = await http.get<ApiEnvelope<WhiteboardRemoteState>>(
    '/board/whiteboard/' + encodeURIComponent(cardKey),
    { params: { classId }, timeout: 8000 },
  )
  const data = response.data.data
  return {
    doc: sanitizeDoc(data?.doc),
    revision: typeof data?.revision === 'number' && data.revision >= 0 ? data.revision : 0,
    updatedAt: data?.updatedAt ?? null,
  }
}

export async function saveWhiteboardRemote(
  cardKey: string,
  classId: string,
  baseRevision: number,
  doc: WhiteboardDoc,
): Promise<WhiteboardPutResult> {
  const response = await http.put<ApiEnvelope<WhiteboardPutResult>>(
    '/board/whiteboard/' + encodeURIComponent(cardKey),
    { classId, baseRevision, doc: toCloudDoc(doc) },
    { timeout: 12000 },
  )
  const data = response.data.data
  return {
    conflict: data?.conflict === true,
    doc: sanitizeDoc(data?.doc),
    revision: typeof data?.revision === 'number' && data.revision >= 0 ? data.revision : 0,
    updatedAt: data?.updatedAt ?? null,
  }
}

/** 深拷贝可同步字段，避免上传期间本机继续编辑影响请求体 */
export function snapshotCloudDoc(doc: WhiteboardDoc): WhiteboardDoc {
  try {
    return JSON.parse(JSON.stringify(toCloudDoc(doc))) as WhiteboardDoc
  } catch {
    return toCloudDoc(doc)
  }
}
